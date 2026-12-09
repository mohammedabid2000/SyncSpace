# Vault in server mode: secrets are kept encrypted on disk in the vault_data
# volume and survive restarts. Vault starts sealed; vault-init unseals it.
storage "file" {
  path = "/vault/file"
}

# Plain HTTP on the private "vault" Docker network only. That network is
# internal (no host port, no route out) and only the services that read
# secrets are attached to it. Browsers never reach Vault.
listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

api_addr = "http://vault:8200"
ui       = false

# Vault normally locks its memory (mlock) so secrets are never swapped to
# disk. Rootless Docker caps how much memory a user may lock, so mlock fails
# there with "cannot allocate memory" and Vault restarts forever. Secrets in
# memory may now reach swap; the data on disk stays encrypted either way.
disable_mlock = true
