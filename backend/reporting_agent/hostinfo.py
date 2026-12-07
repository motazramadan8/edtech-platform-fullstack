"""Host metrics read from the host's /proc and /sys, mounted read-only into the agent container.

Standard library only. Every value is a number or a strict string; anything unreadable is None (never an error
text). Rates (CPU %, disk and network bytes per second, busy %, error and drop counts) are the difference between
two samples, so the first sample after a start has them as None.
"""
import os
import re
import time

SYSTEM_RE = re.compile(r'^[A-Za-z0-9 ._()/+~-]{1,80}$')
# Interfaces that are not the host's own traffic: loopback, Docker bridges and container ends.
VIRTUAL_IFACE = re.compile(r'^(lo|docker\d*|br-[0-9a-f]+|veth[0-9a-f]+|virbr\d*|cni\d*|flannel\.\d+)$')
NOT_A_DISK = re.compile(r'^(loop|ram|zram|sr|fd|dm-|md)\d*')


def _read(path):
    try:
        with open(path, encoding='ascii', errors='replace') as f:
            return f.read()
    except OSError:
        return None


def _int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


class HostSampler:
    def __init__(self, proc='/host/proc', sys_='/host/sys', rootfs='/checker', os_release='/host/os-release',
                 clock=time.monotonic):
        self.proc, self.sys, self.rootfs, self.os_release = proc, sys_, rootfs, os_release
        self.clock = clock
        self.prev = None

    # ── raw readings ────────────────────────────────────────────────────────
    def _cpu(self):
        text = _read(f'{self.proc}/stat')
        if not text:
            return None, None
        total = idle = None
        cores = 0
        for line in text.splitlines():
            parts = line.split()
            if not parts:
                continue
            if parts[0] == 'cpu':
                values = [_int(v) or 0 for v in parts[1:9]]
                total, idle = sum(values), values[3] + values[4]  # idle + iowait
            elif re.fullmatch(r'cpu\d+', parts[0]):
                cores += 1
        return (total, idle), (cores or None)

    def _disks(self):
        """{disk: (sectors read, sectors written, ms doing I/O)} for whole physical disks."""
        text = _read(f'{self.proc}/diskstats')
        out = {}
        for line in (text or '').splitlines():
            parts = line.split()
            if len(parts) < 13 or NOT_A_DISK.match(parts[2]):
                continue
            name = parts[2]
            if not os.path.isdir(f'{self.sys}/block/{name}'):
                continue  # a partition: /sys/block lists whole disks only
            out[name] = (_int(parts[5]) or 0, _int(parts[9]) or 0, _int(parts[12]) or 0)
        return out

    def _net(self):
        """(rx bytes, tx bytes, errors, drops) summed over the host's own interfaces (PID 1's namespace)."""
        text = _read(f'{self.proc}/1/net/dev')
        if text is None:
            return None
        rx = tx = errors = drops = 0
        for line in text.splitlines()[2:]:
            if ':' not in line:
                continue
            name, rest = line.split(':', 1)
            if VIRTUAL_IFACE.match(name.strip()):
                continue
            f = [_int(v) or 0 for v in rest.split()]
            if len(f) < 16:
                continue
            rx, tx = rx + f[0], tx + f[8]
            errors, drops = errors + f[2] + f[10], drops + f[3] + f[11]
        return rx, tx, errors, drops

    # ── one sample ──────────────────────────────────────────────────────────
    def sample(self):
        now = self.clock()
        cpu, cores = self._cpu()
        disks, net = self._disks(), self._net()
        prev, self.prev = self.prev, {'t': now, 'cpu': cpu, 'disks': disks, 'net': net}
        out = {'cores': cores}
        out.update(self._load())
        out.update(self._memory())
        out['mounts'] = self._mounts()
        out.update({'cpu_pct': None, 'disk_busy_pct': None, 'disk_read_bps': None, 'disk_write_bps': None,
                    'net_rx_bps': None, 'net_tx_bps': None, 'net_errors': None, 'net_drops': None})
        dt = now - prev['t'] if prev else 0
        if prev and dt > 0:
            if cpu and prev['cpu']:
                d_total, d_idle = cpu[0] - prev['cpu'][0], cpu[1] - prev['cpu'][1]
                if d_total > 0 and 0 <= d_idle <= d_total:
                    out['cpu_pct'] = round(100 * (1 - d_idle / d_total), 2)
            busiest = None
            for name, (r, w, io_ms) in disks.items():
                old = prev['disks'].get(name)
                if old and r >= old[0] and w >= old[1] and io_ms >= old[2]:
                    row = (io_ms - old[2], r - old[0], w - old[1])
                    if busiest is None or row[0] > busiest[0]:
                        busiest = row
            if busiest:
                out['disk_busy_pct'] = round(min(100.0, busiest[0] / (dt * 1000) * 100), 2)
                out['disk_read_bps'], out['disk_write_bps'] = int(busiest[1] * 512 / dt), int(busiest[2] * 512 / dt)
            if net and prev['net'] and all(a >= b for a, b in zip(net, prev['net'])):
                out['net_rx_bps'] = int((net[0] - prev['net'][0]) / dt)
                out['net_tx_bps'] = int((net[1] - prev['net'][1]) / dt)
                out['net_errors'], out['net_drops'] = net[2] - prev['net'][2], net[3] - prev['net'][3]
        uptime = _read(f'{self.proc}/uptime')
        try:
            out['uptime_s'] = int(float(uptime.split()[0])) if uptime else None
        except (ValueError, IndexError):
            out['uptime_s'] = None
        out['os'] = self._os_name()
        kernel = (_read(f'{self.proc}/sys/kernel/osrelease') or '').strip()
        out['kernel'] = kernel if SYSTEM_RE.match(kernel) else 'unknown'
        return out

    def _load(self):
        parts = (_read(f'{self.proc}/loadavg') or '').split()
        try:
            return {'load1': float(parts[0]), 'load5': float(parts[1]), 'load15': float(parts[2])}
        except (ValueError, IndexError):
            return {'load1': None, 'load5': None, 'load15': None}

    def _memory(self):
        info = {}
        for line in (_read(f'{self.proc}/meminfo') or '').splitlines():
            key, _, rest = line.partition(':')
            value = _int(rest.split()[0]) if rest.split() else None
            if value is not None:
                info[key] = value * 1024
        total, avail = info.get('MemTotal'), info.get('MemAvailable')
        swap_total, swap_free = info.get('SwapTotal'), info.get('SwapFree')
        return {'mem_total': total, 'mem_used': total - avail if total is not None and avail is not None else None,
                'swap_total': swap_total,
                'swap_used': swap_total - swap_free if swap_total is not None and swap_free is not None else None}

    def _mounts(self):
        """The host's root filesystem, measured through a read-only mount that lives on it (the checker's
        directory under /var/lib, docker-compose.agent.yml). Other mounts are not visible to the agent."""
        try:
            st = os.statvfs(self.rootfs)
        except OSError:
            return []
        return [{'path': '/', 'used': (st.f_blocks - st.f_bfree) * st.f_frsize, 'total': st.f_blocks * st.f_frsize,
                 'inodes_used': (st.f_files - st.f_ffree) if st.f_files else None,
                 'inodes_total': st.f_files or None}]

    def _os_name(self):
        for line in (_read(self.os_release) or '').splitlines():
            if line.startswith('PRETTY_NAME='):
                name = line.split('=', 1)[1].strip().strip('"')
                if SYSTEM_RE.match(name):
                    return name
        return 'unknown'
