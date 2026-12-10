*This project has been created as part of the 42 curriculum by mohabid, ybenzidi, `<login-anass>`, `<login-hamza>`, `<login-ayman>`.*

<!-- TODO (team): replace the three placeholders above with the real 42 logins. -->

# SyncSpace

## Description

**SyncSpace** is a watch-together and browse-together platform. Friends open a **room**, and the room gets its own **shared web browser** that runs in an isolated container on the server. Everyone in the room watches the same browser live, chats beside it, sees each other's cursors and presence, and the room owner hands over control of the mouse and keyboard to whoever should drive.

Goal: make "let's watch / browse this together" as easy as sending a link, without screen-sharing tools, installs or accounts on third-party sites.

**Key features**

- Sign up and sign in with email and password, or with Google (OAuth 2.0).
- Profiles with display name and avatar, friends with online status, friend requests and blocking.
- Rooms: public or private, member limit, invitations to friends, per-room roles (owner, moderator, member).
- A **shared Firefox per room** (Neko), started on demand, streamed to every member over WebRTC, with control hand-off.
- Real-time room chat, typing indicators, live cursors and presence (WebSockets, scaled with Redis pub/sub).
- Direct messages between friends with unread counters and read state.
- Admin area: manage users (role, delete) and rooms.
- Installable Progressive Web App with an offline page.
- Behind the app: HTTPS everywhere, ModSecurity WAF, HashiCorp Vault for secrets, ELK for logs, Prometheus + Grafana for metrics, everything started with one command.

## Instructions

### Prerequisites

| Tool | Version | Why |
|---|---|---|
| Linux host | any recent distribution | Tested on Ubuntu; the Neko media ports need a real network interface |
| Docker Engine | 24+ (rootful or rootless) | Runs every service |
| Docker Compose | v2 (`docker compose`) | Orchestration |
| GNU Make, Bash, curl, OpenSSL | any | `make` targets, local certificate, smoke tests |
| Google Chrome | latest stable | The supported browser |
| Free disk | ~8 GB | Images (the Neko Firefox image alone is ~2 GB) |

Free local ports: `8080`, `8443` (app), `3001`, `5601`, `9090` (admin consoles), UDP/TCP `55000–55099` (browser video).

### Configuration (`.env`)

- `make` creates `.env` from `.env.example` on the first run. `.env` is ignored by Git.
- Application secrets (JWT key, service tokens, database URL) are **not** in `.env`: Vault generates or stores them on the first start.
- Optional settings in `.env`:
  - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: enable "Sign in with Google". Leave `GOOGLE_REDIRECT_URI` unset; the default `https://localhost:8443/api/auth/google/callback` is correct. The Google account used to sign in must be allowed in the Google Cloud console (test user) while the OAuth app is in testing mode.
  - `NEKO_WEBRTC_NAT1TO1`: leave empty. `make` then uses this machine's LAN address for the browser video. Set it only to force an address (a server's public IP, for example).
  - `ADMIN_BOOTSTRAP_EMAIL`: whoever registers with this email becomes a global admin.

### Run

```bash
make            # build and start everything (first run: several minutes)
make test       # smoke tests: app, API, WebSocket, Vault, ELK, monitoring
make admin      # optional: create a local admin account (see scripts/create-local-admin.mjs)
make logs       # follow the logs
make down       # stop (data is kept)
make re         # stop, delete all data, start fresh
```

Then open:

| URL | What |
|---|---|
| https://localhost:8443 | SyncSpace (the certificate is self-signed: accept it once) |
| https://localhost:3001 | Grafana (`GRAFANA_USER` / `GRAFANA_PASSWORD` from `.env`) |
| https://localhost:5601 | Kibana (`elastic` / `ELASTIC_PASSWORD` from `.env`) |
| https://localhost:9090 | Prometheus |

Plain `http://localhost:8080` redirects to HTTPS. More: [`README-devops.md`](README-devops.md), [`docs/troubleshooting.md`](docs/troubleshooting.md).

## Team Information

<!-- TODO (team): confirm who holds PO, PM and Tech Lead. Each line below lists the domain each person owns, taken from the work distribution and the Git history. -->

| Member | Login | Role(s) | Responsibilities |
|---|---|---|---|
| Yasser Benzidiya | ybenzidi | Developer (Frontend) · TODO (team): PO / PM / Tech Lead? | React/TypeScript app: pages, routing, chat UI, profiles, friends, admin area, design system, PWA, client-side live state |
| Hamza Hammouch | `<login-hamza>` | Developer (Streaming) · TODO (team) | Orchestrator service: Neko container lifecycle through the Docker Engine API, sessions, ports, browser control |
| Anass El Boussaili | `<login-anass>` | Developer (Backend) · TODO (team) | NestJS backend: database schema, Prisma, REST API, WebSocket gateway (chat, cursors, presence), Redis pub/sub |
| Ayman Abourizq | `<login-ayman>` | Developer (Identity) · TODO (team) | Auth service: passwords, JWT, refresh rotation, RBAC, Google OAuth; HashiCorp Vault |
| Mohammed Abid | mohabid | Developer (DevOps & security) · TODO (team) | Docker Compose, Nginx + TLS + ModSecurity, ELK, Prometheus/Grafana, Docker socket hardening, docs |

