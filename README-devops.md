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

**The short version:** the outer layer (HTTPS, the WAF, the frontend container, Postgres, the network split, the ELK pipeline and CI) is built and works. The middle is still being built: the backend now has `users` and `rooms` routes, but there is no WebSocket service, no Neko orchestrator, and Vault isn't wired in. The DevOps job is to open the routes and network paths the other four developers will plug into.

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
                     HOST MACHINE (only 127.0.0.1 is exposed)
  Browser ──http :8080──┐
  Browser ──https:8443──┤
                        ▼
              ┌───────────────────────┐  network: frontend
              │ nginx + ModSecurity   │──────────────────────► frontend:3000 (static React, its own nginx)
              │ (TLS ends here)       │
              └──────────┬────────────┘  network: backend
                         ├──► backend:3000 (NestJS)  ──network: database (internal)──► postgres:5432
                         │
   writes access.json ──►[volume nginx_access_logs]──► filebeat ──:5044──► logstash ──:9200──► elasticsearch
   services' stdout/stderr ──► Docker gelf driver ──udp 127.0.0.1:12201──┘                         ▲
                                                               Browser ──127.0.0.1:5601──► kibana ┘
        vault:8200 · prometheus:9090 · grafana:3001 · exporters
```

**Three Docker networks** (`docker-compose.yml`):
- `frontend`: nginx and frontend only.
- `backend`: nginx, backend, the ELK containers and monitoring.
- `vault` (internal): Vault and the services that read secrets from it.
- `database`: `internal: true`, so it has no route in from the host and no route out to the internet. Only `postgres`, `backend`, `backend-migrate` and `postgres-exporter` are on it. Nginx can't reach the database, because it shares no network with it.
- `docker-api`: `internal: true`, only the orchestrator and the Docker socket proxy.

Inside a network, containers find each other by service name: `http://backend:3000` and `postgres:5432` are resolved by Docker's DNS.

