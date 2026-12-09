# Task 7: HTTPS Nginx Integration, Full-Stack Smoke Test & 42 Defense Drill

> **THE FINAL MILESTONE OF YOUR 7-TASK JOURNEY!**  
> `Task 1 (DONE)` -> `Task 2 (DONE)` -> `Task 3 (DONE)` -> `Task 4 (DONE)` -> `Task 5 (DONE)` -> `Task 6 (DONE)` -> **`[FINAL BOSS] Task 7: HTTPS Integration & 42 Defense Drill`**
>
> **What You Are Completing Right Here:**
> 1. Cleanly hand off / merge **`services/vault/`** with Dev 5.
> 2. Run the **full production HTTPS flow** (`https://localhost:8443`) — closing the final Task 5 security gap (`COOKIE_SECURE=true` + `COOKIE_PATH=/api/auth` + Nginx TLS + ModSecurity WAF!).
> 3. Run **7 end-to-end live verification tests** proving every single point of your **19/19** score works together (`Nginx → Auth → Postgres → Vault → Backend → Google OAuth`).
> 4. Get a ready-to-paste **`README.md` Dev 4 section** + a **12-question 42 Evaluator Defense Cheat Sheet** + a **5-question Mock Oral Defense**!

---

## Full Production Architecture (What You Built & Defend!)

```mermaid
flowchart TB
    Browser["User Browser (Chrome)\nHTTPS ONLY: https://localhost:8443"]
    Google["Google OAuth 2.0 / OIDC\naccounts.google.com\noauth2.googleapis.com"]

    subgraph PUBLIC["Edge Gateway (HTTPS :8443)"]
        Nginx["syncspace-nginx (TLS + ModSecurity OWASP WAF)\n- /api/auth/* -> auth:4000/auth/* (rate-limited login/register)\n- /api/rbac/* -> auth:4000/rbac/*\n- /api/* -> backend:3000/*\n- NEVER exposes /internal/* or /docs!"]
    end

    subgraph PRIVATE["Internal Microservices (Docker Private Networks)"]
        Auth["YOUR syncspace-auth (:4000)\nFastify + Argon2id + HS256 JWT\nStrict Refresh Cookie + Lax OAuth State\nGlobal RBAC + Google OAuth 2.0"]
        Backend["Dev 3: syncspace-backend (:3000)\nNestJS + RoomRoleGuard + WebSockets"]
        Vault["YOUR services/vault/ (:8200)\nServer Mode + IPC_LOCK + KV v2\nAudit Log + Least-Privilege Policies\n(vault internal network — NO host port!)"]
        DB[("PostgreSQL 17 (:5432)\n- auth schema (YOURS: users, refresh_tokens, oauth_accounts)\n- public schema (Dev 3: users, rooms, friends, messages)\n(database internal network — NO host port!)")]
    end

    Browser -- "HTTPS (TLS 1.2/1.3)" --> Nginx
    Browser <-->|"OAuth Hop 2"| Google
    Nginx -- "/api/auth/* & /api/rbac/*" --> Auth
    Nginx -- "/api/* & /ws/*" --> Backend
    Backend -- "POST http://auth:4000/internal/verify" --> Auth
    Auth <-->|"OAuth Hops 4 & 5 (back-channel)"| Google
    Auth -- "GET /v1/secret/data/auth (at boot via load-secrets.mjs)" --> Vault
    Backend -- "GET /v1/secret/data/backend (at boot)" --> Vault
    Auth <-->|"SQL ($1 parameterized)"| DB
    Backend <-->|"Prisma ORM"| DB
```

---

## PART 1 — Merge Your Clean `services/vault/` Branch With Dev 5

Before pushing your `services/vault/` PR to `develop`, remember the **4-Step Git Recipe** (`FETCH → CLONE develop → COPY ONE FOLDER → CHECK & PUSH`) AND coordinate the `.yml` lines with Dev 5!

