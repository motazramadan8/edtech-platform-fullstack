# Server Inspection Checklist (new client VPS)

Use this when a teacher hands over a server, **before** anything is installed. Nothing in this file was run during
discovery: no server was accessed. Part of [`PLATFORM_DISCOVERY.md`](PLATFORM_DISCOVERY.md) §7 and §11.

Rules:
* **Part A is done by the owner by hand**, before Claude or anyone else gets access.
* Parts B–C are **read-only**. They change nothing, print no secrets, and are safe to paste into a report.
  Do **not** `cat` env files, private keys, `/etc/shadow`, shell histories or database contents.
* Record results in `ops/clients/<slug>/inspection-YYYYMMDD.md` (proposed location, outside the app image. See the
  registry proposal). Never record passwords, tokens or key material.

---

## Part A: owner onboarding and hardening (manual, before anyone else logs in)

The hosting panel usually gives a root password. Treat it as compromised once it has been sent by email or chat.

1. **Rotate the root password** in the provider panel (Contabo / Hetzner / AWS console). Store it only in your password manager.
2. **Create your SSH key** on your own machine if you don't have one: `ssh-keygen -t ed25519 -C "<you>-<client-slug>"`.
3. Log in once as root (console or SSH) and **create a non-root sudo user**:
   ```bash
   adduser deploy            # interactive; set a strong password (needed for sudo)
   usermod -aG sudo deploy
   install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
   # paste YOUR public key (the .pub file) into:
   nano /home/deploy/.ssh/authorized_keys && chown deploy:deploy /home/deploy/.ssh/authorized_keys && chmod 600 /home/deploy/.ssh/authorized_keys
   ```
4. From a **second terminal**, confirm `ssh deploy@<server>` works with the key and `sudo -v` works. Keep the root session open until this succeeds.
5. **Harden SSH** in `/etc/ssh/sshd_config` (or a drop-in in `/etc/ssh/sshd_config.d/`):
   `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no` (or `prohibit-password`),
   `PubkeyAuthentication yes`. Then `sshd -t && systemctl reload ssh`. Test a new login before closing the old session.
6. **Firewall**: allow only 22, 80 and 443 (`ufw allow OpenSSH; ufw allow 80,443/tcp; ufw enable`). Optionally limit 22 to your IPs.
7. If a third party (the teacher, a previous developer) had access: list and remove their keys from every
   `authorized_keys`, check for extra users (Part B6) and rotate any panel/API credentials.
8. If you later give an automation or Claude access: create a **separate key per purpose** (for example
   `claude-inspect-<slug>-<date>`), add it to `deploy` only, and remove it when the task ends. Never share a password.
9. Enable provider-level snapshots/backups if available, and turn on 2FA on the hosting account.

---

## Part B: read-only inspection commands

Run as the `deploy` user. `sudo` is needed only where shown. Each block says what to record.

