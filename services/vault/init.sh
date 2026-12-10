#!/bin/sh
# One-shot job, run by every `make up` before the services that need secrets.
#   1. First run only: initialize Vault (one unseal key + a root token, kept in
#      the vault_init volume, which only this job mounts).
#   2. Every run: unseal Vault (it seals itself on each restart).
#   3. Write each service's secrets under secret/<service>.
#   4. Give each service its own token that can read only its own secrets.
# Never prints a secret.
set -eu

export VAULT_ADDR=http://vault:8200
KEYS=/vault/init/keys
SERVICES="auth backend orchestrator"

log() { echo "vault-init: $*"; }

# 1 = no answer yet. 0 (unsealed) and 2 (sealed) both mean the server is up.
tries=0
while :; do
    rc=0
    vault status >/dev/null 2>&1 || rc=$?
    [ "$rc" -ne 1 ] && break
    tries=$((tries + 1))
    # A first start with every service booting at once took almost 2 minutes
    # on a busy 8 GB machine; this continues as soon as Vault answers.
    [ "$tries" -ge 300 ] && { log "Vault did not answer within 300 s"; exit 1; }
    sleep 1
done

if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
    umask 077
    vault operator init -key-shares=1 -key-threshold=1 > "$KEYS.tmp"
    mv "$KEYS.tmp" "$KEYS"
    log "initialized Vault"
fi
[ -s "$KEYS" ] || { log "Vault is initialized but its keys are missing (vault_init volume lost); run 'make re' to start over"; exit 1; }

if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
    # "unseal" takes the key as an argument (it has no stdin mode); this
    # container is short-lived and the output is discarded.
    vault operator unseal "$(sed -n 's/^Unseal Key 1: //p' "$KEYS")" >/dev/null
    log "unsealed Vault"
fi
VAULT_TOKEN="$(sed -n 's/^Initial Root Token: //p' "$KEYS")"
export VAULT_TOKEN

vault secrets list | grep -q '^secret/' || vault secrets enable -path=secret kv-v2 >/dev/null
# Audit log: every secret read is recorded (who, which path, when).
vault audit list 2>/dev/null | grep -q '^file/' || vault audit enable file file_path=/vault/logs/audit.log >/dev/null

# Random secrets are created once and then kept, so logins and the
# backend <-> orchestrator token stay valid across restarts.
random() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
current() { vault kv get -field="$2" "secret/$1" 2>/dev/null || true; }

JWT_SECRET="$(current auth JWT_SECRET)"
[ -n "$JWT_SECRET" ] || JWT_SECRET="$(random)"
ORCHESTRATOR_API_TOKEN="$(current orchestrator ORCHESTRATOR_API_TOKEN)"
[ -n "$ORCHESTRATOR_API_TOKEN" ] || ORCHESTRATOR_API_TOKEN="$(random)"

# The database password still comes from .env: Postgres needs it to create
# its data directory. ADMIN_BOOTSTRAP_EMAIL and the Google login settings are
# copied from .env on each run, so changing them only needs `make up`.
vault kv put secret/auth \
    JWT_SECRET="$JWT_SECRET" \
    DATABASE_URL="$DATABASE_URL" \
    ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}" \
    GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}" \
    GOOGLE_CLIENT_SECRET="${GOOGLE_CLIENT_SECRET:-}" \
    GOOGLE_REDIRECT_URI="${GOOGLE_REDIRECT_URI:-}" >/dev/null
if [ -n "${GOOGLE_CLIENT_ID:-}" ] && [ -n "${GOOGLE_CLIENT_SECRET:-}" ]; then
    log "Google login: configured (redirect URI ${GOOGLE_REDIRECT_URI:-unset})"
else
    log "Google login: not configured (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env)"
fi
vault kv put secret/backend \
    DATABASE_URL="$DATABASE_URL" \
    ORCHESTRATOR_API_TOKEN="$ORCHESTRATOR_API_TOKEN" >/dev/null
vault kv put secret/orchestrator \
    ORCHESTRATOR_API_TOKEN="$ORCHESTRATOR_API_TOKEN" >/dev/null

# One policy and one token per service. A token is only used when its
# service starts, so the previous one is revoked and replaced on each run.
for svc in $SERVICES; do
    printf 'path "secret/data/%s" {\n  capabilities = ["read"]\n}\n' "$svc" | vault policy write "$svc" - >/dev/null

    file="/vault/tokens/$svc/token"
    [ -s "$file" ] && vault token revoke "$(cat "$file")" >/dev/null 2>&1 || true
    umask 077
    vault token create -policy="$svc" -orphan -period=768h -display-name="$svc" -field=token > "$file.tmp"
    mv "$file.tmp" "$file"
    # uid 1000 is the "node" user the auth and backend images run as.
    chown 1000:1000 "$file"
    chmod 0400 "$file"
done

log "secrets and tokens ready for: $SERVICES"
