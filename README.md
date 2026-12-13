*This project has been created as part of the 42 curriculum by mohabid, ybenzidi, aelbouss, hhammouc, aabouriz.*

# SyncSpace

## Description

**SyncSpace** is a self-hosted watch-together and browse-together platform. Users create a room that launches an isolated **shared Firefox browser** (Neko) inside a Docker container on the server. Everyone watches the live WebRTC stream in sync, chats in real time, and authorized members take control of mouse and keyboard without screen-sharing or external accounts.

**Key features:**
- Email/password authentication + Google OAuth 2.0, JWT access tokens, rotating `HttpOnly` refresh cookies.
- User profiles with custom avatar upload (default initials avatar), friends list with live online status, and direct messages.
- Public/private rooms with member limits, friend invitations, per-room roles (`OWNER`, `MODERATOR`, `MEMBER`), real-time chat, typing indicators, and presence.
- On-demand shared Firefox browser per room streamed via WebRTC with role-based control hand-off.
- Global Admin dashboard (`/admin`) to manage users (username, display name, role, deletion) and rooms.
- Installable Progressive Web App (PWA) with offline support and legal pages (Privacy Policy & Terms of Service).
- HTTPS everywhere via Nginx + OWASP ModSecurity WAF, HashiCorp Vault for secrets, and Prometheus + Grafana monitoring.

## Instructions

### Prerequisites
- Linux host with Docker, Docker Compose v2, Make, Bash, curl, OpenSSL, and Chrome.
- Free ports: `8080`, `8443`, `3001`, `5601`, `9090`, UDP/TCP `55000–55099`.

### Configuration (`.env`)
- `make` creates `.env` from `.env.example` (gitignored). App secrets (`JWT_SECRET`, `ORCHESTRATOR_API_TOKEN`, `DATABASE_URL`) are loaded from **HashiCorp Vault**.
- Optional `.env` keys: `ADMIN_BOOTSTRAP_EMAIL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `NEKO_WEBRTC_NAT1TO1`.

### Run
```bash
make        # build and start
make down   # stop (keep data)
make re     # reset volumes and rebuild
```

App: **`https://localhost:8443`** · Grafana: **`https://localhost:3001`** · Prometheus: **`https://localhost:9090`**.

## Team Information

| Member | 42 Login | Role | Responsibilities |
|---|---|---|---|
| Hamza Hammouch | `hhammouc` | **Product Owner (PO)**, Developer | Product vision, Neko orchestrator microservice, Docker Engine API lifecycle & WebRTC browser control |
| Mohammed Abid | `mohabid` | **Project Manager (PM)**, Developer | Project coordination, Docker Compose, Nginx TLS + ModSecurity WAF, Prometheus/Grafana, socket proxy |
| Yasser Benzidiya | `ybenzidi` | **Tech Lead**, Developer | Technical architecture, React/TypeScript frontend, design system, PWA, legal pages, Neko client & live UI state |
| Anass El Boussaili | `aelbouss` | **Developer** | NestJS core backend, Prisma ORM & PostgreSQL `public` schema, rooms/friends/DMs, WebSocket gateways, Redis pub/sub |
| Ayman Abourizq | `aabouriz` | **Developer** | Fastify auth microservice (`auth` schema, Argon2id, JWT, refresh rotation, RBAC, Google OAuth) & HashiCorp Vault (`services/vault`) |

## Project Management

- **Organization:** Domain-based ownership across five areas (frontend, backend, auth/vault, streaming orchestrator, DevOps) to minimize merge conflicts.
- **Workflow & Reviews:** Feature branches (`feature/*`, `fix/*`) merged into `develop` via GitHub Pull Requests reviewed by affected domain owners; `main` holds the validated release state.
- **Tools & Communication:** GitHub (branches, PRs, CI) for tracking and reviews; **Discord** for daily coordination and milestone sync meetings.

## Technical Stack

