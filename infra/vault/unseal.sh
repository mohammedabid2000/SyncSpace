#!/bin/sh
# Long-running helper. Vault seals itself every time its container restarts
# (a crash, `docker restart`, a Docker or host reboot), and vault-init only
# runs on `make up`. Without this loop, a service that restarts while Vault
# is sealed cannot read its secrets and keeps failing until someone runs
# `make up` again. Every 5 s: if Vault is sealed and the unseal key written
# by vault-init exists, unseal it. Never prints the key.
set -u

export VAULT_ADDR=http://vault:8200
KEYS=/vault/init/keys

# Stop at once on `docker stop` (wait returns as soon as a signal arrives).
trap 'exit 0' TERM INT

while :; do
    rc=0
    vault status >/dev/null 2>&1 || rc=$?
    # 0 = unsealed, 1 = no answer (Vault is starting), 2 = sealed.
    if [ "$rc" -eq 2 ] && [ -s "$KEYS" ]; then
        if vault operator unseal "$(sed -n 's/^Unseal Key 1: //p' "$KEYS")" >/dev/null 2>&1; then
            echo "vault-unseal: Vault was sealed; unsealed it"
        else
            echo "vault-unseal: Vault is sealed and unsealing failed; retrying in 5 s"
        fi
    fi
    sleep 5 &
    wait $!
done
