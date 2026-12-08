#!/usr/bin/env bash
# Make sure the environment file exists.
# Usage: bash scripts/prepare-env.sh [env-file]
#
# The application secrets (JWT_SECRET, ORCHESTRATOR_API_TOKEN) are no longer
# in this file: vault-init generates them inside Vault on the first start.
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$project_dir"
env_file="${1:-.env}"

if [[ "$env_file" == .env && ! -e .env ]]; then
    umask 077
    cp -- .env.example .env
    printf 'Created .env from .env.example.\n'
fi

[[ -r "$env_file" ]] || { printf 'Cannot read %s.\n' "$env_file" >&2; exit 1; }
