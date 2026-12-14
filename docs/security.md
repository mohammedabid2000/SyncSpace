# Security

What protects SyncSpace at the infrastructure level, what each measure stops, and what is still open. See [networking.md](networking.md) for the network layout.

## 1. HTTPS everywhere a browser connects

- Nginx terminates TLS on port 8443 with the certificate from `scripts/generate-local-certs.sh` (`make certs`). Port 8080 only redirects to HTTPS (`NGINX_ALWAYS_TLS_REDIRECT=on`).
- Behind Nginx, containers talk plain HTTP on private Docker networks. The subject allows this for traffic inside the backend.
- The private key is generated locally and ignored by Git (`.gitignore`), never committed.
- Locally the certificate is self-signed, so browsers warn and `curl` needs `-k`. On a server, replace it with a Let's Encrypt certificate.

- Every answer of the HTTPS gateway carries `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Frame-Options: SAMEORIGIN` (no other site can frame SyncSpace). `Strict-Transport-Security` waits for a trusted certificate, and a `Content-Security-Policy` for the list of the frontend's sources.

Check: `openssl s_client -connect localhost:8443 </dev/null | grep -E "subject|Protocol"`, and `curl -ksI https://localhost:8443/ | grep -iE 'x-frame|nosniff|referrer'`.

## 2. Web Application Firewall (ModSecurity + OWASP CRS)

- The Nginx image is `owasp/modsecurity-crs`, with `MODSEC_RULE_ENGINE=On`: matching requests are **blocked** with 403, not just logged.
- It inspects every request, including `/api/` JSON bodies and the WebSocket upgrade on `/ws/`, before anything reaches the backend.
- Covered attack classes include SQL injection, XSS, path traversal, remote file inclusion, scanner signatures and protocol abuse.
- Allowed methods are GET, HEAD, POST, OPTIONS, PATCH and DELETE (`ALLOWED_METHODS`). The CRS default has no PATCH or DELETE, which the REST API needs.
- Login and register are rate-limited in nginx to slow down password guessing.

Check:

```bash
curl -ks -o /dev/null -w "%{http_code}\n" "https://localhost:8443/?q=<script>alert(1)</script>"   # 403
curl -ks -o /dev/null -w "%{http_code}\n" "https://localhost:8443/api/rooms?id=1'%20OR%20'1'='1"  # 403
```

### Audit log

Every blocked or failed request is written as one JSON line to `/var/log/syncspace/modsec_audit.json`, shipped by Filebeat, and indexed as `syncspace-waf-audit-*`. In Kibana, search for example `waf.transaction.messages.details.ruleId : 941100`.

Only audit parts **A, H and Z** are kept: client, request line, status and matched rules. Request headers (B) and bodies (I, J, E) are left out, so tokens, cookies and passwords never reach the disk or Elasticsearch. Logstash also removes `Authorization` and `Cookie` headers, in case the parts are ever widened.

## 3. Network isolation

- **Postgres** is only on the `database` network, which is `internal`. Nginx and the internet cannot reach it, and it cannot reach the internet.
- **Host ports** are all bound to `127.0.0.1`, so other machines on the same network cannot reach Kibana, Prometheus or Grafana. Vault has no host port at all.
- **Admin consoles** go through Nginx over HTTPS (3001 Grafana, 5601 Kibana, 9090 Prometheus). Grafana and Kibana have their own logins. Prometheus has none, so Nginx asks for `PROMETHEUS_USER` / `PROMETHEUS_PASSWORD` (`auth_basic`, a SHA-512 hash written at start by `infra/nginx/40-prometheus-htpasswd.sh`). With no password set, port 9090 refuses everyone.
- **The backend** is only reachable from outside through Nginx, so every request passes the WAF. It has no host port.

## 4. Docker socket hardening

The orchestrator has to create Neko containers, which needs the Docker API. Mounting `/var/run/docker.sock` directly would give it full control of the host.

Instead:

- only `docker-socket-proxy` (`tecnativa/docker-socket-proxy`) mounts the socket, read-only, on the internal `docker-api` network;
- the orchestrator reaches it with `DOCKER_HOST=tcp://docker-socket-proxy:2375`;
- the proxy allows `_ping` and the container endpoints (list, create, start, stop, remove) and answers **403** for images, volumes, networks, exec, swarm and system information.

Check from inside the orchestrator:

```bash
docker exec syncspace-orchestrator wget -qS -O /dev/null http://docker-socket-proxy:2375/containers/json   # 200
docker exec syncspace-orchestrator wget -qS -O /dev/null http://docker-socket-proxy:2375/images/json       # 403
```

**Limit:** the proxy filters which endpoints are called, not what a create request contains. A compromised orchestrator could still ask for a privileged container. The orchestrator code therefore hard-codes the Neko image and container settings (`services/orchestrator/src/neko/neko.service.ts`), and its session API requires the `x-orchestrator-token` header (401 otherwise).

## 5. Secrets

### Vault

The application secrets live in **HashiCorp Vault**, in server mode (`services/vault/config.hcl`): encrypted on disk in the `vault_data` volume, on the internal `vault` network, with no host port.