| Layer | Technologies | Justification |
|---|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, `@m1k1o/neko` | Fast SPA development, type safety, reusable design system, proven Neko WebRTC client |
| Backend & Real-Time | NestJS 12 (TypeScript), `ws` WebSockets, Redis 8 | Structured modules/guards/DTOs; Redis pub/sub scales room & DM WebSockets across instances |
| Auth & Secrets | Fastify 5 (Node 22), `@fastify/jwt`, Argon2id, HashiCorp Vault 1.21 | Lightweight dedicated identity service isolated from app logic; encrypted secrets injected into RAM only |
| Orchestrator | NestJS, `dockerode`, `docker-socket-proxy` | Isolates Docker Engine API access to container lifecycle endpoints inside one small service |
| Database & ORM | PostgreSQL 17, Prisma 6 (`public` schema), SQL migrations (`auth` schema) | Strong relational constraints, transactions, and strict schema separation between auth and app data |
| Gateway & Monitoring | Nginx + OWASP ModSecurity CRS, Prometheus, Grafana, exporters | Single HTTPS entry point, WAF blocking, login rate limiting, metrics & alerts |

## Database Schema

PostgreSQL 17 uses two isolated schemas: **`auth`** (`services/auth`) and **`public`** (`services/backend` via Prisma).

| Schema & Table | Key Fields & Types | Relations / Notes |
|---|---|---|
| `auth.users` | `id` UUID PK, `username` VARCHAR(64) unique, `email` VARCHAR(255) unique, `password_hash` TEXT (nullable for OAuth), `display_name`, `global_role` ENUM(`USER`,`ADMIN`) | Source of truth for identity & roles |
| `auth.refresh_tokens` | `id` UUID PK, `user_id` UUID FK, `token_hash` CHAR(64) unique, `expires_at`, `revoked_at` | `ON DELETE CASCADE` → `auth.users` |
| `auth.oauth_accounts` | `id` UUID PK, `user_id` UUID FK, `provider`, `provider_user_id`, `email` | Unique `(provider, provider_user_id)`, cascade delete |
| `public.users` | `id` UUID PK (mirrors `auth.users.id`), `username`, `email`, `display_name`, `avatar` | Auto-synced on verified requests |
| `public.deleted_users` | `id` UUID PK, `deleted_at` | Secondary lockout guard for deleted accounts |
| `public.rooms` | `id` UUID PK, `name`, `description`, `is_private` BOOLEAN, `max_members` INT | Owns members, messages, invites & Neko session |
| `public.room_members` | `id` UUID PK, `room_id` FK, `user_id` FK, `role` ENUM(`OWNER`,`MODERATOR`,`MEMBER`) | Unique `(room_id, user_id)` |
| `public.room_neko_sessions` | `room_id` PK/FK, `session_id` INT unique, `http_port`, `udp_port`, `owner_password`, `viewer_password` | 1:1 with `rooms` |
| `public.messages` | `id` UUID PK, `room_id` FK, `sender_id` FK, `content`, `created_at` | Indexed by `(room_id, created_at)` |
| `public.friendships` | `id` UUID PK, `requester_id` FK, `addressee_id` FK, `status` ENUM(`PENDING`,`ACCEPTED`,`BLOCKED`) | Unique `(requester_id, addressee_id)` |
| `public.room_invitations` | PK `(room_id, recipient_id)`, `sender_id` FK, `seen_at` | Links friends to private/public rooms |
| `public.direct_messages` | `id` UUID PK, `sender_id` FK, `recipient_id` FK, `content`, `created_at`, `read_at` | Private 1:1 chat with read receipts |

## Features List