## Project Management

- **Work split by domain**: five owners (frontend, streaming, backend, identity, DevOps), so merges rarely touch the same files.
- **Git workflow**: one branch per feature (`feature/*`, `fix/*`), merged into `develop` through GitHub pull requests; `main` holds the reviewed state.
- **Communication**: Discord for daily coordination and hand-offs.
- TODO (team): meeting rhythm (weekly sync?), task tracking tool (GitHub Issues / Projects, Trello…), how reviews were assigned.

## Technical Stack

| Layer | Technology | Why |
|---|---|---|
| Frontend | React 19, TypeScript, React Router, Vite, Tailwind CSS 4 | Component model and ecosystem; Tailwind for a consistent, responsive design system |
| Shared browser client | `@m1k1o/neko` client library | Proven WebRTC client for Neko; we focused our effort on orchestration, roles and integration |
| Backend API | NestJS 12 (TypeScript), `ws` WebSockets | Modules, guards and DTO validation; one gateway for room events |
| Auth service | Fastify 5, `@fastify/jwt`, Argon2id, Swagger | Small, fast service with a single responsibility |
| Orchestrator | NestJS + dockerode | Starts and stops one Neko Firefox container per room |
| Database | PostgreSQL 17 | Relational data (users, rooms, members, friendships, messages) with strong constraints and transactions |
| ORM | Prisma 6 (backend); SQL migrations (auth schema) | Typed queries and versioned migrations |
| Cache / bus | Redis 8 | Pub/sub so room events reach every backend instance |
| Gateway | Nginx + OWASP ModSecurity CRS | TLS termination, WAF, rate limiting, single entry point |
| Secrets | HashiCorp Vault 1.21 (server mode) | Secrets encrypted at rest, one read-only token per service |
| Logs | Elasticsearch, Logstash, Kibana, Filebeat 8.11 | Central logs, retention and archive policies, dashboards |
| Metrics | Prometheus, Grafana, node-exporter, cAdvisor, postgres-exporter | Metrics, alert rules, dashboards |

**Major choices**

- **Microservices** (auth, backend, orchestrator) so identity, room logic and container control can fail and scale separately, and the Docker API is reachable from one small service only.
- **Neko in containers** instead of screen sharing: every room gets a clean, isolated browser that no member's machine has to run.
- **Vault instead of `.env` secrets**: the services read their secrets at start-up with their own token; nothing secret sits in container environments.

## Database Schema

PostgreSQL holds two schemas.

**`auth` schema** (auth service, SQL migrations)

| Table | Key fields | Relations |
|---|---|---|
| `users` | `id` UUID PK, `username` unique, `email` unique, `password_hash` (Argon2id, null for Google-only accounts), `display_name`, `global_role` (`USER` / `ADMIN`) | |
| `refresh_tokens` | `id`, `user_id`, `token_hash` (SHA-256, unique), `expires_at`, `revoked_at` | → `users` (cascade) |
| `oauth_accounts` | `id`, `user_id`, `provider`, `provider_user_id`, `email` | → `users` (cascade), unique per provider account |

**`public` schema** (backend, Prisma)

```mermaid
erDiagram
    users ||--o{ room_members : "is member"
    rooms ||--o{ room_members : has
    rooms ||--o| room_neko_sessions : "browser session"
    rooms ||--o{ messages : contains
    users ||--o{ messages : sends
    users ||--o{ friendships : "requests / receives"
    rooms ||--o{ room_invitations : has
    users ||--o{ room_invitations : "sends / receives"
    users ||--o{ direct_messages : "sends / receives"
```

| Table | Key fields |
|---|---|
| `users` | `id` UUID (same id as `auth.users`, synced on each verified request), `username`, `email`, `display_name`, `avatar` |
| `rooms` | `id`, `name`, `description`, `is_private`, `max_members` |
| `room_members` | `room_id` + `user_id` unique, `role` (`OWNER` / `MODERATOR` / `MEMBER`), `joined_at` |
| `room_neko_sessions` | `room_id` PK, `session_id` unique, `http_port`, `udp_port`, owner/viewer passwords |
| `messages` | `id`, `room_id`, `sender_id`, `content`, `created_at` (indexed by room and time) |
| `friendships` | `requester_id` + `addressee_id` unique, `status` (`PENDING` / `ACCEPTED` / `BLOCKED`) |
| `room_invitations` | PK (`room_id`, `recipient_id`), `sender_id`, `seen_at` |
| `direct_messages` | `id`, `sender_id`, `recipient_id`, `content`, `created_at`, `read_at` |

