#!/bin/sh
# Bun exits on SIGTERM without running handlers, so this wrapper owns shutdown: it runs the
# stack in its own process group and kills the whole group (Medusa, Vite) on the way out.
dir=$(dirname "$0")
setsid bun "$dir/stack.ts" &
pid=$!
stop() {
  kill -TERM -"$pid" 2>/dev/null
  sleep 5
  kill -KILL -"$pid" 2>/dev/null
  PGPASSWORD="${DB_PASSWORD:-postgres}" psql -h "${DB_HOST:-localhost}" -U "${DB_USERNAME:-postgres}" -d postgres -Atc \
    "select datname from pg_database where datname like 'mercur_e2e_%'" | while read -r db; do
    PGPASSWORD="${DB_PASSWORD:-postgres}" psql -h "${DB_HOST:-localhost}" -U "${DB_USERNAME:-postgres}" -d postgres -qc "drop database if exists \"$db\" with (force)"
  done
  exit 0
}
trap stop TERM INT
wait "$pid"
stop
