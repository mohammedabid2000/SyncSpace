# DevOps branch
## Main ressources used :
#### Docker Compose networking https://docs.docker.com/compose/how-tos/networking/
#### Docker startup order and health checks https://docs.docker.com/compose/how-tos/startup-order/

#### NGINX WebSocket proxying https://nginx.org/en/docs/http/websocket.html

#### Neko installation and architecture entry point https://neko.m1k1o.net/docs/v3/installation

#### Vault server configuration and seal/unseal https://developer.hashicorp.com/vault/docs/concepts/seal

#### Prometheus overview https://prometheus.io/docs/introduction/overview/!

#### WAFModsecurity main repo and documentation https://github.com/owasp-modsecurity/ModSecurity-nginx

Project architecture :
![alt text](pics/arch.png)

Room lifecycle :
![alt text](pics/room-lifecycle.png)

---

# SyncSpace: the whole infrastructure, explained by following one user

**The short version:** the whole chain works end to end and starts with one `make`: the HTTPS gateway with its WAF, the React app, the auth service, the NestJS backend with WebSockets and Redis, the Neko orchestrator, Vault, ELK and monitoring. A user can sign up, create a room, invite friends, watch the shared Firefox together and chat. What is still open is listed in section 5.

---

## 1. The basic ideas

| Term | What it means here |
|---|---|
| **HTTP** | The text format a browser uses to talk to a server: `GET /signin`, `POST /api/rooms {...}`. Anyone on the network path can read it. |
| **HTTPS** | HTTP sent inside a **TLS** encrypted tunnel. The server proves who it is with a certificate (ours is self-signed, made by `scripts/generate-local-certs.sh`). The subject requires HTTPS for every connection from a browser. |
| **TLS termination** | Nginx is the only container that decrypts. Behind it, traffic between containers is plain HTTP. The subject allows this ("connections inside the backend can be without encryption"). |
| **Reverse proxy** | One front door (`nginx`) that receives every request and forwards it to the right internal container based on the URL path. |
| **WAF (ModSecurity + OWASP CRS)** | A filter inside Nginx that reads every request (URL, headers, body) and checks it against the OWASP Core Rule Set: SQL injection, XSS, path traversal, scanners and so on. A match returns **403** before the request reaches the app. Tested: `?q=<script>alert(1)</script>` → **403**, a normal page → **200**. |
| **API** | The list of URLs the backend promises to answer, each with a fixed input and output. For example, `POST /api/auth/login {email,password}` → `{accessToken}`. React doesn't touch the database; it only calls these URLs. |
| **REST vs WebSocket** | REST is one request and one reply (login, create room). A WebSocket is a connection that stays open so the server can push messages, for chat, presence and "X joined". It starts as an HTTP request with an `Upgrade: websocket` header. |
| **WebRTC** | Peer-style media streaming (video and audio) over **UDP**, with very low delay. Neko uses it to stream the remote browser. It does **not** go through a normal HTTP proxy. |

---

## 2. Containers, networks and ports

```
                 HOST MACHINE (127.0.0.1 only, plus each room's media port)
  Browser ──http :8080──┐
  Browser ──https:8443──┤
                        ▼
              ┌───────────────────────┐  network: frontend
              │ nginx + ModSecurity   │──────────────────────► frontend:3000 (static React, its own nginx)
              │ (TLS ends here)       │  network: backend
              └──────────┬────────────┘
                         ├── /api/auth/*  ──► auth:4000 (Fastify: accounts, tokens, Google login)
                         ├── /api/*, /ws/* ─► backend:3000 (NestJS: rooms, friends, chat) ──► redis (pub/sub)
                         │                       ├── database network (internal) ──► postgres:5432
                         │                       └──► orchestrator:3100 ──► docker-socket-proxy ──► Docker
                         └── /neko/<id>/* ──► syncspace-neko-<id>:8080 (Firefox, network syncspace-neko)
  Browser ◄══ WebRTC video/audio, UDP (TCP fallback) 55000–55099 ══ syncspace-neko-<id>   (not through nginx)

   writes access.json ──►[volume nginx_access_logs]──► filebeat ──:5044──► logstash ──:9200──► elasticsearch
   services' stdout/stderr ──► Docker gelf driver ──udp 127.0.0.1:12201──┘                         ▲
                                          Browser ──https 127.0.0.1:5601──► nginx ──► kibana ┘
   vault:8200 (internal network) · nginx (HTTPS) 127.0.0.1:9090 ──► prometheus · 127.0.0.1:3001 ──► grafana · exporters
```

