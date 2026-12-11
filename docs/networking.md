# Networking

How the SyncSpace containers reach each other, which ports exist, and why each network is shaped the way it is. Everything here is defined in [`docker-compose.yml`](../docker-compose.yml) and [`infra/nginx/conf.d/default.conf.template`](../infra/nginx/conf.d/default.conf.template).

## The picture

```
                       HOST (everything bound to 127.0.0.1)
  Browser ──http  :8080──┐
  Browser ──https :8443──┤
                         ▼
               ┌──────────────────────┐   frontend network
               │ nginx + ModSecurity  │──────────────────────► frontend:3000  (built React app)
               │ TLS ends here        │
               └─────────┬────────────┘   backend network
                         ├── /api/auth/* ──► auth:4000  (accounts and tokens)
                         ├── /api/*  ──► backend:3000  (NestJS REST)
                         ├── /ws/*   ──► backend:3000  (NestJS WebSocket gateway)
                         │
                         │ neko network
                         └── /neko/<id>/* ──► syncspace-neko-<id>:8080  (shared browser)
                                            │
                                            │ database network (internal)
                                            ▼
                    backend-migrate ──► postgres:5432

  orchestrator:3100 ──tcp:2375──► docker-socket-proxy ──► Docker socket ──► syncspace-neko-* containers
          (backend network)        (docker-api network, internal)            (UDP media straight to browsers)

  nginx ─► access.json + modsec_audit.json ─► filebeat ─:5044─► logstash ─:9200─► elasticsearch ◄─ kibana:5601
  services' stdout/stderr ─► Docker gelf driver ─udp 127.0.0.1:12201─► logstash
```

## Networks

| Network | Members | `internal` | Why |
|---|---|---|---|
| `frontend` | nginx, frontend | no | Nginx fetches the static React build from the frontend container. |
| `backend` | nginx, auth, backend, orchestrator, the ELK containers, monitoring | no | Application and observability traffic. |
| `database` | postgres, auth, backend, backend-migrate, postgres-monitor-init, postgres-exporter | **yes** | Only these containers can reach Postgres, and Postgres has no route out. |
| `docker-api` | orchestrator, docker-socket-proxy | **yes** | The only path to the Docker daemon, reachable by the orchestrator alone. |
| `vault` | vault, vault-init, vault-unseal, auth, backend, backend-migrate, orchestrator | **yes** | Only the services that read secrets can reach Vault. |
| `redis` | redis, backend | **yes** | Room events relayed between backend instances (pub/sub). No data kept, no host port. |
| `syncspace-neko` | nginx, the Neko containers | no | Nginx reaches each Neko by name. Fixed name (not prefixed by Compose) because the orchestrator attaches new containers to it. Not internal: Firefox inside Neko needs the internet. |

Two rules decide who can talk to whom:

1. **Containers can only reach each other if they share a network.** Docker's DNS resolves service names (`backend`, `postgres`) only for containers on the same network, so Nginx cannot even resolve `postgres`.
2. **`internal: true` removes the network's route out**, to the internet and to the host. On the `database` network that means Postgres cannot send data anywhere even if it is compromised, and Docker will not publish a host port for it. To open a SQL shell, use `make psql` (it runs `psql` inside the container).

## Ports