| Feature | Functionality | Member(s) |
|---|---|---|
| Authentication & Sessions | Register, login, logout, JWT access tokens, rotating `HttpOnly; Secure; SameSite=Strict` refresh cookies | `aabouriz`, `ybenzidi` |
| Google OAuth 2.0 | Authorization-code login with `SameSite=Lax` CSRF `state` cookie and verified-email linking | `aabouriz`, `ybenzidi` |
| Profiles & Avatars | Edit display name, upload resized avatar image (initials fallback), view user profiles | `ybenzidi`, `aelbouss` |
| Friends & Presence | Search users, send/accept/decline/remove friendships, live app-wide online status | `aelbouss`, `ybenzidi` |
| Rooms & Room RBAC | Create/edit/delete public & private rooms, member limits, friend invites, `OWNER`/`MODERATOR`/`MEMBER` roles | `aelbouss`, `ybenzidi` |
| Shared Virtual Browser | On-demand Neko Firefox container per room, WebRTC streaming, owner-managed control hand-off | `hhammouc`, `ybenzidi`, `aelbouss` |
| Real-Time Chat & DMs | Live WebSocket room chat, typing indicators, presence, and private direct messages with unread counts | `aelbouss`, `ybenzidi` |
| Global Admin Dashboard | Manage users (edit username/display name/global role, delete) and delete rooms at `/admin` | `aabouriz`, `aelbouss`, `ybenzidi` |
| PWA & Legal Pages | Installable manifest, service worker, offline banner, Privacy Policy & Terms of Service | `ybenzidi` |
| Gateway, Secrets & Metrics | HTTPS Nginx + ModSecurity WAF, login rate limiting, HashiCorp Vault, Prometheus + Grafana | `mohabid`, `aabouriz` |

## Modules

Mandatory target: **14 pts** · Bonus cap: **5 pts** (19 pts max) · Claimed: **22 pts**.

| # | Module | Type | Pts | Justification & Implementation | Member(s) |
|---|---|---|---|---|---|
| 1 | Web: Frontend & backend frameworks | Major | 2 | React 19 SPA; NestJS (`backend`, `orchestrator`) and Fastify (`auth`) | `ybenzidi`, `aelbouss`, `aabouriz`, `hhammouc` |
| 2 | Web: Real-time features (WebSockets) | Major | 2 | `ws` gateways (`/ws/rooms/:id`, `/ws/direct-messages`) with reconnection & Redis pub/sub fan-out | `aelbouss`, `ybenzidi` |
| 3 | Web: User interaction | Major | 2 | Room chat, private direct messages, user profiles, friend requests & friends list | `aelbouss`, `ybenzidi` |
| 4 | Web: ORM | Minor | 1 | Prisma 6 typed queries and versioned migrations in `services/backend` | `aelbouss` |
| 5 | Web: PWA | Minor | 1 | Web app manifest, service worker app-shell caching, installable & offline banner | `ybenzidi` |
| 6 | Web: Custom design system | Minor | 1 | 13 reusable UI components with shared tokens/typography showcased at `/design-system` | `ybenzidi` |
| 7 | User Management: Standard user management | Major | 2 | Profile editing, avatar upload with default fallback, friends with live online status, profile pages | `ybenzidi`, `aelbouss`, `aabouriz` |
| 8 | User Management: Remote authentication (OAuth 2.0) | Minor | 1 | Google OAuth 2.0 authorization-code flow linked via `auth.oauth_accounts` | `aabouriz`, `ybenzidi` |
| 9 | User Management: Advanced permissions (RBAC) | Major | 2 | Dual-layer RBAC: global `ADMIN`/`USER` CRUD (`/admin`, `/api/rbac/*`) + room `OWNER`/`MODERATOR`/`MEMBER` roles | `aabouriz`, `aelbouss`, `ybenzidi` |
| 10 | Cybersecurity: WAF/ModSecurity + Vault | Major | 2 | OWASP ModSecurity CRS blocking mode on Nginx + HashiCorp Vault server mode (encrypted storage, per-service read-only policies, audit log, RAM secret injection) | `mohabid`, `aabouriz` |
| 11 | DevOps: Prometheus + Grafana monitoring | Major | 2 | Node/cAdvisor/PostgreSQL exporters, alert rules (`infra/prometheus/alerts.yml`), provisioned HTTPS Grafana dashboards | `mohabid` |
| 12 | DevOps: Backend as microservices | Major | 2 | Three single-responsibility services (`auth`, `backend`, `orchestrator`) communicating over internal REST APIs | `aelbouss`, `aabouriz`, `hhammouc` |
| 13 | Module of choice: Shared virtual browser | Major | 2 | Core feature (see justification below) | `hhammouc`, `ybenzidi`, `aelbouss`, `mohabid` |
| | **Total** | | **22** | | |