**Seven Docker networks** (`docker-compose.yml`, details in `docs/networking.md`):
- `frontend`: nginx and frontend only.
- `backend`: nginx, auth, backend, orchestrator, the ELK containers and monitoring.
- `database` (internal): postgres and the services that use it (auth, backend, backend-migrate, postgres-monitor-init, postgres-exporter). No route in from the host, no route out to the internet. Nginx can't reach the database, because it shares no network with it.
- `vault` (internal): Vault and the services that read secrets from it.
- `redis` (internal): Redis and the backend.
- `docker-api` (internal): only the orchestrator and the Docker socket proxy.
- `syncspace-neko`: nginx and the Neko browser containers. Not internal, because Firefox needs the internet.

Inside a network, containers find each other by service name: `http://backend:3000` and `postgres:5432` are resolved by Docker's DNS.

| Service | Inside port | Host binding | Purpose |
|---|---|---|---|
| nginx | 8080 / 8443, 3001 / 5601 / 9090 | `127.0.0.1` on each | 8080 only sends a 301 redirect to HTTPS. 8443 decrypts TLS, runs the WAF, then routes. 3001, 5601 and 9090 are HTTPS-only fronts for Grafana, Kibana and Prometheus. |
| frontend | 3000 | none (through nginx only) | Built React files served by a small nginx. |
| backend | 3000 |  none (through nginx only) | NestJS API and WebSocket gateway |
| auth | 4000 | none (through nginx only) | Accounts, passwords, tokens, Google login (Fastify) |
| orchestrator | 3100 | none | Starts and stops the Neko browsers |
| postgres | 5432 | none (internal network) | Database |
| redis | 6379 | none (internal network) | Relays room events between backend instances |
| elasticsearch | 9200 | none | Stores and searches logs |
| logstash | 5044, 12201/udp | `127.0.0.1:12201/udp` | Receives events from Filebeat, and the services' logs from the Docker daemon (GELF) |
| kibana | 5601 | none (`https://localhost:5601` through nginx) | Log UI |
| vault | 8200 | none (internal `vault` network) | Secrets store, server mode |
| prometheus / grafana | 9090 / 3000 | none (`https://localhost:9090`, `https://localhost:3001` through nginx) | Metrics, dashboards provisioned from `infra/grafana/` |
| syncspace-neko-<id> | 8080, plus one media port | the media port (55000–55099, UDP and TCP), all interfaces | One Firefox per room; the page goes through nginx, the video does not |

**Start order** uses `depends_on` with healthchecks:
1. `vault-init` unseals Vault and writes the secrets; every service that reads secrets waits for it.
2. `postgres` reports healthy (`pg_isready`), then `backend-migrate` applies the migrations; with `redis` healthy, `backend` starts. `auth` starts once Postgres and Vault are ready.
3. `backend`, `auth` and `frontend` report healthy, then `nginx` starts.
4. `nginx` reports healthy, then `filebeat` starts.
5. `elasticsearch` reports healthy, then `logstash-init` and `kibana-init` run once and exit 0.
6. After that, `logstash` and `kibana` start, and `kibana-dashboards` imports the data views and dashboards once Kibana answers.

---

## 3. One user, from the first page to streaming

### Step 1: Alice opens `http://localhost:8080` ✅ built
1. Her browser connects to port 8080. Nginx sees `NGINX_ALWAYS_TLS_REDIRECT=on` and replies **301 → `https://localhost:8443/`**.
2. The browser opens a TLS connection on 8443. Nginx presents `server.crt`, they agree on encryption keys, and the tunnel is up.
3. ModSecurity checks the request against the CRS rules and finds nothing wrong.
4. `location /` → `proxy_pass http://frontend:3000` over the `frontend` network.
5. The frontend container's nginx returns `index.html`. For any unknown path (`/signin`, `/room/:id`) it also returns `index.html` (`try_files ... /index.html`), and **React Router** decides in the browser which page to show.
6. Nginx writes one JSON line to `/var/log/syncspace/access.json` (method, path, status, duration, request_id). That line appears in Kibana about two seconds later (see section 4).

**How React and the backend are connected:** React isn't "inside" the server. After step 5 it's JavaScript running in Alice's browser. Every time it needs data, it sends a new HTTPS request back to the same front door:

```
fetch("/api/rooms", {method: "POST", body: JSON, headers: {Authorization: "Bearer …"}})
     → nginx :8443 → WAF check → location /api/ → http://backend:3000/rooms → JSON reply

fetch("/api/auth/login", {method: "POST", body: JSON})
     → nginx :8443 → WAF check + rate limit → location /api/auth/ → http://auth:4000/auth/login
```

