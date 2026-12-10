# Troubleshooting

Start with `make ps`. A healthy stack shows every long-running service as `Up` (with `(healthy)` where a healthcheck exists), and the one-off jobs `vault-init`, `backend-migrate`, `logstash-init`, `kibana-init` and `kibana-dashboards` as `Exited (0)`. Anything `Restarting` or `Exited (1)`: read its logs first with `make logs SERVICES=<name>`.

## Build

**`npm ci can only install packages when your package.json and package-lock.json are in sync`**
Someone changed `package.json` without updating the lock file, or edited the lock file by hand. Regenerate the lock file with the same npm version as the image:

```bash
cd services/backend   # or frontend / orchestrator
docker run --rm -e HOME=/tmp -v "$PWD":/app -w /app node:22-alpine \
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund
```

Use `node:24-alpine` for the frontend. Commit the updated `package-lock.json`.

## Gateway

| Symptom | Cause | Fix |
|---|---|---|
| `/api/...` returns the React HTML | The Nginx container runs an old config. | `make up` (rebuilds nginx), then `docker exec syncspace-nginx nginx -T \| grep "location /api/"`. |
| `502 Bad Gateway` on `/api/`, `/api/auth/` or `/ws/` | The backend or auth is down or restarting. | `make logs SERVICES="backend auth"`. After a restart, Nginx finds the service's new address within about 2 s ([networking.md](networking.md#gateway-routes)); a 502 that lasts means the service itself is failing. |
| `403 Forbidden` on a normal request | A ModSecurity rule matched. | Kibana → `syncspace-waf-audit-*`, find the request, read `waf.transaction.messages`. Fix the request, or add a narrow CRS exclusion for that rule ID and path. |
| Browser certificate warning | Self-signed local certificate. | Expected locally. `make certs FORCE=1` regenerates it. |
| auth, backend or orchestrator restarting, logs say `[vault] ... HTTP 503, retry` | Vault restarted (after a reboot, for example) and is sealed again. | `vault-unseal` unseals it within 5 s and the services start on their next try. If it lasts longer, check `docker logs syncspace-vault-unseal`, then run `make up`. |
| Vault restarts over and over; `docker logs syncspace-vault` says `Failed to lock memory: cannot allocate memory` | Vault tries to lock its memory, and rootless Docker caps locked memory per user. | `services/vault/config.hcl` must contain `disable_mlock = true` (see [security.md](security.md#vault)). Then `docker compose restart vault`. |
| `vault-init` exits with `keys are missing (vault_init volume lost)` | The `vault_init` volume was deleted but `vault_data` was not, so Vault can no longer be unsealed. | `make re` (deletes all volumes and starts over). |
| `429 Too Many Requests` on login | The nginx rate limit. | Wait a few seconds. |
| `make up` fails on port 8080/8443 | Something else uses the port. | Set `HTTP_PORT`/`HTTPS_PORT` in `.env`. |
| First `make up` stops with `dependency failed to start: container syncspace-postgres is unhealthy` (or another service) | The machine was too slow: creating the database or starting Java took longer than the healthcheck's grace period (2 to 3 minutes). Usually low RAM and swapping. | Run `make up` again; it continues where it stopped. Close heavy programs, or start without monitoring (see [deployment.md](deployment.md#requirements)). |
| "Continue with Google" shows `{"error":"Google OAuth is not configured on this server"}` (503) | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is empty. | Set both in `.env` ([deployment.md](deployment.md#google-login)), run `make up`, then `docker compose restart auth`. `docker compose logs vault-init` must say `Google login: configured`. |
| Google sends you back with `redirect_uri_mismatch` | The redirect URI registered in Google Cloud differs from the one in Vault. | Register exactly `https://localhost:<HTTPS_PORT>/api/auth/google/callback`, or set `GOOGLE_REDIRECT_URI` to the one you registered. |

## Backend and database

| Symptom | Cause | Fix |
|---|---|---|
| `500` and `The table public.rooms does not exist` | Migrations didn't run. | `make logs SERVICES=backend-migrate`. It must end with "All migrations have been successfully applied" or "No pending migrations". |
| `backend-migrate` exits 1 | Database unreachable or a broken migration. | Check `DATABASE_URL`/`POSTGRES_*` in `.env`, then the migration SQL. |
| Can't connect to `127.0.0.1:5432` from the host | By design: the database network is internal. | `make psql`, or `make db-test`. |
| `make test` fails on `pg_up 1`, or the `postgresql` target is down in Prometheus | The exporter cannot log in as `syncspace_monitor`. | `docker compose logs postgres-monitor-init` must end with `role syncspace_monitor is ready`. Check `POSTGRES_MONITOR_PASSWORD` in `.env`, then `make up` (the job sets the password again). |
| Password authentication failed after changing `POSTGRES_PASSWORD` | Postgres only reads it when the volume is first created. | `make update-db`. |

## Orchestrator and Neko

| Symptom | Cause | Fix |
|---|---|---|
| `401` on `/sessions` | The backend and orchestrator tokens differ (one started before `vault-init` ran again). | `docker compose restart backend orchestrator`; both read `secret/*/ORCHESTRATOR_API_TOKEN` from Vault. |
| `/docker/health` fails, proxy logs show connection errors | The proxy can't reach the Docker socket. | `make` sets `DOCKER_SOCKET` from `docker context inspect`. Check `echo $DOCKER_SOCKET` and that the path exists. |
| Session start fails with `No such image` | The proxy blocks image pulls. | `make neko-image` on the host. |
| Video stays black but the page loads | WebRTC UDP can't reach the browser. | Check `NEKO_WEBRTC_NAT1TO1` and that the session's UDP port is published and not firewalled. |

## Logs (ELK)

| Symptom | Cause | Fix |
|---|---|---|
| Kibana says it is not ready | Still starting (1–2 min), or `kibana-init` failed. | `make logs SERVICES="kibana-init kibana"`. |
| Discover is empty | Wrong data view or time range. | Pick the data view (gateway, WAF or application logs) and "Last 15 minutes", then make a fresh request. |
| No SyncSpace dashboards in Kibana | `kibana-dashboards` failed (Kibana too slow to start, wrong `ELASTIC_PASSWORD`). | `docker compose logs kibana-dashboards`, then `make up` to import again. |
| No application logs (`syncspace-app-*`) | Logstash was down when the lines were written (GELF over UDP is not resent), or its UDP port is missing. | `docker port syncspace-logstash` must show `12201/udp`; `docker inspect -f '{{.HostConfig.LogConfig.Type}}' syncspace-backend` must print `gelf`. `docker logs` still has the lines. |
| Still empty | Pipeline broken somewhere. | Follow a request: `docker exec syncspace-nginx tail -1 /var/log/syncspace/access.json` → `docker exec syncspace-filebeat-1 filebeat test output` → `make logs SERVICES=logstash`. |
| `logstash-init` or `kibana-init` exits 1 | Wrong `ELASTIC_PASSWORD`, `LOGSTASH_ES_PASSWORD`/`KIBANA_PASSWORD` shorter than 6 characters, or Elasticsearch did not answer for several minutes (both jobs try a slow request 12 times, 30 s each, 5 s apart). | `docker compose logs logstash-init kibana-init` names the request and the HTTP status. Fix `.env`, or free memory, then `make up`. |
| Elasticsearch never becomes healthy | Not enough memory. | Free RAM, or lower `ES_JAVA_OPTS`. |

## Networks

**Changed `internal` or another network setting, but nothing changed.** Compose doesn't recreate an existing network. Run `make down && make up` (volumes are kept).

**Check isolation:**

```bash
docker network inspect syncspace_database --format '{{.Internal}}'                       # true
docker exec syncspace-postgres wget -q -T 3 -O /dev/null http://1.1.1.1 || echo blocked   # blocked
```