## Features List

| Feature | Description | Member(s) |
|---|---|---|
| Accounts | Register, sign in, sign out, session refresh with rotation; validated in the browser and on the server | Ayman (auth), Yasser (UI) |
| Google sign-in | OAuth 2.0 authorization-code flow with a state cookie | Ayman, Yasser |
| Profiles | Edit display name and avatar (JPEG/PNG/WebP, resized in the browser), initials as default avatar, view other users' profiles | Yasser, Anass |
| Friends | Search users, send/accept/remove requests, block, online status | Anass, Yasser |
| Rooms | Create, join, leave, private rooms, member limit, invitations, owner/moderator/member roles | Anass, Yasser |
| Shared browser | One Neko Firefox per room, started on demand, WebRTC stream, control hand-off by role | Hamza (orchestrator), Yasser (client), Anass (API) |
| Room chat & presence | Messages, typing indicator, live cursors, who is online in the room | Anass, Yasser |
| Direct messages | Private conversations, unread count, read state | Anass, Yasser |
| Admin area | List users, change global role, delete users; list and delete rooms | Ayman, Anass, Yasser |
| PWA | Installable app, service worker, offline banner | Yasser |
| Legal pages | Privacy Policy and Terms of Service, linked in the footer | Yasser |
| Gateway & security | HTTPS only, ModSecurity WAF, login rate limit, Docker socket proxy | Mohammed |
| Secrets | Vault in server mode, auto-unseal, per-service tokens | Ayman, Mohammed |
| Observability | ELK logs with retention and snapshots, Prometheus metrics, alert rules, Grafana dashboards | Mohammed |

## Modules

Target: 14 points + 5 bonus. Claimed: **24 points**.

| # | Module | Type | Pts | How it is implemented | Member(s) |
|---|---|---|---|---|---|
| 1 | Web: frontend + backend frameworks | Major | 2 | React on the frontend; NestJS (backend, orchestrator) and Fastify (auth) on the backend | Yasser, Anass, Ayman, Hamza |
| 2 | Web: real-time features (WebSockets) | Major | 2 | NestJS `ws` gateway at `/ws/rooms/<id>`: chat, typing, cursors, presence; reconnects on drop; Redis pub/sub broadcasts across instances | Anass, Yasser |
| 3 | Web: users interact with other users | Major | 2 | Room chat and direct messages, profile view, friends (add, remove, list) | Anass, Yasser |
| 4 | Web: ORM | Minor | 1 | Prisma schema and migrations for the backend database | Anass |
| 5 | Web: PWA | Minor | 1 | Web manifest, service worker caching the app shell, offline banner, installable | Yasser |
| 6 | Web: custom design system | Minor | 1 | 13 reusable components (Button, IconButton, TextField, Card, Badge, Avatar, StatusDot, Tabs, Menu, PopUp, Toast, Skeleton, Logo) with a palette, typography and icons, shown at `/design-system` | Yasser |
| 7 | User management: standard user management | Major | 2 | Profile edit, avatar upload with default avatar, friends with online status, profile pages | Yasser, Anass, Ayman |
| 8 | User management: remote authentication (OAuth 2.0) | Minor | 1 | Google OAuth 2.0 in the auth service, accounts linked in `auth.oauth_accounts` | Ayman |
| 9 | User management: advanced permissions | Major | 2 | Global roles (`ADMIN`, `USER`) with an admin area (view, edit role, delete users; delete rooms) and room roles (`OWNER`, `MODERATOR`, `MEMBER`) that change what each user sees and may do | Ayman, Anass, Yasser |
| 10 | Cybersecurity: WAF/ModSecurity + Vault | Major | 2 | OWASP CRS in blocking mode in front of the app (PATCH/DELETE allowed, JSON audit log to ELK); Vault in server mode, encrypted storage, auto-unseal, one read-only token per service, audit log | Mohammed, Ayman |
| 11 | DevOps: ELK log management | Major | 2 | Filebeat + Logstash → Elasticsearch, index retention and nightly snapshots (90-day archive), Kibana dashboards, password-protected access | Mohammed |
| 12 | DevOps: Prometheus + Grafana monitoring | Major | 2 | Exporters (node, cAdvisor, PostgreSQL), alert rules in `infra/prometheus/alerts.yml`, provisioned Grafana dashboards, Grafana login, HTTPS-only access | Mohammed |
| 13 | DevOps: backend as microservices | Major | 2 | `auth` (identity), `backend` (rooms, social, real time), `orchestrator` (containers), each with one responsibility, talking over REST (`/internal/verify`, session API) | Anass, Ayman, Hamza |
| 14 | Module of choice: shared virtual browser | Major | 2 | See the justification below | Hamza, Yasser, Anass, Mohammed |
| | **Total** | | **24** | | |

