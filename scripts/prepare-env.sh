#!/usr/bin/env bash
# Make sure the environment file exists and its JWT secret is safe to use.
# Usage: bash scripts/prepare-env.sh [env-file]
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$project_dir"
env_file="${1:-.env}"

# Only these two are generated. The database and Elasticsearch passwords are
# stored in their volumes, so changing them here would lock out an existing one.
if [[ "$env_file" == .env && ! -e .env ]]; then
    command -v openssl >/dev/null || { printf 'Install OpenSSL to generate secrets.\n' >&2; exit 1; }
    umask 077
    temp_file="$(mktemp .env.XXXXXX)"
    trap 'rm -f -- "$temp_file"' EXIT
    sed -e "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 32)|" \
        -e "s|^ORCHESTRATOR_API_TOKEN=.*|ORCHESTRATOR_API_TOKEN=$(openssl rand -hex 32)|" \
        .env.example > "$temp_file"
    mv -- "$temp_file" .env
    trap - EXIT
    printf 'Created .env with a random JWT_SECRET and ORCHESTRATOR_API_TOKEN.\n'
fi

[[ -r "$env_file" ]] || { printf 'Cannot read %s.\n' "$env_file" >&2; exit 1; }

# Last assignment wins, as in Docker Compose. Drop a CR and surrounding quotes.
jwt_secret="$(sed -n 's/^JWT_SECRET=//p' "$env_file" | tail -n 1 | tr -d '\r')"
jwt_secret="${jwt_secret#[\"\']}"
jwt_secret="${jwt_secret%[\"\']}"

if (( ${#jwt_secret} < 32 )) || [[ "${jwt_secret,,}" == changeme* ]]; then
    printf 'JWT_SECRET in %s is missing, shorter than 32 characters or still the public example.\n' "$env_file" >&2
    printf 'Put the output of this command in it: openssl rand -hex 32\n' >&2
    exit 1
fi
