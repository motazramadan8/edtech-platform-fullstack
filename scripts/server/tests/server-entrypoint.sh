#!/bin/bash
# Start syslog and dockerd; sshd is started by the harness after edtech-ops-setup.sh ran.
set -e
rsyslogd
dockerd --storage-driver overlay2 > /var/log/dockerd.log 2>&1 &
for _ in $(seq 1 60); do docker info > /dev/null 2>&1 && break; sleep 1; done
docker info > /dev/null
echo "server ready"
exec sleep infinity