**Module of choice justification (Shared virtual browser — Major, 2 pts):**  
Spawning an isolated, interactive Firefox container per room is SyncSpace's core purpose. It qualifies as a Major module because it integrates Docker Engine API orchestration behind a restricted socket proxy (`orchestrator`), dynamic Nginx reverse proxying (`/neko/<id>/`), WebRTC media streaming with automatic LAN IP detection, HMAC-authenticated role-based control hand-off, and guaranteed container cleanup on room deletion across four services.

## Individual Contributions

- **Hamza Hammouch (`hhammouc` — PO):** Built `services/orchestrator` (Docker Engine API Neko lifecycle, port allocation, session recovery, browser control) and defined product requirements. *Challenges:* Managing Neko containers safely behind `docker-socket-proxy` and preventing orphaned containers on room deletion or restarts.
- **Mohammed Abid (`mohabid` — PM):** Built Docker Compose orchestration, single-command `Makefile`, Nginx TLS + ModSecurity WAF + rate limiting, Prometheus/Grafana stack, and socket hardening. *Challenges:* Fixing WebRTC media on LAN IPs (instead of `127.0.0.1`), isolating admin dashboards so WAF rules don't false-positive on PromQL, and coordinating delivery.
- **Yasser Benzidiya (`ybenzidi` — Tech Lead):** Built the entire React/TypeScript frontend (all pages, `/admin`, custom design system, PWA, legal pages, Neko WebRTC UI, real-time reducers) and led cross-service integration. *Challenges:* Keeping live WebSocket state consistent across rooms/DMs, responsive Neko streaming layout, and seamless token refresh/session recovery.
- **Anass El Boussaili (`aelbouss` — Developer):** Built `services/backend` (Prisma schema/migrations, users/avatars, rooms/roles/invites, friends/presence, direct messages, WebSocket gateways, Redis event bus). *Challenges:* Fanning out events across replicas with Redis pub/sub, app-wide friend online tracking, and transactional room limits/ownership transfers.
- **Ayman Abourizq (`aabouriz` — Developer):** Built `services/auth` (Argon2id + timing shield, JWT, SHA-256 refresh rotation, live DB `/internal/verify`, Global RBAC CRUD, Google OAuth 2.0) and `services/vault` (server-mode config, auto-init/unseal script, least-privilege policies, RAM secret loader). *Challenges:* Preventing stale JWT privileges on demotion/deletion, CSRF/verified-email OAuth security, and rootless Docker Vault compatibility (`disable_mlock`).

## Resources

- **Documentation:** [React](https://react.dev) · [NestJS](https://docs.nestjs.com) · [Fastify](https://fastify.dev/docs) · [Prisma](https://www.prisma.io/docs) · [PostgreSQL](https://www.postgresql.org/docs) · [Neko](https://neko.m1k1o.net) · [OWASP ModSecurity CRS](https://coreruleset.org/docs) · [HashiCorp Vault](https://developer.hashicorp.com/vault/docs) · [Prometheus](https://prometheus.io/docs) · [Grafana](https://grafana.com/docs) · [OAuth 2.0 RFC 6749](https://datatracker.ietf.org/doc/html/rfc6749)
- **How AI was used:** AI assistants were used for debugging Docker/Nginx/WebRTC issues, reviewing security edge cases (OAuth, Vault, RBAC), writing tests, and drafting documentation. Every change was reviewed and tested by its owner.