### 1. Ask Dev 5 First (Copy-Paste Message):
> Hey! I rebuilt HashiCorp Vault from scratch under `services/vault/` (`config.hcl`, `init.sh`, `load-secrets.mjs` — ~115 lines total, 100% tested and ready to defend line-by-line!) and added the 3 optional Google OAuth secrets (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`) into `secret/auth`.
>
> Do you want me to open a PR with **only `services/vault/`** and you update the 6 `./infra/vault/` → `./services/vault/` lines + 3 Google env lines in `docker-compose.yml` (and delete `infra/vault/`) — OR do you want me to include those `docker-compose.yml` Vault lines + removing `infra/vault/` in my PR?

### 2. If Dev 5 Wants ONLY `services/vault/` From You:
```bash
git fetch origin
git checkout -b feature/vault-service origin/develop
git checkout auth -- services/vault
git status   # MUST show ONLY services/vault/{config.hcl,init.sh,load-secrets.mjs}!
git add services/vault
git commit -m "feat(vault): add standalone services/vault microservice with OAuth secrets support"
git push -u origin feature/vault-service
git checkout auth
```

*(If Dev 5 says "go ahead and include `docker-compose.yml` + deleting `infra/vault`", simply also run `git rm -rf infra/vault` and apply ONLY the Vault lines to `docker-compose.yml` on `feature/vault-service`, run `make config` to verify valid YAML, and push!)*

---

## PART 2 — Full-Stack HTTPS Nginx Verification (7 End-to-End Live Tests!)

Boot the full core stack (Vault + Postgres + Auth + Backend + Frontend + Nginx):

```bash
make certs
docker compose up -d --build vault vault-init postgres auth backend frontend nginx
```

Wait ~15 seconds for all containers to show `(healthy)` (`docker compose ps`).

---

### Test 1 — Verify `HTTPS`, `Secure` Cookie, `SameSite=Strict`, & `Path=/api/auth`!

Register your Admin user (make sure `ADMIN_BOOTSTRAP_EMAIL=admin@syncspace.local` is set in `.env` before `vault-init` ran!) and log in **through HTTPS Nginx (`https://localhost:8443`)**:

```bash
# 1a. Register through HTTPS Nginx!
curl -k -i -X POST https://localhost:8443/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"username":"superadmin","email":"admin@syncspace.local","password":"StrongPassword123!"}'

# 1b. Login through HTTPS Nginx & save the HttpOnly Secure cookie to /tmp/cookies.txt!
curl -k -i -c /tmp/cookies.txt -X POST https://localhost:8443/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"identifier":"superadmin","password":"StrongPassword123!"}'
```

**LOOK AT THE `Set-Cookie` HEADER IN THE RESPONSE — THIS CLOSES TASK 5 VULNERABILITY #2!**
```http
Set-Cookie: refresh_token=...; Max-Age=604800; Path=/api/auth; HttpOnly; Secure; SameSite=Strict
```
- **`HttpOnly`** → JavaScript XSS cannot steal it!
- **`Secure`** → Automatically turned ON because `docker-compose.yml` sets `NODE_ENV: production`! Browser refuses to send it over plain HTTP!
- **`SameSite=Strict`** → Maximum CSRF defense!
- **`Path=/api/auth`** → Browser ONLY sends this cookie to `/api/auth/*`, NEVER to `/api/rooms` or `/api/friends`!

Copy the `accessToken` from the login JSON into a shell variable for Tests 2–5:
```bash
export ADMIN_TOKEN="PASTE_YOUR_ACCESS_TOKEN_HERE"
```

---

### Test 2 — Prove Refresh Rotation Works Over HTTPS With `Path=/api/auth`!

```bash
curl -k -i -b /tmp/cookies.txt -c /tmp/cookies.txt -X POST https://localhost:8443/api/auth/refresh
```
**Expected:** **`200 OK`** with a fresh `accessToken` + a brand-new rotated `Set-Cookie: refresh_token=...`!

---

### Test 3 — Prove Nginx Blocks Private Routes (`/internal/verify` & `/docs`) AND Rate-Limits Brute Force!

```bash
# 3a. External attacker tries to reach /internal/verify -> MUST NOT reach auth (404 from backend or blocked)!
curl -k -i -X POST https://localhost:8443/api/internal/verify -H "Content-Type: application/json" -d '{}'

# 3b. External attacker tries to reach /docs -> MUST NOT expose Swagger!
curl -k -i https://localhost:8443/api/docs

# 3c. Brute-force login spam (burst=10, rate=20r/m) -> after ~11 rapid requests, Nginx returns 429 Too Many Requests!
for i in $(seq 1 15); do
  code=$(curl -k -s -o /dev/null -w "%{http_code}" -X POST https://localhost:8443/api/auth/login \
    -H "Content-Type: application/json" -d '{"identifier":"nobody","password":"wrong"}')
  echo "Attempt $i -> HTTP $code"
done
```
**Expected:** Attempts 1–11 return `401`, then attempts 12–15 return **`429`** (stopped at Nginx BEFORE even waking up Argon2id!)!

---

### Test 4 — Prove End-to-End Microservice Auth (`Nginx → Dev 3 Backend → YOUR Auth /internal/verify`!)

```bash
# 4a. Without a token -> Dev 3 Backend rejects with 401!
curl -k -i https://localhost:8443/api/rooms

# 4b. With YOUR real HTTPS JWT -> Dev 3 Backend calls http://auth:4000/internal/verify -> 200 OK!
curl -k -i https://localhost:8443/api/rooms \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```
**Expected:** `4a` → **`401 Unauthorized`**, `4b` → **`200 OK`** `[]`!

---

### Test 5 — Prove Global RBAC Admin CRUD Works Over HTTPS (`/api/rbac/admin/users`)!

```bash
# 5a. Admin lists all users via HTTPS Nginx -> 200 OK!
curl -k -i https://localhost:8443/api/rbac/admin/users \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# 5b. Normal user tries same endpoint -> register a normal user, login, and hit /api/rbac/admin/users -> 403 Forbidden!
```

---

### Test 6 — Prove Real Google OAuth 2.0 Works End-to-End Over HTTPS (`https://localhost:8443`)!

1. Make sure your real `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are in `.env` and `GOOGLE_REDIRECT_URI=https://localhost:8443/api/auth/google/callback` is whitelisted in Google Cloud Console (you already added BOTH URIs in Task 5 Step 0!).
2. Re-run `docker compose up -d --force-recreate vault-init auth` so Vault loads the HTTPS `GOOGLE_REDIRECT_URI`.
3. Open Chrome → visit **`https://localhost:8443`** once and click **Advanced → Proceed to localhost (unsafe)** (accepting the local self-signed dev cert).
4. Click **"Continue with Google"** (or go to **`https://localhost:8443/api/auth/google`**)!
5. Complete Google login → Chrome returns to **`https://localhost:8443/api/auth/google/callback`** → your server sets `refresh_token` (`HttpOnly; Secure; SameSite=Strict; Path=/api/auth`) → redirects cleanly to **`https://localhost:8443/home`**!

---

### Test 7 — Prove ModSecurity WAF + Vault Both Work Together (2 Bonus Points Demo!)

```bash
# 7a. Send an SQL Injection attack through Nginx -> ModSecurity WAF blocks with 403 Forbidden!
curl -k -i "https://localhost:8443/api/auth/me?id=1'%20OR%201=1--"

# 7b. Run Dev 5's Makefile full-stack smoke test (if orchestrator is also running):
# make test

# Clean up temporary test cookie file!
rm -f /tmp/cookies.txt
```

---

## PART 3 — Ready-to-Paste `README.md` Section for Dev 4

Remember `ft_transcendence.pdf` (v21.2) requires a complete root `README.md` documenting modules, architecture, and team contributions. Share this clean block with your team to include in the root `README.md`:

```markdown
### Authentication, Global RBAC, OAuth 2.0 & Secrets (`services/auth/`, `services/vault/`) — Developer 4 (`aabouriz`)

- **Auth Microservice (`services/auth` — Node.js 22 + Fastify + PostgreSQL `auth` schema):**
  - **Password Security:** Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 4`) with constant-time dummy-hash timing shield (also safely rejects password logins for OAuth-only `password_hash = NULL` users).
  - **Session Architecture:** Short-lived 15-minute `HS256` Access JWTs + 7-day `HttpOnly; Secure; SameSite=Strict; Path=/api/auth` Refresh Cookies with SHA-256 hashed DB storage (`auth.refresh_tokens`) and single-use atomic rotation on `POST /api/auth/refresh`.
  - **Internal Microservice Verification:** `POST /internal/verify` (reachable only on Docker's internal `backend` network — never exposed by Nginx) validates JWTs for `services/backend`.
  - **Global RBAC (Layer 1 of Dual-Layer RBAC):** `ADMIN` / `USER` roles enforced via `fastify.authenticate` + live DB-checked `fastify.requireAdmin` (`GET/PATCH/DELETE /api/rbac/admin/users`) with self-demotion, self-deletion, and last-admin lockout guards.
  - **Google OAuth 2.0 / OIDC (Bonus — 1 pt):** Full 7-hop Authorization Code Flow (`GET /api/auth/google` & `/callback`) with constant-time `crypto.timingSafeEqual` `oauth_state` (`SameSite=Lax`) CSRF protection, strict `email_verified === true` enforcement, and `provider_user_id`-first account linking (`auth.oauth_accounts`).
- **HashiCorp Vault Microservice (`services/vault` — Bonus — 2 pts combined with ModSecurity WAF):**
  - Production **Server Mode** (`config.hcl`, AES-256-GCM encrypted `file` storage in `vault_data`, `IPC_LOCK` / `mlock()` preventing RAM swap leaks, `ui = false`) isolated on an `internal: true` `vault` network with zero host ports.
  - One-shot `vault-init` (`init.sh`) initializes, unseals, enables **KV v2** & file audit logging (`/vault/logs/audit.log`), seeds persistent random `JWT_SECRET` & `ORCHESTRATOR_API_TOKEN`, writes per-service read-only policies (`secret/data/{auth,backend,orchestrator}`), and issues isolated `chmod 0400` tokens.
  - Runtime secret injector (`load-secrets.mjs`) fetches secrets into RAM and spawns each service via `child_process.spawn` (`fork` + `execve`), ensuring zero secrets appear in `.env`, `docker inspect`, or `docker exec env`.
```

---

## PART 4 — Your 12-Question 42 Evaluator Defense Cheat Sheet!

Review these **12 exact evaluator questions** the morning of your evaluation — every single answer takes 15 seconds and sounds like a senior security engineer:

| # | Question an Evaluator Will Ask | Your 15-Second Genius Answer |
| :-: | :--- | :--- |
| **1** | **Why separate PostgreSQL `auth` schema instead of sharing Dev 3's `public` schema?** | Microservice data isolation! Prisma migrations in `services/backend` own `public`, while `services/auth` owns `auth` (`users`, `refresh_tokens`, `oauth_accounts`) — zero schema collisions and credentials stay isolated from app tables. |
| **2** | **Why Argon2id instead of bcrypt or SHA-256 for passwords?** | SHA-256 is way too fast (billions of GPU guesses/sec). Argon2id is memory-hard (`64 MiB` per hash) AND resists both GPU cracking and side-channel attacks. Plus we run a dummy Argon2id verify when a user doesn't exist (or has `password_hash = NULL`) to defeat timing-based user enumeration! |
| **3** | **Why SHA-256 for `refresh_tokens` instead of Argon2id?** | Refresh tokens are 64 random bytes (**512 bits** of entropy) — impossible to brute-force! Fast SHA-256 avoids burning 64 MiB of RAM on every `/auth/refresh` while still making a leaked DB table useless to hackers. |
| **4** | **Why BOTH a 15-min Access JWT AND a 7-day Refresh Cookie?** | Access JWT is stateless & fast for Dev 3's backend/WebSockets, lives ONLY in JS RAM (never `localStorage`, so XSS can't read it persistently), and expires in 15 min. The Refresh Cookie is `HttpOnly` (invisible to JS), revocable in PostgreSQL on logout, and silently rotates every time the user refreshes or opens a tab! |
| **5** | **Why is `refresh_token` `SameSite=Strict`, while `oauth_state` is `SameSite=Lax`?** | `oauth_state` MUST survive Google's cross-site top-level `GET` redirect back to `/api/auth/google/callback` (`Strict` would strip it -> `403`). Meanwhile `refresh_token` is ONLY sent by our own React SPA via same-site `POST /api/auth/refresh` & `/logout`, so `Strict` works cleanly with maximum CSRF protection! |
| **6** | **Why does `requireAdmin` query PostgreSQL instead of trusting `request.user.role` from the JWT?** | **Stale JWT problem!** If an admin is demoted to `USER` or deleted, their old 15-minute JWT is still cryptographically valid until it expires. Querying `SELECT global_role FROM auth.users WHERE id = $1` enforces revocations **instantaneously**! |
| **7** | **How do you prevent an admin from locking everyone out of the platform?** | Three explicit guards in `rbac.js`: admins cannot demote themselves, cannot delete themselves, and cannot demote or delete the **last remaining `ADMIN`** (`countAdmins <= 1` -> `400`). |
| **8** | **Walk me through Google OAuth — why `?code=` instead of sending the token in the URL?** | Browser URLs leak into Chrome history, Nginx/ELK logs, and `Referer` headers. So Google sends a useless 60-second one-time `code` via Chrome, and our container privately trades `code + GOOGLE_CLIENT_SECRET` over server-to-server HTTPS in Hop 4 — Chrome NEVER sees `GOOGLE_CLIENT_SECRET` or Google's `ya29` token! |
| **9** | **What stops Login CSRF & Account Takeover in Google OAuth?** | **Login CSRF:** Random 32-byte `state` stored in an `HttpOnly` `oauth_state` cookie and verified via constant-time `crypto.timingSafeEqual` (then cleared immediately). **Account Takeover:** Strict `email_verified === true` check AND looking up Google's immutable `sub` (`provider_user_id`) FIRST before linking by email. *(Plus honest trade-off: we know PKCE adds extra protection for public clients; our confidential backend is already protected by Vault-stored `CLIENT_SECRET` + `state`.)* |
| **10** | **Why Server Mode (`config.hcl`) + `IPC_LOCK` instead of `vault server -dev`?** | `-dev` keeps secrets in unencrypted volatile RAM and wipes on restart. Our Server Mode encrypts everything on disk with AES-256-GCM (`vault_data`), auto-seals on every restart (Master Key lives ONLY in RAM), and `IPC_LOCK` lets Vault call Linux `mlock()` so the kernel never swaps the RAM key to disk! |
| **11** | **How does `syncspace-auth` get `JWT_SECRET` if `docker inspect` AND `docker exec auth env` both show ZERO secrets?** | `services/vault/load-secrets.mjs` runs as PID 1, reads this service's `chmod 0400` read-only token from `/run/vault/token`, calls `GET http://vault:8200/v1/secret/data/auth`, and spawns `node src/server.js` via `child_process.spawn` (`fork` + `execve`) passing secrets ONLY into the child process's RAM environment! |
| **12** | **What proves Least Privilege in Vault, and what are your honest trade-offs?** | Every service has its own isolated volume & read-only HCL policy (`secret/data/<svc>` — KV v2 separates `/data/` from `/metadata/`): `backend` trying to read `secret/data/auth` gets **`403 permission denied`** AND is logged in `/vault/logs/audit.log`! Honest 42 trade-offs: 1-share auto-unseal (vs 3-of-5 Shamir/Cloud KMS) and internal HTTP on an `internal: true` bridge (vs mTLS in Kubernetes) so evaluators can boot everything with one `make up`. |

---

## PART 5 — Final Mock Oral Defense (5 Rapid-Fire Questions!)

*(Treat this like your real 42 evaluation — answer straight from your brain WITHOUT scrolling up! Once you pass these 5, you are 100% evaluation-ready!)*

1. **Evaluator asks:** *"Show me where `JWT_SECRET` is stored in `.env` — wait, why isn't it there?! How does your Auth service even sign JWTs right now?"*

answer:

2. **Evaluator asks:** *"Suppose I demote an Admin to `USER` via `PATCH /api/rbac/admin/users/:id`, and 5 seconds later they still send their valid 15-minute Admin JWT to `DELETE /api/rbac/admin/users/someone`. Does your server allow it or block it — and WHY?"*

answer:

3. **Evaluator asks:** *"Why did you set `sameSite: 'strict'` on `refresh_token`, but `sameSite: 'lax'` on `oauth_state`? What breaks if you make `oauth_state` strict?"*

answer:

4. **Evaluator asks:** *"Wait — in your `services/vault/init.sh`, why did you run `chown 1000:1000` and `chmod 0400` on `/vault/tokens/auth/token`, and why does `syncspace-auth` read it from `/run/vault/token` instead?"*

answer:

5. **Evaluator asks:** *"If an attacker steals your entire `auth.users` AND `auth.refresh_tokens` tables from PostgreSQL, can they immediately impersonate logged-in users or recover passwords? Explain both tables!"*

answer:
