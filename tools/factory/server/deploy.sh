#!/usr/bin/env bash
# Run locally from the repo root: tools/factory/server/deploy.sh ops@<host> (or set FACTORY_HOST)
# Copies the runner to /opt/factory (root-owned, read-only for the runner and agents) and
# installs its dependencies there.
set -euo pipefail
HOST="${1:-${FACTORY_HOST:?usage: deploy.sh ops@<host>}}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"

rsync -az --delete --exclude node_modules --exclude .e2e "$SRC/" "$HOST:/tmp/factory-deploy/"
ssh "$HOST" 'set -e
  sudo mkdir -p /opt/factory/tools/factory
  sudo rsync -a --delete --exclude node_modules /tmp/factory-deploy/ /opt/factory/tools/factory/
  sudo chown -R root:root /opt/factory
  sudo chmod -R go-w,a+rX /opt/factory
  cd /opt/factory/tools/factory && sudo env PATH=/usr/local/bin:/usr/bin:/bin bun install --frozen-lockfile 2>&1 | tail -2
  rm -rf /tmp/factory-deploy
  echo "deployed $(date -u +%FT%TZ)"'
