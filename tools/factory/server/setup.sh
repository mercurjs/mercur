#!/usr/bin/env bash
# Idempotent. Run as root on the server: bash setup.sh
# Leaves root SSH login enabled; harden-ssh.sh turns it off once ops login is confirmed.
set -euo pipefail

NODE_VERSION="${NODE_VERSION:-24.21.0}"
BUN_VERSION=1.3.8
PASEO_VERSION="${PASEO_VERSION:-0.20.0}"
REPO_URL="${REPO_URL:-https://github.com/mercurjs/mercur.git}"
SWAP_SIZE="${SWAP_SIZE:-8G}"

SRV=/srv
REPO_DIR=$SRV/mercur
WORKTREES_DIR=$SRV/worktrees
PASEO_HOME=$SRV/paseo
FACTORY_HOME=$SRV/factory
GROUP=factory-ws

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive

id ops >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups sudo ops
install -d -o ops -g ops -m 700 /home/ops/.ssh
install -o ops -g ops -m 600 /root/.ssh/authorized_keys /home/ops/.ssh/authorized_keys
echo "ops ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/ops
chmod 440 /etc/sudoers.d/ops

apt-get update -qq
apt-get install -y ufw fail2ban git curl unzip xz-utils ca-certificates jq \
  build-essential python3 postgresql redis-server

ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw --force enable
systemctl enable --now fail2ban

if [ ! -f /swapfile ]; then
  fallocate -l "$SWAP_SIZE" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
sysctl -q -w vm.swappiness=10
echo 'vm.swappiness=10' > /etc/sysctl.d/90-swappiness.conf

if [ "$(/usr/local/bin/node -v 2>/dev/null)" != "v$NODE_VERSION" ]; then
  arch=$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$arch.tar.xz" \
    | tar -xJ -C /usr/local --strip-components=1
fi

if ! /opt/bun/bin/bun --version 2>/dev/null | grep -qx "$BUN_VERSION"; then
  rm -rf /opt/bun
  curl -fsSL https://bun.sh/install | BUN_INSTALL=/opt/bun bash -s "bun-v$BUN_VERSION"
fi
ln -sf /opt/bun/bin/bun /usr/local/bin/bun
ln -sf /opt/bun/bin/bunx /usr/local/bin/bunx

if [ ! -f /etc/apt/sources.list.d/github-cli.list ]; then
  install -d -m 755 /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg \
    -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    > /etc/apt/sources.list.d/github-cli.list
  apt-get update -qq
fi
apt-get install -y gh

# Localhost only (Ubuntu defaults). Password matches integration-tests/.env.test and CI.
sudo -u postgres psql -qc "ALTER USER postgres PASSWORD 'postgres';"
systemctl enable --now postgresql redis-server

npm install -g --prefix /usr/local \
  --allow-scripts=@anthropic-ai/claude-code,esbuild,node-pty,msgpackr-extract \
  @anthropic-ai/claude-code "@getpaseo/cli@$PASEO_VERSION"

getent group "$GROUP" >/dev/null || groupadd "$GROUP"
id paseo >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups "$GROUP" paseo
id factory >/dev/null 2>&1 || useradd --create-home --shell /bin/bash --groups "$GROUP" factory

# The runner is the trusted side: it may act as the agent user, never the reverse.
echo "factory ALL=(paseo) NOPASSWD: ALL" > /etc/sudoers.d/factory
chmod 440 /etc/sudoers.d/factory

install -d -o paseo -g "$GROUP" -m 2775 "$WORKTREES_DIR"
install -d -o paseo -g paseo -m 700 "$PASEO_HOME"
install -d -o factory -g factory -m 700 "$FACTORY_HOME"
# The GitHub App key (github-app.pem) goes here; only the runner may read it, never the agent user.
install -d -o factory -g factory -m 700 /etc/factory
[ -f "$WORKTREES_DIR/.heavy.lock" ] || install -o factory -g "$GROUP" -m 666 /dev/null "$WORKTREES_DIR/.heavy.lock"