| Secret | Read by | Origin |
|---|---|---|
| `JWT_SECRET` | auth | Generated in Vault on the first start (64 hex characters), kept afterwards. |
| `ORCHESTRATOR_API_TOKEN` | backend, orchestrator | Generated in Vault on the first start, kept afterwards. |
| `DATABASE_URL` | auth, backend, backend-migrate | Copied from `.env` on each `make up` (Postgres itself still needs the password from `.env` to create its data directory). |
| `ADMIN_BOOTSTRAP_EMAIL` | auth | Copied from `.env` on each `make up`. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | auth | Copied from `.env` on each `make up`. Empty means Google login is off (the button answers 503). The redirect URI defaults to `https://localhost:<HTTPS_PORT>/api/auth/google/callback`. |

How it works:

1. **`vault-init`** (`services/vault/init.sh`) runs on every `make up`. On the first run it initializes Vault: 1 unseal key and a root token, stored in the `vault_init` volume, which only this job mounts. On every run it unseals Vault, which seals itself on each restart, then writes the secrets under `secret/auth`, `secret/backend` and `secret/orchestrator` (KV v2).
2. It writes **one policy per service**, which can only *read* that service's path, and creates **one token per service** in its own volume (`vault_token_auth`…). Each service mounts only its own volume, read-only. The previous token is revoked on each run.
3. Vault seals itself whenever its container restarts (a crash, `docker restart`, a reboot). Nothing unseals it until the next `make up`, which runs `vault-init` again; until then the services that read secrets cannot start.
4. Each service starts through **`services/vault/load-secrets.mjs`**: it reads the token, fetches its secrets, adds them to the environment and runs the real command. The service code is unchanged.
5. An **audit log** (`/vault/logs/audit.log`) records every request, with secret values hashed.

What this gives you:

- `docker inspect` on auth, backend or orchestrator shows **no secret** in the environment.
- The auth token reads `secret/auth` (200) but gets **403** on `secret/backend`, on `secret/orchestrator`, and when writing.
- Nothing outside the `vault` network can reach Vault: not the host, not nginx.

**Limits:**

- With a single unseal key stored next to Vault (read by `vault-init`), anyone with root on the Docker host can unseal it. In production you would use auto-unseal (a cloud KMS) or split the key between several people (Shamir, e.g. 3 of 5).
- Traffic to Vault is plain HTTP, but only on an internal network that no browser can reach.
- `disable_mlock = true` (`services/vault/config.hcl`): Vault normally locks its memory so secrets never reach swap, but rootless Docker caps how much memory a user can lock, and Vault then refuses to start ("Failed to lock memory: cannot allocate memory"). Unsealed secrets in Vault's memory can therefore be swapped to disk; the stored data stays encrypted either way. On a server with normal Docker, set it back to `false` and add `ulimits: memlock: -1` to the vault service.

### Other credentials

- `.env` (ignored by Git) keeps only what cannot come from Vault: the Postgres, Elasticsearch, Kibana and Grafana bootstrap passwords, and the password of the monitoring role below. `.env.example` holds placeholders only.
- `postgres-exporter` logs in as `syncspace_monitor`, a role created by the one-shot `postgres-monitor-init` job (`infra/postgres/create-monitor-role.sh`) with only `pg_monitor`: it reads the statistics views, but gets "permission denied" on every application table. Its password is `POSTGRES_MONITOR_PASSWORD`, applied again on every `make up`.
- Each ELK component has its own least-privilege account:
  - Logstash writes as `syncspace_log_writer`, which can only create documents in `syncspace-nginx-access-*`, `syncspace-waf-audit-*` and `syncspace-app-*`;
  - Kibana connects as `kibana_system`;
  - only the one-off init jobs use the `elastic` superuser.
- Trivy scans the repository for leaked secrets and HIGH/CRITICAL vulnerabilities in CI.

## 6. Log retention

The `syncspace-logs` lifecycle policy deletes daily log indices 30 days after creation, so logs (which contain client IPs) are not kept forever. `logstash-init` loads it from `infra/elk/elasticsearch/ilm-policy.json`.

A nightly snapshot of the log indices is kept 90 days on the `elasticsearch_snapshots` volume (archive and restore: `docs/kibana.md`). The access log has the path without its query string, the auth service's request logs carry no headers (Logstash drops them if present), and Kibana sends no usage data to Elastic.

## Still open

| Item | Owner |
|---|---|
| Vault unseal key is stored on the same host (see the limits above). Auto-unseal or Shamir key holders on a real server. | DevOps, at deployment |
| cAdvisor mounts `/var/run` read-only, which includes the Docker socket, so the socket proxy is not the only container that can reach it. | DevOps |
| Deleting a user in the auth service leaves the backend's copy (search, friends, rooms, messages). | Dev 3 + Dev 4 |
| Production TLS certificate (Let's Encrypt) and firewall rules for 443 and the Neko UDP range. | DevOps, at deployment |
| TURN server for WebRTC users behind strict NAT. | DevOps + Dev 2 |
| Neko containers publish their ports on the host and have no CPU or memory limits yet. | Dev 2 |