### Module of choice: shared virtual browser per room (Major, 2 pts)

- **Why we chose it**: watching or browsing together is the whole point of SyncSpace. A shared browser running on the server lets everyone see exactly the same page with no installs, and it works for any website.
- **Technical challenges**:
  - Creating, tracking and removing one isolated Firefox container per room through the **Docker Engine API**, reached only through a socket proxy that allows container endpoints and nothing else.
  - Giving every session its own media port and an Nginx path (`/neko/<id>/`) resolved per request, so containers can come and go without reloading the gateway.
  - Streaming over **WebRTC** (UDP with TCP fallback) and finding the address browsers can reach (automatic LAN address detection).
  - Mapping SyncSpace room roles to browser control: only the owner (or whoever they hand control to) drives the mouse and keyboard; direct control-change calls to Neko are blocked at the gateway.
  - Removing the container inside the same database transaction that deletes a room, so no browser outlives its room.
- **Value**: it is the core feature; chat, presence and roles are built around it.
- **Why Major**: it combines container orchestration, real-time media, networking and security isolation across three services (orchestrator, backend, gateway) plus the client, well beyond the effort of a minor module.

## Individual Contributions

<!-- TODO (team): each member expands their own entry, especially "Challenges". -->

- **Yasser Benzidiya (ybenzidi)**: the whole React app (pages, routing, auth screens, friends, messages, rooms, admin area), the design system, the PWA, the legal pages, client-side real-time state, the Neko client integration, and the notification badge for friend requests. Challenges: TODO (team).
- **Hamza Hammouch**: the orchestrator service (Neko sessions on the Docker API, per-session ports, browser control, health), and its backend integration. Challenges: TODO (team).
- **Anass El Boussaili**: the backend (Prisma schema and migrations, users, rooms with roles and limits, friendships, invitations, direct messages, WebSocket gateway, presence, Redis event bus). Challenges: TODO (team).
- **Ayman Abourizq**: the auth service (Argon2id hashing, JWT access tokens, refresh-token rotation, RBAC routes, Google OAuth) and the Vault service (`services/vault`). Challenges: TODO (team).
- **Mohammed Abid (mohabid)**: Docker Compose and the single-command start, Nginx with TLS, ModSecurity and rate limiting, Vault server mode and auto-unseal, ELK, Prometheus and Grafana, Docker socket hardening, documentation. Challenges met along the way include Vault sealing itself on restarts (solved with an auto-unseal loop), WebRTC video failing on `127.0.0.1` (solved with LAN address detection), and the WAF blocking monitoring queries (solved by keeping the full WAF on the public app and serving the admin consoles on separate HTTPS ports).

## Resources

**Documentation**

- React: https://react.dev · NestJS: https://docs.nestjs.com · Fastify: https://fastify.dev/docs
- Prisma: https://www.prisma.io/docs · PostgreSQL: https://www.postgresql.org/docs
- Neko: https://neko.m1k1o.net · Docker Engine API: https://docs.docker.com/engine/api
- WebRTC: https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API
- OWASP ModSecurity CRS: https://coreruleset.org/docs · HashiCorp Vault: https://developer.hashicorp.com/vault/docs
- Elastic Stack: https://www.elastic.co/guide · Prometheus: https://prometheus.io/docs · Grafana: https://grafana.com/docs
- OAuth 2.0 (RFC 6749): https://datatracker.ietf.org/doc/html/rfc6749 · Google OAuth: https://developers.google.com/identity/protocols/oauth2
- Project docs: [`docs/architecture.md`](docs/architecture.md), [`docs/security.md`](docs/security.md), [`docs/networking.md`](docs/networking.md), [`docs/frontend-api.md`](docs/frontend-api.md)

**How AI was used**

- AI assistants (Claude) were used to debug the Docker Compose stack (Vault mount paths, WebRTC addressing, WAF false positives on monitoring queries), to review configuration, and to draft documentation, including the first version of this README. Every change was reviewed, tested (`make test`) and is explained by its owner.
- TODO (team): each member adds the tasks they used AI for (for example code review, tests, boilerplate) and the parts of the project concerned.

## Known Limitations

- Sign in with Google works only for accounts allowed in the Google Cloud console while the OAuth app is in testing mode.
- The shared browser's video uses UDP/TCP ports `55000–55099` directly, not through Nginx; firewalls between the user and the server must allow them.
- The local TLS certificate is self-signed; browsers ask to accept it once.