`VITE_API_URL` and `VITE_REALTIME_URL` are written into the JavaScript **when it's built** (Vite works that way), not read at runtime.

### Step 2: Sign up or log in ✅ built (Dev 4: auth service)
1. `POST /api/auth/register {username, email, password}`. The WAF checks the JSON body, and Nginx rate-limits login and register (20 per minute per client).
2. Nginx forwards `/api/auth/*` to the **auth service** (`auth:4000`, Fastify), not to the backend.
3. The auth service validates the input (JSON schema), hashes the password with **argon2id** and stores the account in its own `auth` schema in Postgres.
4. `POST /api/auth/login` returns a **15-minute access token** (a JWT signed with `JWT_SECRET`, which the auth service read from Vault at startup) and sets a **7-day refresh cookie** (`HttpOnly`, `Secure`, `SameSite=Strict`, only sent to `/api/auth`). The page keeps the token in memory, never in `localStorage`. Each refresh replaces the cookie, and an old one is refused.
5. Every backend request carries `Authorization: Bearer …`. The backend asks the auth service whether the token is valid (`POST /internal/verify`, reachable only inside Docker), then copies the user's profile into its own `users` table.

With Google login (optional, see `docs/deployment.md`), the browser goes to Google, comes back to `/api/auth/google/callback` with a code, and the auth service exchanges it using the client secret from Vault.

### Step 3: Alice creates a room ✅ built (Dev 3 and Dev 2)
1. `POST /api/rooms {name, isPrivate}` with her token.
2. The backend asks the **orchestrator** for a browser (`POST /sessions`, with the shared `ORCHESTRATOR_API_TOKEN` from Vault).
3. The orchestrator reaches Docker only through the **socket proxy**, which allows container calls and refuses everything else. It starts `syncspace-neko-<sessionId>` from the `ghcr.io/m1k1o/neko/firefox` image on the `syncspace-neko` network, with one media port (55000–55099) and random owner and viewer passwords.
4. The backend saves the room, Alice as `OWNER`, and the Neko session, then returns the room. It takes about 5 seconds.

### Step 4: She invites friends ✅ built
- Friends: `POST /api/friends/request`, then the friend accepts. Alice invites a friend to the room (`POST /api/room-invitations/<room>/recipients/<friend>`), and the friend sees the invitation and joins (`POST /api/room-invitations/<room>/join`). Private rooms accept only invited friends; public rooms are listed in "Browse rooms" and anyone can join.
- **Real-time part:** each browser opens `wss://localhost:8443/ws/rooms/<roomId>?token=…`. Nginx upgrades the connection and keeps it open (1 hour idle timeout). The backend checks the token and the membership, then pushes the participant list, "Bob joined", chat messages (saved in Postgres), typing and cursor events. Redis copies each event to the other backend instances, so this keeps working with more than one backend.

### Step 5: Streaming ✅ built (Dev 2, with DevOps on the network side)
1. The page asks `GET /api/rooms/<id>/neko-connection`. Only members get an answer: the room's path `/neko/<sessionId>/` and the owner or viewer password.
2. The browser uses Neko's own client library (`@m1k1o/neko`): it logs in through Nginx at `/neko/<sessionId>/api/login` and opens Neko's signalling WebSocket there (SDP offers and answers, ICE candidates).
3. **Media** (video and audio) then flows **straight from the Neko container to each browser** on the session's media port, over UDP with TCP as a fallback. Nginx and the WAF are not in this path. That's why `NEKO_WEBRTC_NAT1TO1` must be an address browsers can reach (`127.0.0.1` locally, the public IP on a server), and why users behind strict NAT need a TURN server.
4. **Control:** the owner controls Firefox; Neko's client sends the mouse and keyboard to it. Viewers watch and chat. Handing control to a viewer is not built yet (Dev 2 + Dev 1).
5. When the owner closes the room, the backend tells the orchestrator, which stops and removes the container.

---

## 4. ELK + Filebeat: how logs get to Kibana ✅ built

```
nginx ─writes→ access.json ─(shared volume, read-only)→ filebeat ─TCP 5044 (Beats)→ logstash ─HTTP 9200→ elasticsearch ←search─ kibana ←you
```

