#!/bin/bash
# Start syslog and dockerd; sshd is started by the harness after edtech-ops-setup.sh ran.
set -e
# cgroup v2 nesting, as the docker:dind entrypoint does it: move every process of this container into a child
# cgroup and hand all controllers down, so containers started here can take resource limits (the features
# verifier runs with --memory). Without it runc refuses: "cannot enter cgroupv2 ... in an invalid state".
if [ -f /sys/fs/cgroup/cgroup.controllers ]; then
  mkdir -p /sys/fs/cgroup/init
  xargs -rn1 < /sys/fs/cgroup/cgroup.procs > /sys/fs/cgroup/init/cgroup.procs 2>/dev/null || :
  sed -e 's/ / +/g' -e 's/^/+/' < /sys/fs/cgroup/cgroup.controllers > /sys/fs/cgroup/cgroup.subtree_control
fi
rsyslogd
dockerd --storage-driver overlay2 > /var/log/dockerd.log 2>&1 &
for _ in $(seq 1 60); do docker info > /dev/null 2>&1 && break; sleep 1; done
docker info > /dev/null
echo "server ready"
exec sleep infinity
