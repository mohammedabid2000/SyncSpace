#!/bin/sh
set -eu

export VAULT_ADDR="http://vault:8200"
KEYS_FILE="/vault/init/keys"

until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
  sleep 1
done

if ! vault status -format=json 2>/dev/null | grep  -q '"initialized": true'; then
  umask 077
  vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"
  echo "vault-init: initialized Vault"
fi

UNSEAL_KEY=$(grep '^Unseal Key 1:' "$KEYS_FILE" | awk '{print $4}')
ROOT_TOKEN=$(grep '^Initial Root Token:' "$KEYS_FILE" | awk '{print $4}')

if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
  vault operator unseal "$UNSEAL_KEY" >/dev/null
  echo "vault-init: unsealed Vault"
fi

export VAULT_TOKEN="$ROOT_TOKEN"

vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true

JWT_SECRET=$(vault kv get -field=JWT_SECRET secret/auth 2>/dev/null || true)
if [ -z "$JWT_SECRET" ]; then
  JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

ORCH_TOKEN=$(vault kv get -field=ORCHESTRATOR_API_TOKEN secret/orchestrator 2>/dev/null || true)
if [ -z "$ORCH_TOKEN" ]; then
  ORCH_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

vault kv put secret/auth \
  JWT_SECRET="$JWT_SECRET" \
  DATABASE_URL="$DATABASE_URL" \
  ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}" \
  GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}" \
  GOOGLE_CLIENT_SECRET="${GOOGLE_CLIENT_SECRET:-}" \
  GOOGLE_REDIRECT_URI="${GOOGLE_REDIRECT_URI:-}" > /dev/null

vault kv put secret/backend \
  DATABASE_URL="$DATABASE_URL" \
  ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" > /dev/null

vault kv put secret/orchestrator \
  ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" > /dev/null

for svc in auth backend orchestrator; do
  vault policy write "$svc" - >/dev/null <<EOF
path "secret/data/${svc}" {
  capabilities = ["read"]
}
EOF

  token_file="/vault/tokens/${svc}/token"
  if [ -s "$token_file" ]; then
    vault token revoke "$(cat "$token_file")" >/dev/null 2>&1 || true
  fi

  umask 077
  vault token create -policy="$svc" -orphan -period=768h -display-name="$svc" -field=token > "$token_file"
  chown 1000:1000 "$token_file"
  chmod 0400 "$token_file"
done

echo "vault-init: done!"