| Service | Port inside | Host binding | Notes |
|---|---|---|---|
| nginx | 8080 | `127.0.0.1:8080` | Only answers `301` → `https://localhost:8443`. |
| nginx | 8443 | `127.0.0.1:8443` | TLS, ModSecurity, routing. The one public entry point. |
| frontend | 3000 | none | Through nginx only. |
| backend | 3000 | none | Through nginx only (`/api/`, `/ws/`). |
| auth | 4000 | none | Through nginx only (`/api/auth/`). `/internal/verify` and `/docs` stay on the `backend` network. |
| orchestrator | 3100 | none | Session API, protected by `ORCHESTRATOR_API_TOKEN`. |
| docker-socket-proxy | 2375 | none | Reachable only on `docker-api`. |
| postgres | 5432 | none | Internal network only. |
| redis | 6379 | none | Internal `redis` network only. |
| elasticsearch | 9200 | none | |
| logstash | 5044 (Beats), 12201/udp (GELF), 9600 (API) | `127.0.0.1:12201/udp` | The Docker daemon, not a container, sends the services' logs, so GELF needs a (loopback) host port. |
| kibana | 5601 | none | Through nginx only: `https://localhost:5601` (nginx's admin HTTPS port, bound to `127.0.0.1`). |
| vault | 8200 | none | Reachable only on the internal `vault` network. |
| prometheus | 9090 | none | Through nginx only: `https://localhost:9090`. |
| grafana | 3000 | none | Through nginx only: `https://localhost:3001`. |
| postgres-exporter, node-exporter, cadvisor | 9187, 9100, 8080 | none | Scraped by Prometheus on the `backend` network. |
| syncspace-neko-* | 8080/tcp, plus one media port per session (55000–55099) | that media port, UDP and TCP, on **all** interfaces | The page and its WebSocket go through Nginx (`/neko/<id>/`); WebRTC media does not. TCP is the fallback when UDP is blocked. |

Every host binding is on `127.0.0.1`, so nothing is reachable from other machines on your network, except each room's Neko media port: viewers on other machines must reach it. On a server, open only 443 (Nginx) and the Neko range 55000–55099 (UDP, and TCP for the fallback) in the firewall.

## Gateway routes

| Path | Goes to | Notes |
|---|---|---|
| `/api/auth/…` | `http://auth:4000/auth/…` | Login and register are limited to 20 attempts per minute per client (burst of 10), then `429`. |
| `/api/rbac/…` | `http://auth:4000/rbac/…` | Global role administration; the auth service checks the token and the `ADMIN` role. |
| `/api/…` | `http://backend:3000/…` | The `/api` prefix is stripped: `/api/rooms` → `/rooms`. Bodies limited to 10 MB. |
| `/ws/…` | `http://backend:3000/…` | WebSocket upgrade: `wss://host/ws/rooms/<id>` → `/rooms/<id>`. Idle timeout 1 h. GET only, so it can't be used to call REST routes. |
| `/neko/<id>/…` | `http://syncspace-neko-<id>:8080/neko/<id>/…` | Path kept as is: each Neko runs with `NEKO_SERVER_PATH_PREFIX=/neko/<id>`. `<id>` is 1 to 10 digits (the orchestrator picks a random 32-bit ID). The name is resolved per request (Docker DNS), since containers come and go; no container gives `502`. WebSocket upgrade, idle timeout 1 h. |
| `/healthz` | Nginx itself | Used by the Nginx healthcheck. |
| everything else | `http://frontend:3000` | React Router decides what to show (`/signin`, `/room/:id` …). |

**Restarts don't break the routes.** Nginx reaches auth, the backend and the frontend through `upstream` blocks with `server … resolve`, so it asks Docker's DNS for their addresses again every 2 seconds. A container that restarts (a crash, `docker compose restart auth`) can come back with a new IP; a name looked up only once when Nginx started would keep pointing at the old address and answer `502` until Nginx itself restarted. Requests during the restart fail after at most 5 s (`proxy_connect_timeout`) instead of hanging for a minute.

The frontend is built with `VITE_API_URL=/api` and `VITE_REALTIME_URL=/ws`. They are relative, so the browser always calls the same host and port that served the page, and CORS never applies.

## Start order

`depends_on` with conditions makes `make up` start things in a safe order:

1. `vault` started → `vault-init` unseals it, writes the secrets and the per-service tokens, and exits 0 → `vault-unseal` starts watching. Every service that reads secrets waits for `vault-init`.
2. `postgres` healthy → `backend-migrate` runs `prisma migrate deploy` and exits 0; `redis` healthy too → `backend` starts. `auth` only needs `postgres` and `vault-init`.
3. `postgres` healthy → `postgres-monitor-init` creates the exporter's read-only role and exits 0 → `postgres-exporter` starts.
4. `backend`, `auth` and `frontend` healthy → `nginx` starts.
5. `nginx` healthy → `filebeat` starts.
6. `elasticsearch` healthy → `logstash-init` and `kibana-init` run once and exit 0 → `logstash` and `kibana` start → `kibana-dashboards` waits for Kibana, imports the dashboards and exits 0.
7. `docker-socket-proxy` started and `vault-init` done → `orchestrator` starts.

## WebRTC and Neko

Video and audio for a room go **directly** from its Neko container to each browser over UDP. Nginx and the WAF never see that traffic, so:

- the orchestrator publishes one UDP port per session on the host (`NEKO_WEBRTC_UDPMUX`);
- `NEKO_WEBRTC_NAT1TO1` must be the address browsers can reach (`127.0.0.1` locally, the public IP on a server);
- on a server, that UDP range must be open in the firewall, and a TURN server (coturn) is needed for users behind strict NAT.
