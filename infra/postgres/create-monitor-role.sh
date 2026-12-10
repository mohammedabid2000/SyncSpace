#!/bin/sh
# One-shot job, run by every `make up` before postgres-exporter starts.
# Creates (or updates) the read-only role the exporter logs in with, so the
# exporter never holds the application's database password. pg_monitor can
# read the statistics views but no application table.
# The password comes from POSTGRES_MONITOR_PASSWORD and is never printed.
set -eu

: "${MONITOR_PASSWORD:?Set POSTGRES_MONITOR_PASSWORD in your environment file}"

# PGHOST, PGUSER, PGPASSWORD and PGDATABASE come from the environment.
# Postgres is healthy before we start, but wait a little anyway in case it
# is still finishing its first start.
tries=0
until psql -q -c 'SELECT 1' >/dev/null 2>&1; do
    tries=$((tries + 1))
    [ "$tries" -ge 30 ] && { echo "postgres-monitor-init: cannot connect to $PGHOST" >&2; exit 1; }
    sleep 2
done

psql -v ON_ERROR_STOP=1 -q -v monitor_password="$MONITOR_PASSWORD" <<'SQL'
SELECT 'CREATE ROLE syncspace_monitor LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'syncspace_monitor')
\gexec
ALTER ROLE syncspace_monitor WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
    PASSWORD :'monitor_password';
GRANT pg_monitor TO syncspace_monitor;
SQL

echo "postgres-monitor-init: role syncspace_monitor is ready (pg_monitor, read-only)"