### B1. Identity, OS, kernel, uptime
```bash
hostnamectl
cat /etc/os-release
uname -r
uptime
timedatectl                                    # time zone + NTP sync status
```
Record: hostname, distribution + version (target: Ubuntu 24.04 LTS like client #1), kernel, time zone, `System clock synchronized: yes/no`.

### B2. CPU, RAM, swap, disk
```bash
nproc; lscpu | grep -E 'Model name|Socket|Thread|Core|MHz'
free -h
swapon --show
df -hT -x tmpfs -x devtmpfs
lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT
sudo du -xsh /var/lib/docker 2>/dev/null
```
Record: vCPU count and model, RAM, swap (client #1 had none, which is a risk), disk size/used/filesystem, Docker data size.
Sizing reference from the client #1 capacity test: 4 vCPU and 9 gunicorn workers gave about 100 concurrent users.

### B3. Network, open ports, firewall
```bash
ip -brief addr
ip route | head -5
sudo ss -tulpn                                 # listening sockets + owning process
sudo ufw status verbose 2>/dev/null || true
sudo nft list ruleset 2>/dev/null | head -80 || sudo iptables -S | head -80
resolvectl status 2>/dev/null | head -20
```
Record: public IP(s) (store in the client registry, not in the app repo), every listening port and its process
(only 22/80/443 should be public; Docker services must bind `127.0.0.1`), firewall state.

### B4. Running services and packages
```bash
systemctl list-units --type=service --state=running --no-pager
systemctl list-timers --no-pager
dpkg -l | grep -Ei 'nginx|apache|docker|containerd|postgres|mysql|redis|certbot|fail2ban|unattended' || true
apt list --upgradable 2>/dev/null | wc -l
cat /etc/apt/apt.conf.d/20auto-upgrades 2>/dev/null
```
Record: web servers already present (Apache conflicts with host Nginx on 80/443), databases already installed,
pending upgrades count, whether unattended security upgrades are on.

### B5. Docker
```bash
docker --version; docker compose version
sudo systemctl is-enabled docker; sudo systemctl is-active docker
sudo docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
sudo docker volume ls
sudo docker network ls
sudo cat /etc/docker/daemon.json 2>/dev/null   # log rotation settings (contains no secrets)
sudo docker system df
```
Record: versions (Compose v2 needed), existing containers/volumes (**existing data**, so do not remove anything),
whether `daemon.json` sets `log-opts` max-size (client #1 had none).

### B6. Users, groups, SSH configuration
```bash
getent passwd | awk -F: '$3>=1000 || $1=="root" {print $1, $3, $6, $7}'
getent group sudo docker
sudo sshd -T | grep -Ei '^(port|permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|allowusers|allowgroups) '
for h in /root /home/*; do sudo test -f "$h/.ssh/authorized_keys" && echo "$h: $(sudo wc -l < $h/.ssh/authorized_keys) key(s)"; done
for h in /root /home/*; do sudo test -f "$h/.ssh/authorized_keys" && sudo awk '{print FILENAME": "$NF}' "$h/.ssh/authorized_keys"; done   # key comments only
last -n 20 -w
sudo lastb -n 20 2>/dev/null | head -20          # failed logins (brute-force pressure)
```
Record: human users, who is in `sudo`/`docker` (docker group = root-equivalent), SSH policy values, number of
authorized keys per user and their comments (not the keys), recent logins.

### B7. Nginx and TLS
```bash
nginx -v 2>&1; sudo nginx -t 2>&1 | tail -2
ls -l /etc/nginx/sites-enabled/ /etc/nginx/conf.d/
sudo grep -RhoE 'server_name[^;]+' /etc/nginx/sites-enabled/ | sort -u
sudo certbot certificates 2>/dev/null | grep -E 'Certificate Name|Domains|Expiry'
systemctl list-timers --no-pager | grep -i certbot
```
Record: existing vhosts and domains, certificate names/domains/expiry, renewal timer present.

### B8. DNS for the client's domains (run from your own machine)
```bash
for h in <domain> www.<domain> dashboard.<domain> api.<domain>; do printf '%-28s ' "$h"; dig +short A "$h" | tr '\n' ' '; echo; done
dig +short CAA <domain>
```
Record: whether each name points at this server's IP. CAA records must allow Let's Encrypt if any exist.

### B9. Existing application data (if the teacher already had a platform)
```bash
sudo ls -la /opt /srv /var/www 2>/dev/null
sudo find /opt /srv /var/www -maxdepth 2 -name 'docker-compose*.yml' 2>/dev/null
sudo find / -xdev -maxdepth 4 -type d -name media 2>/dev/null | head
sudo du -sh /opt/* /srv/* /var/www/* 2>/dev/null
sudo crontab -l 2>/dev/null; ls /etc/cron.d/
ls -la /var/backups /root/backups 2>/dev/null
```
Record: anything that must be migrated or preserved, sizes, existing backup jobs. **Do not open data files.**

### B10. Security posture extras
```bash
systemctl is-active fail2ban 2>/dev/null || echo "fail2ban not installed"
sudo journalctl -u ssh --since "-7 days" --no-pager | grep -c "Failed password" || true
cat /proc/sys/kernel/randomize_va_space
sudo ls -l /etc/sudoers.d/
```

### B11. Outbound connectivity and upload bandwidth (video is network-bound)
```bash
curl -sS -o /dev/null -w '%{http_code} %{time_total}s\n' https://github.com
curl -sS -o /dev/null -w '%{http_code} %{time_total}s\n' https://registry-1.docker.io/v2/
# Upload bandwidth: a short test with a provider-neutral tool, only if the owner approves installing it
```
Record: egress works to GitHub and the registry, and upload Mbit/s. Client #1 measured 1.2-120 Mbit/s (unstable),
which limits concurrent video viewers to about 30-80.

---

## Part C: what to record (template)

```markdown
# Inspection: <client-slug>, <date>, by <who>
- Provider / plan / region:
- OS / kernel / time zone / NTP:
- vCPU / RAM / swap / disk (used %):
- Public IP: (stored in registry only)
- Listening ports (public):
- Firewall:
- Docker / Compose versions; daemon.json log rotation:
- Existing containers / volumes / data to preserve:
- Users with sudo / docker; SSH policy (root, password):
- Nginx vhosts; certificates + expiry:
- DNS status per hostname:
- Backups present? Offsite?
- Upload bandwidth:
- Blockers / actions before install:
```

## Part D: go / no-go before installing the platform

| Check | Required |
|---|---|
| Owner completed Part A (key-only SSH, non-root sudo user, rotated root password) | yes |
| Only 22/80/443 publicly reachable | yes |
| ≥ 4 vCPU, ≥ 8 GB RAM, ≥ 80 GB disk (I: from the client #1 test; adjust to expected students) | recommended |
| Swap configured (2–4 GB) | recommended |
| NTP synchronized | yes (JWT and signed-URL expiry depend on clock) |
| No conflicting web server on 80/443 | yes |
| DNS for 4 hostnames points at the server | yes (for Certbot) |
| Offsite backup target chosen (bucket / second server) and credentials stored outside the repo | yes |
| Docker log rotation configured | yes |