| Service | Inside port | Host binding | Purpose |
|---|---|---|---|
| nginx | 8080 / 8443 | `127.0.0.1:8080`, `127.0.0.1:8443` | 8080 only sends a 301 redirect to HTTPS. 8443 decrypts TLS, runs the WAF, then routes. |
| frontend | 3000 | none (through nginx only) | Built React files served by a small nginx. |
| backend | 3000 |  none (through nginx only) | NestJS API |
| postgres | 5432 | none (or `127.0.0.1:5432` when the network isn't internal) | Database |
| elasticsearch | 9200 | none | Stores and searches logs |
| logstash | 5044, 12201/udp | `127.0.0.1:12201/udp` | Receives events from Filebeat, and the services' logs from the Docker daemon (GELF) |
| kibana | 5601 | `127.0.0.1:5601` | Log UI |
| vault | 8200 | none (internal `vault` network) | Secrets store, server mode |
| prometheus / grafana | 9090 / 3000 | `127.0.0.1:9090`, `127.0.0.1:3001` | Metrics, dashboards provisioned from `infra/grafana/` |

**Start order** uses `depends_on` with healthchecks:
1. `postgres` reports healthy (`pg_isready`), then `backend` starts.
2. `frontend` reports healthy, then `nginx` starts.
3. `nginx` reports healthy, then `filebeat` starts.
4. `elasticsearch` reports healthy, then `logstash-init` and `kibana-init` run once and exit 0.
5. After that, `logstash` and `kibana` start, and `kibana-dashboards` imports the data views and dashboards once Kibana answers.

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
fetch("https://localhost:8443/api/auth/signup", {method:"POST", body: JSON})
     → nginx :8443 → WAF check → location /api/ → http://backend:3000/... → JSON reply
```

`VITE_API_URL` and `VITE_REALTIME_URL` are written into the JavaScript **when it's built** (Vite works that way), not read at runtime.

### Step 2: Sign up or log in ⏳ planned (Dev 4)
1. `POST /api/auth/signup`. The WAF checks the JSON body.
2. Nginx forwards it to `backend:3000`.
3. NestJS validates the input, hashes the password with bcrypt or argon2, and saves it with Prisma into `users` (`services/backend/prisma/schema.prisma`).
4. The backend reads `JWT_SECRET` from Vault, signs an **access token** (short-lived), and saves the hash of a **refresh token** in `refresh_tokens`. The browser keeps the tokens and sends `Authorization: Bearer …` on later requests. Nginx passes that header through (`proxy_pass_header Authorization`).

With OAuth (42 or GitHub), the browser is sent to 42, comes back to `/api/auth/42/callback` with a code, and the backend exchanges that code for a token using the client secret from Vault.

### Step 3: Alice creates a room ⏳ in progress (Dev 3 and Dev 2)
1. `POST /api/rooms {name, isPrivate}` with her JWT. The backend checks the token and inserts a `Room` row and a `RoomMember(role=OWNER)` row.
2. The backend calls the **orchestrator**. It's commented out in compose and needs `/var/run/docker.sock`.
3. The orchestrator uses dockerode (the Docker Engine API) to start a new container, e.g. `neko-room-<id>`, from the `m1k1o/neko` image. That container runs a virtual screen (X11) with Firefox or Chromium and encodes the screen and sound as WebRTC.
4. The backend returns `{roomId, inviteLink}`.

### Step 4: She invites friends ⏳ planned
- She picks friends from the `Friendship(ACCEPTED)` list, or shares the invite link. Each friend calls `POST /api/rooms/:id/join` and gets a `RoomMember(role=MEMBER)` row.
- **Real-time part:** each browser opens `wss://localhost:8443/ws/`. Nginx upgrades the connection: the `map $http_upgrade $connection_upgrade` block and the `Upgrade`/`Connection` headers are already in the config, and `proxy_read_timeout 36000s` keeps it open. The backend's WebSocket gateway pushes "Bob joined", chat messages, the participant list and "Alice gave control to Bob". If there are several backend instances, Redis pub/sub copies each message to all of them.

### Step 5: Streaming ⏳ planned (Dev 2, with DevOps on the network side)
1. **Signalling** goes over a WebSocket through Nginx. Each browser and the Neko container swap SDP offers and answers plus ICE candidates, meaning "here's how you can reach me".
2. **Media** (video and audio) then flows over **UDP straight from the Neko container to each browser.** Nginx and the WAF are not in this path. That's why the Neko container needs a published UDP port range plus `NEKO_WEBRTC_NAT1TO1=<public IP>`, and possibly a TURN server (coturn) for users behind strict NAT.
3. **Control:** a transparent `<canvas>` over the `<video>` captures mouse and keyboard events, scales the coordinates to the remote screen, and sends them over the WebSocket or a DataChannel. The backend checks the RBAC role (Host or Controller is allowed, Spectator is not), and Neko replays the input inside the remote browser.
4. When the room closes, the orchestrator stops and removes the container, and the room row is updated.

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
- Vault in server mode: secrets generated or copied into Vault by `vault-init`, unsealed again by `vault-unseal` after any restart, one read-only token per service, loaded at startup by `infra/vault/load-secrets.mjs`; no secrets in the containers' environment (see `docs/security.md`).
- ELK: Nginx access log and WAF audit log → Filebeat → Logstash; every service's stdout/stderr → Docker GELF → Logstash; Elasticsearch → three provisioned Kibana dashboards. Least-privilege accounts, no secrets in the logs, 30-day retention, nightly snapshots kept 90 days.
- CI: Compose validation, build and unit tests for the frontend, backend and orchestrator, Docker image builds, Trivy scan. CD over SSH, skipped until the server secrets exist.

**Still open**
- Auth service (`auth` branch): add it to compose and route `/api/auth/` once it is merged. Agree with Dev 3 and Dev 4 which service owns the `users` tables.
- Neko on a server: firewall for the UDP range, TURN server, container resource limits (with Dev 2).
- `postgres-exporter` read-only role; finish or drop Prometheus/Grafana (not part of the 19-point plan).
