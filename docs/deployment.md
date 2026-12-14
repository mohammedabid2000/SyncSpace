# Deployment

How to run SyncSpace locally with one command, what that command does, and how the server deployment works.

## Requirements

- Docker Engine with the Compose plugin (`docker compose version`). Rootless Docker works.
- GNU Make, Bash, OpenSSL and curl.
- RAM: the stack uses about **3 GB** once started (Elasticsearch ~850 MB, Logstash ~500 MB, Kibana ~450 MB, the rest under 150 MB each), plus about **0.4 GB per open room** (its Neko Firefox). On an 8 GB machine, close other heavy programs before `make up`: measured with a browser already open, the machine swapped hard and video connections timed out.
- Monitoring (Prometheus, Grafana, cAdvisor, node-exporter, postgres-exporter) is not needed for the app. To save memory, start without it, for example `make up SERVICES="vault vault-init frontend nginx postgres redis auth backend elasticsearch logstash kibana kibana-dashboards filebeat docker-socket-proxy orchestrator"` (`make test` then fails on its last check, the exporter).

## First run

```bash
git clone git@github.com:mohammedabid2000/SyncSpace.git
cd SyncSpace
make                          # same as make up; creates .env and pulls the Neko image
make test                     # smoke tests through the HTTPS gateway
```

Open <https://localhost:8443> and accept the self-signed certificate.

## What `make up` does