1. **Nginx** writes one JSON line per HTTPS request, using `log_format syncspace_json`, to the `nginx_access_logs` volume. It also writes the same line to stdout.
2. **Filebeat** has that volume mounted read-only and checks `access.json` every 2 s (`check_interval: 2s`). It sends new lines to `logstash:5044`. It saves **how far it has read** in the `filebeat_data` volume, so a restart doesn't send lines twice or skip any. This saved position is what keeps the pieces in sync.
3. **Logstash** (`infra/elk/logstash/pipeline/nginx.conf`):
   - parses the JSON into fields under `nginx.*` and drops any line that isn't valid JSON;
   - sets `@timestamp` from the time Nginx handled the request (not the time it arrived in Logstash);
   - adds `service.name=nginx`;
   - writes to the daily index `syncspace-nginx-access-YYYY.MM.dd` as the user `syncspace_log_writer`. That user can only create documents in indices matching that pattern.
4. **The setup containers run once and exit:**
   - `logstash-init` creates the index template (field types) and the writer user;
   - `kibana-init` sets the `kibana_system` password.

   Both use the `elastic` superuser so the long-running services don't need it.
5. **Kibana** reads from Elasticsearch. Log in as `elastic` and search with KQL, for example `nginx.status: 403` to list everything the WAF blocked.

The ModSecurity audit log goes through the same pipeline into `syncspace-waf-audit-*`. The services' own logs (auth, backend, orchestrator, frontend, postgres, vault) take a second path: Docker's `gelf` logging driver sends every line to a separate Logstash pipeline (`app.conf`), which parses each format into one `log.level` and writes `syncspace-app-*`.

`kibana-dashboards` imports three dashboards on every `make up`: **Gateway traffic**, **Security (WAF and rate limiting)** and **Application logs**. Every index is deleted after 30 days, and a nightly snapshot keeps an archive for 90 days that can be restored (see `docs/kibana.md`).

---

## 5. DevOps status

Details: [networking](docs/networking.md) · [security](docs/security.md) · [deployment](docs/deployment.md) · [troubleshooting](docs/troubleshooting.md) · [Kibana](docs/kibana.md)

**Done**
- One-command deploy (`make`), with healthchecks and a safe start order. Database migrations run automatically (`backend-migrate`).
- HTTPS gateway with an HTTP → HTTPS redirect, and a ModSecurity + OWASP CRS WAF that blocks requests.
- Gateway routes: `/api/` → backend REST, `/ws/` → backend WebSocket gateway, everything else → React.
- Network isolation: internal `database` and `docker-api` networks, all host ports on `127.0.0.1`.
- Docker socket hardening: the orchestrator reaches Docker only through `docker-socket-proxy` (container endpoints only).
- Vault in server mode: secrets generated or copied into Vault by `vault-init`, unsealed by `vault-init` on every `make up`, one read-only token per service, loaded at startup by `services/vault/load-secrets.mjs`; no secrets in the containers' environment (see `docs/security.md`).
- ELK: Nginx access log and WAF audit log → Filebeat → Logstash; every service's stdout/stderr → Docker GELF → Logstash; Elasticsearch → three provisioned Kibana dashboards. Least-privilege accounts, no secrets in the logs, 30-day retention, nightly snapshots kept 90 days.
- Database backups: `make db-backup` (newest 14 kept) and `make db-restore-check`, which proves a dump restores without touching the live data.
- Browser security headers on the gateway: `nosniff`, a strict `Referrer-Policy`, `X-Frame-Options: SAMEORIGIN`.
- Gateway routes for every service: `/api/auth/` and `/api/rbac/` → auth, `/neko/<id>/` → that room's Neko container.
- Google login settings through Vault (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`): it works as soon as the team registers a Google OAuth client.
- Monitoring: Prometheus (node-exporter, cAdvisor, and the Postgres exporter with its own read-only `pg_monitor` role), alert rules, four provisioned Grafana dashboards (the custom **SyncSpace overview**, plus Node Exporter Full, cAdvisor and PostgreSQL). Prometheus asks for a login through Nginx.
- Runs on rootless Docker and slow machines: Vault without memory locking (`disable_mlock`), a Postgres healthcheck over TCP, setup jobs that retry while Elasticsearch is slow, generous healthcheck grace periods, measured RAM needs in `docs/deployment.md`.
- The gateway survives restarts: nginx looks up auth, the backend and the frontend again every 2 s, so a container that comes back with a new IP is reached again instead of answering 502 until nginx restarts.
- CI: Compose validation, build and unit tests for the frontend, backend and orchestrator, an install and parse check for the auth service, Docker image builds, Trivy scan. CD over SSH, skipped until the server secrets exist.

**Still open**
- Neko on a server: firewall for 443 and the media range 55000–55099, a TURN server (with Dev 2), and CPU and memory limits for the Neko containers (Dev 2).
- Production TLS certificate (Let's Encrypt) and Vault auto-unseal or Shamir key holders.
- cAdvisor mounts `/var/run`, which includes the Docker socket on a normal Docker install (see `docs/security.md`).