# The shared repository and worktree belong to the agent user, and only agent-side git touches
# them. The runner publishes from its own bare clone (/srv/factory/push.git), fetching the
# branch as a bundle, so nothing an agent writes is ever run or followed as the runner.
if [ ! -d "$REPO_DIR/.git" ]; then
  install -d -o paseo -g "$GROUP" -m 2775 "$REPO_DIR"
  sudo -u paseo git clone "$REPO_URL" "$REPO_DIR"
fi
chown -R paseo:"$GROUP" "$REPO_DIR"
sudo -u factory git config --global --unset-all safe.directory 2>/dev/null || true
sudo -u paseo git config --global --get-all safe.directory 2>/dev/null | grep -qx '*' \
  || sudo -u paseo git config --global --add safe.directory '*'

# The mercur-review skill compares against Medusa's source at ~/Desktop/medusa.
MEDUSA_REF="${MEDUSA_REF:-v2.23.2}"
[ -d /srv/medusa/.git ] || git clone -q --depth 1 --branch "$MEDUSA_REF" https://github.com/medusajs/medusa.git /srv/medusa
chmod -R a+rX,go-w /srv/medusa
sudo -u paseo mkdir -p /home/paseo/Desktop
sudo -u paseo ln -sfn /srv/medusa /home/paseo/Desktop/medusa

# Runner code lives outside every agent-writable path. deploy.sh fills it.
install -d -o root -g root -m 755 /opt/factory
cat > /usr/local/bin/factory <<'EOF'
#!/bin/sh
[ "$(id -un)" = factory ] || exec sudo -iu factory /usr/local/bin/factory "$@"
cd /opt/factory/tools/factory && exec bun src/cli.ts "$@"
EOF
chmod 755 /usr/local/bin/factory

# Advances one work order every 10 minutes. Enable with: systemctl enable --now factory-run.timer
cat > /etc/systemd/system/factory-run.service <<'EOF'
[Unit]
Description=Issue factory: advance one work order
After=network-online.target postgresql.service redis-server.service paseo.service
Wants=network-online.target

[Service]
Type=oneshot
User=factory
Group=factory
UMask=0002
Environment=HOME=/home/factory
Environment=PATH=/usr/local/bin:/usr/bin:/bin
WorkingDirectory=/opt/factory/tools/factory
ExecStart=/usr/local/bin/bun src/cli.ts run
TimeoutStartSec=4h
EOF

cat > /etc/systemd/system/factory-run.timer <<'EOF'
[Unit]
Description=Run the issue factory every 10 minutes

[Timer]
OnBootSec=5min
OnUnitInactiveSec=10min

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload

if [ ! -f "$PASEO_HOME/config.json" ]; then
  cat > "$PASEO_HOME/config.json" <<EOF
{
  "\$schema": "https://paseo.sh/schemas/paseo.config.v1.json",
  "version": 1,
  "daemon": {
    "listen": "127.0.0.1:6767",
    "relay": { "enabled": true }
  },
  "worktrees": { "root": "$WORKTREES_DIR" }
}
EOF
  chown paseo:paseo "$PASEO_HOME/config.json"
fi

install -d -m 750 -g paseo /etc/paseo
[ -f /etc/paseo/claude.env ] || echo "CLAUDE_CODE_OAUTH_TOKEN=" > /etc/paseo/claude.env
chown root:paseo /etc/paseo/claude.env
chmod 640 /etc/paseo/claude.env

cat > /etc/systemd/system/paseo.service <<EOF
[Unit]
Description=Paseo daemon
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target

[Service]
User=paseo
Group=paseo
SupplementaryGroups=$GROUP
UMask=0002
Environment=PASEO_HOME=$PASEO_HOME
Environment=PATH=/usr/local/bin:/usr/bin:/bin
EnvironmentFile=/etc/paseo/claude.env
ExecStart=/usr/local/bin/paseo daemon run
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable paseo.service

echo
echo "node $(node -v) | bun $(bun --version) | gh $(gh --version | head -1 | awk '{print $3}') | claude $(claude --version | awk '{print $1}') | paseo $(paseo --version 2>/dev/null || echo '?') | $(psql --version | awk '{print $1" "$3}') | redis $(redis-server --version | awk '{print $3}' | cut -d= -f2)"