1. `make env` creates `.env` from `.env.example` if there is none. `JWT_SECRET` and `ORCHESTRATOR_API_TOKEN` are not in it: `vault-init` generates them inside Vault on the first start (see [security.md](security.md#vault)).
2. `make certs` creates `infra/nginx/certs/server.crt` and `server.key` if they don't exist yet.
3. The Makefile reads the Docker socket path from the active Docker context (`DOCKER_SOCKET`), so the socket proxy works with rootless Docker too.
4. `docker compose up -d --build` starts the services listed in `SERVICES`. The start order is in [networking.md](networking.md#start-order). Database migrations run automatically through the `backend-migrate` job.
5. `make neko-image` pulls the Neko image if the host doesn't have it, because the socket proxy blocks image pulls. It comes last and retries, so a failed download never keeps the site down, but `make up` then ends with an error.

The first start creates every database and index, so allow 5 to 10 minutes on a busy machine. The healthchecks give slow services up to 2 minutes (Postgres, the Node services) and 3 minutes (Elasticsearch) before counting a failure. If `make up` still stops with `dependency failed to start: container ... is unhealthy`, run `make up` again: it continues where it stopped.

The other `changeme_*` values (Elasticsearch, Kibana, Logstash, Grafana, Prometheus, the monitoring role) and the PostgreSQL password are not generated: most are stored in a volume on first start, so changing them later needs extra steps. Set them before the first `make` on a server.

## Make targets

| Target | What it does |
|---|---|
| `make` / `make up` | Create `.env`, certs and the Neko image if needed, then build and start the services. |
| `make env` | Create or check the environment file. |
| `make neko-image` | Pull the Neko image if it is missing. |
| `make down` | Stop and remove containers and networks. **Volumes (data, logs) are kept.** |
| `make re` | `down -v` then rebuild. **Deletes all volumes**: database, logs, Elasticsearch data. |
| `make ps` | Container status. |
| `make logs SERVICES="backend nginx"` | Follow logs of the services you name. |
| `make test` | HTTPS gateway, WAF-protected pages, `/api/`, `/api/auth/` and `/ws/` routes, orchestrator and Vault health, Elasticsearch, the snapshot policy, the Kibana dashboards, the Postgres exporter (`pg_up 1` with its read-only role), and the admin consoles (Grafana, Kibana, Prometheus's login). |
| `make config` | Validate `docker-compose.yml` with the env file. |
| `make psql` | Interactive SQL shell inside the Postgres container. |
| `make db-test` | One-line database connection check. |
| `make db-backup` | Dump the database to `backups/syncspace-<date>.dump` (ignored by Git, readable by you only). Keeps the newest 14. |
| `make db-restore-check` | Restore the newest dump into a temporary database, compare every table's row count with the live one, then drop it. The live database is not touched. |
| `make update-db` | Apply a changed `POSTGRES_PASSWORD` without deleting data. |
| `make certs FORCE=1` | Rotate the local certificate, then recreate nginx. |

## Environment variables

`.env.example` documents each one. The ones that matter most:

| Variable | Used by | Notes |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | postgres, backend, backend-migrate | URL-encode special characters if you set `DATABASE_URL` yourself. |
| `ELASTIC_PASSWORD`, `KIBANA_PASSWORD`, `LOGSTASH_ES_PASSWORD` | ELK | The last two need at least 6 characters. |
| `ADMIN_BOOTSTRAP_EMAIL` | auth, through Vault | Whoever registers with it becomes a global admin. Keep it private; empty means no automatic admin. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | auth, through Vault | Google login. Empty means the "Continue with Google" button answers 503. See [Google login](#google-login). |
| `GOOGLE_REDIRECT_URI` | auth, through Vault | Only when the site is not `https://localhost:<HTTPS_PORT>`. |
| `POSTGRES_MONITOR_PASSWORD` | postgres-monitor-init, postgres-exporter | Password of the read-only `syncspace_monitor` role. Applied again on every `make up`. |
| `NEKO_WEBRTC_NAT1TO1` | orchestrator → Neko | `127.0.0.1` locally, the server's public IP in production. |
| `VITE_API_URL`, `VITE_REALTIME_URL` | frontend build | Default to `/api` and `/ws`. Baked in at build time, so rebuild the frontend after changing them. |
| `HTTP_PORT`, `HTTPS_PORT` | nginx | Unprivileged defaults (8080/8443) for rootless Docker. |

## Google login

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), create an **OAuth client ID** of type **Web application**.
2. Add the authorized redirect URI `https://localhost:8443/api/auth/google/callback` (your `HTTPS_PORT`, or your domain on a server).
3. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then run `make up`. `vault-init` copies them into Vault (`secret/auth`) and logs `Google login: configured`; restart auth if it was already running: `docker compose restart auth`.
4. Check: `curl -ks -o /dev/null -w "%{http_code} %{redirect_url}\n" https://localhost:8443/api/auth/google` prints `302 https://accounts.google.com/...`.

The callback creates or links the account (only for a verified Google email), sets the same refresh cookie as a password login, and sends the browser to `/home`.

## CI/CD

- **CI** (`.github/workflows/ci.yml`) runs on pushes to `main`, `develop` and `devops`, and on pull requests to `main` and `develop`:
  - validates Compose and the Bash scripts;
  - installs, builds and unit-tests the frontend, backend and orchestrator;
  - installs the auth service and checks that every file parses (it has no tests yet);
  - builds the Docker images;
  - runs the Trivy vulnerability and secret scan.
- **CD** (`.github/workflows/deploy.yml`) runs on pushes to `main`, or by hand. It connects to the server over SSH, resets the server's clone to `origin/main`, then runs `make up` and `make test`. It skips itself until these repository secrets exist:

| Secret | Value |
|---|---|
| `VPS_HOST` | Server address |
| `VPS_USER` | SSH user (member of the `docker` group, or rootless Docker) |
| `SSH_PRIVATE_KEY` | Private key allowed to log in as that user |
| `VPS_APP_DIR` | Path of the repository clone on the server, which has its own `.env` |

## Server checklist

1. Clone the repository into `VPS_APP_DIR` and create `.env` with real secrets.
2. Replace the self-signed certificate with a real one, and serve on 443. Set `HTTPS_PORT=443`, or put the host firewall/NAT in front of 8443.
3. Set `NEKO_WEBRTC_NAT1TO1` to the public IP.
4. Open only 443/tcp and the Neko UDP range in the firewall.
5. `make up && make test`.
