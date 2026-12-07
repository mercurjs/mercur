#!/usr/bin/env bash
# Run as root only after `ssh ops@<host>` works with sudo.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ -s /home/ops/.ssh/authorized_keys ] || { echo "ops has no authorized_keys; refusing" >&2; exit 1; }

cat > /etc/ssh/sshd_config.d/10-hardening.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF

sshd -t
systemctl reload ssh
