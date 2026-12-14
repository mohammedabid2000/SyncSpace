#!/usr/bin/env bash
# Back up the whole SyncSpace database (the auth and public schemas) to
# backups/syncspace-<date>.dump on this machine. pg_dump runs inside the
# postgres container, so no password is typed or printed. The dump is in
# pg_dump's compressed "custom" format, read back with pg_restore
# (scripts/db-restore-check.sh tests that it can be). Keeps the newest
# $KEEP backups (14 by default) and deletes older ones.
# Usage: bash scripts/db-backup.sh [env-file]
set -Eeuo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="${1:-.env}"
backup_dir="${BACKUP_DIR:-$root/backups}"
keep="${KEEP:-14}"

cd -- "$root"
[[ -r "$env_file" ]] || { printf 'Missing environment file: %s\n' "$env_file" >&2; exit 1; }
compose=(docker compose --env-file "$env_file")

umask 077
mkdir -p -- "$backup_dir"
file="$backup_dir/syncspace-$(date +%Y%m%d-%H%M%S).dump"
partial="$file.part"
trap 'rm -f -- "$partial"' EXIT

# Written to a temporary name first: a failed or interrupted dump never
# leaves a file that looks like a good backup.
"${compose[@]}" exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' > "$partial"
[[ -s "$partial" ]] || { printf 'pg_dump wrote nothing.\n' >&2; exit 1; }
mv -- "$partial" "$file"
printf 'Backup written: %s (%s)\n' "$file" "$(du -h -- "$file" | cut -f1)"

# Retention: the file names sort by date, so drop all but the newest $keep.
mapfile -t old < <(ls -1 -- "$backup_dir"/syncspace-*.dump | sort | head -n -"$keep")
if (( ${#old[@]} > 0 )); then
    rm -f -- "${old[@]}"
    printf 'Deleted %d old backup(s); keeping the newest %s.\n' "${#old[@]}" "$keep"
fi
