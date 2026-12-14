#!/usr/bin/env bash
# Prove that a backup can be restored, without touching the real database:
# restore it into a temporary database (syncspace_restore_check) on the same
# server, compare its tables and row counts with the live database, then drop
# the temporary database. Fails if the restore fails or a table is missing.
# Rows added after the backup show up as a difference in the counts only.
# Usage: bash scripts/db-restore-check.sh [env-file] [backup-file]
#        (default backup: the newest backups/syncspace-*.dump)
set -Eeuo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="${1:-.env}"
backup_dir="${BACKUP_DIR:-$root/backups}"
check_db=syncspace_restore_check

cd -- "$root"
[[ -r "$env_file" ]] || { printf 'Missing environment file: %s\n' "$env_file" >&2; exit 1; }
compose=(docker compose --env-file "$env_file")

file="${2:-$(ls -1 -- "$backup_dir"/syncspace-*.dump 2>/dev/null | sort | tail -n 1)}"
[[ -n "$file" && -s "$file" ]] || { printf 'No backup found; run "make db-backup" first.\n' >&2; exit 1; }
printf 'Checking %s\n' "$file"

# Runs in the postgres container as the application user; the database name
# comes as an argument, the password is never needed (local socket).
psql_in() {
    local db="$1"; shift
    "${compose[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$0" -v ON_ERROR_STOP=1 -Atq "$@"' "$db" "$@"
}
drop_check_db() {
    "${compose[@]}" exec -T postgres sh -c 'PGOPTIONS="-c client_min_messages=warning" dropdb -U "$POSTGRES_USER" --if-exists "$0"' "$check_db"
}
trap drop_check_db EXIT

drop_check_db
"${compose[@]}" exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" "$0"' "$check_db"
"${compose[@]}" exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$0" --exit-on-error --no-owner' "$check_db" < "$file"

# Exact row count of every table of the auth and public schemas.
count_query="SELECT table_schema || '.' || table_name,
  (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables
WHERE table_schema IN ('auth', 'public') AND table_type = 'BASE TABLE'
ORDER BY 1"
live_db="$("${compose[@]}" exec -T postgres sh -c 'printf %s "$POSTGRES_DB"')"
live="$(psql_in "$live_db" -F ' ' -c "$count_query")"
restored="$(psql_in "$check_db" -F ' ' -c "$count_query")"

missing=0
printf '%-32s %10s %10s\n' table live restored
while read -r table live_count; do
    restored_count="$(awk -v t="$table" '$1 == t { print $2 }' <<<"$restored")"
    [[ -n "$restored_count" ]] || { restored_count=MISSING; missing=1; }
    printf '%-32s %10s %10s\n' "$table" "$live_count" "$restored_count"
done <<<"$live"

if (( missing )); then
    printf 'Restore check FAILED: a table is missing from the backup.\n' >&2
    exit 1
fi
printf 'Restore check passed: every table was restored. Dropping %s.\n' "$check_db"
