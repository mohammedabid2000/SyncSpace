# SyncSpace Auth & HashiCorp Vault — Complete Visual Guide

Visual reference covering every route, security control, Google OAuth 2.0 hop, and HashiCorp Vault mechanism owned by `services/auth/` and `services/vault/`.

---

## 1. System Architecture & Network Isolation

```mermaid
flowchart TB
    Browser["Chrome Browser (HTTPS :8443)"]
    Google["Google Servers\naccounts.google.com\noauth2.googleapis.com\nopenidconnect.googleapis.com"]

    subgraph EDGE["Edge Gateway (127.0.0.1:8443)"]
        Nginx["syncspace-nginx (TLS + ModSecurity WAF)\n- /api/auth/* -> auth:4000/auth/* (rate-limit 20r/m on login/register)\n- /api/rbac/* -> auth:4000/rbac/*\n- /api/* & /ws/* -> backend:3000\n- BLOCKS external /internal/* and /docs!"]
    end

    subgraph APP["Docker 'backend' Network (Outbound HTTPS for OAuth)"]
        Auth["syncspace-auth (:4000 — NO host port!)\nFastify 5 + Argon2id + HS256 JWT + OAuth 2.0"]
        Backend["syncspace-backend (:3000)\nNestJS + AuthGuard + RoomRoleGuard"]
        Orch["syncspace-orchestrator (:3100)"]
    end

    subgraph DBNET["Docker 'database' Network (internal: true — NO internet, NO host port!)"]
        PG[("PostgreSQL 17 (:5432)\n- auth schema: users, refresh_tokens, oauth_accounts\n- public schema: users, rooms, friends, messages")]
    end

    subgraph VNET["Docker 'vault' Network (internal: true — NO internet, NO host port!)"]
        Vault["syncspace-vault (:8200)\nServer Mode + AES-256-GCM + KV v2 + Audit Log"]
        VInit["vault-init (one-shot, exits 0!)\nRuns services/vault/init.sh on make up"]
    end

    Browser -- "HTTPS (TLS)" --> Nginx
    Browser <-->|"OAuth Hop 2 (Google Password ONLY here)"| Google
    Nginx -- "/api/auth/* & /api/rbac/*" --> Auth
    Nginx -- "/api/* & /ws/*" --> Backend
    Backend -- "POST http://auth:4000/internal/verify" --> Auth
    Auth <-->|"OAuth Hops 4 & 5 (Private Back-Channel)"| Google
    Auth <-->|"Parameterized SQL ($1)"| PG
    Backend <-->|"Prisma ORM"| PG
    Auth -- "Boot: GET /v1/secret/data/auth" --> Vault
    Backend -- "Boot: GET /v1/secret/data/backend" --> Vault
    Orch -- "Boot: GET /v1/secret/data/orchestrator" --> Vault
    VInit -- "Init, unseal, seed drawers, write policies & tokens" --> Vault
```

---

## 2. All 12 Routes of `services/auth/`

```mermaid
flowchart LR
    ROOT["syncspace-auth (:4000)\nsrc/app.js"]

    ROOT --> AUTH["routes/auth.js\n(Public via /api/auth/*)"]
    ROOT --> OAUTH["routes/oauth.js\n(Public via /api/auth/*)"]
    ROOT --> RBAC["routes/rbac.js\n(Public via /api/rbac/*)"]
    ROOT --> INT["routes/internal.js\n(Internal Docker ONLY!)"]
    ROOT --> SYS["routes/health.js\n(Docker Healthcheck)"]

    AUTH --> A1["POST /auth/register\nAJV schema + Argon2id + ADMIN bootstrap -> 201 / 409"]
    AUTH --> A2["POST /auth/login\nTiming shield + 15m JWT + 7d Strict cookie -> 200 / 401"]
    AUTH --> A3["POST /auth/refresh\nAtomic rotate SHA-256 cookie + new JWT -> 200 / 401"]
    AUTH --> A4["POST /auth/logout\nSET revoked_at = NOW() + clearCookie -> 200"]
    AUTH --> A5["GET /auth/me\n[authenticate] Live DB profile lookup -> 200 / 401"]

    OAUTH --> O1["GET /auth/google\nHop 1: set Lax oauth_state cookie + 302 Google"]
    OAUTH --> O2["GET /auth/google/callback\nHops 3-7: verify state, code, profile, DB, cookie -> 302 /home"]

    RBAC --> R1["GET /rbac/admin/users\n[authenticate, requireAdmin] List all users -> 200"]
    RBAC --> R2["PATCH /rbac/admin/users/:userId\n[authenticate, requireAdmin] Edit + anti-lockout -> 200"]
    RBAC --> R3["DELETE /rbac/admin/users/:userId\n[authenticate, requireAdmin] Cascade delete + anti-lockout -> 200"]

    INT --> I1["POST /internal/verify\nVerify HS256 JWT + LIVE auth.users lookup -> 200 / 401"]

    SYS --> S1["GET /health\nSELECT 1 DB ping -> 200 / 503"]
```

| Method & Fastify Path | External HTTPS URL | Guards | Purpose |
| :--- | :--- | :--- | :--- |
| `POST /auth/register` | `POST /api/auth/register` | Nginx `20r/m` + AJV | Create user (Argon2id hash, `ADMIN` if matches `ADMIN_BOOTSTRAP_EMAIL`) |
| `POST /auth/login` | `POST /api/auth/login` | Nginx `20r/m` + Dummy hash | Verify password, return 15m JWT + set 7d `Strict` refresh cookie |
| `POST /auth/refresh` | `POST /api/auth/refresh` | `refresh_token` cookie | Atomically revoke old hash, issue new 15m JWT + new 7d cookie |
| `POST /auth/logout` | `POST /api/auth/logout` | `refresh_token` cookie | Revoke token hash in DB + clear cookie |
| `GET /auth/me` | `GET /api/auth/me` | `authenticate` | Return current user from `auth.users` |
| `GET /auth/google` | `GET /api/auth/google` | `googleEnabled` (`503` if off) | Hop 1: generate `state`, set `Lax` cookie, `302` to Google |
| `GET /auth/google/callback` | `GET /api/auth/google/callback` | `timingSafeEqual(state)` | Hops 3–7: trade `code`, verify email, link/create user, set cookie, `302 /home` |
| `GET /rbac/admin/users` | `GET /api/rbac/admin/users` | `authenticate` + `requireAdmin` | List all users & roles (Admin only) |
| `PATCH /rbac/admin/users/:userId` | `PATCH /api/rbac/admin/users/:userId` | `authenticate` + `requireAdmin` | Update username, displayName, or `globalRole` (blocks self-demote & last-admin) |
| `DELETE /rbac/admin/users/:userId` | `DELETE /api/rbac/admin/users/:userId` | `authenticate` + `requireAdmin` | Delete user + cascade sessions (blocks self-delete & last-admin) |
| `POST /internal/verify` | **BLOCKED externally** | Docker `backend` network | Verify JWT signature + live `auth.users` check for `services/backend` |
| `GET /health` | **BLOCKED externally** | Container localhost | Docker healthcheck (`SELECT 1` against Postgres) |

---

## 3. Register, Argon2id Timing Shield & Dual-Token Login

```mermaid
sequenceDiagram
    participant C as Chrome / React
    participant N as Nginx (20r/m limit)
    participant A as syncspace-auth
    participant DB as Postgres (auth schema)

    Note over C,DB: REGISTER FLOW
    C->>N: POST /api/auth/register {username, email, password}
    N->>A: POST /auth/register
    A->>A: AJV strict validation (removeAdditional: false)
    A->>A: globalRole = (email === ADMIN_BOOTSTRAP_EMAIL) ? ADMIN : USER
    A->>A: hashPassword() -> Argon2id (64 MiB, timeCost 3, parallelism 4)
    A->>DB: INSERT INTO auth.users (...) RETURNING ...
    DB-->>A: Created row (or SQL 23505 duplicate -> 409 Conflict)
    A-->>C: 201 Created {user} (NEVER returns password_hash!)

    Note over C,DB: LOGIN FLOW
    C->>N: POST /api/auth/login {identifier, password}
    N->>A: POST /auth/login
    A->>DB: SELECT ... FROM auth.users WHERE username=$1 OR email=LOWER($1)
    DB-->>A: user row (or undefined / password_hash=NULL for Google-only user)
    alt user missing OR password_hash is NULL
        A->>A: verifyPassword(null, pw) -> runs DUMMY Argon2id hash (constant time!)
        A-->>C: 401 Invalid credentials (prevents timing user-enumeration!)
    else password matches Argon2id hash
        A->>A: fastify.jwt.sign({sub, username, email, role}, HS256, 15m)
        A->>A: raw = crypto.randomBytes(64).base64url -> hash = SHA-256(raw)
        A->>DB: INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at=7d)
        A-->>C: 200 OK {accessToken (RAM ONLY), user} + Set-Cookie: refresh_token=raw (HttpOnly; Secure; SameSite=Strict; Path=/api/auth)
    end
```

---

## 4. Refresh Rotation, F5 Session Restore & Logout

```mermaid
sequenceDiagram
    participant C as Chrome (RAM + Cookie Jar)
    participant A as syncspace-auth
    participant DB as Postgres (auth.refresh_tokens)

    Note over C,DB: F5 PAGE RELOAD OR 15-MIN JWT EXPIRY
    C->>A: POST /api/auth/refresh (Chrome auto-attaches Cookie: refresh_token=RAW_1)
    A->>A: hash1 = SHA-256(RAW_1)
    A->>DB: UPDATE auth.refresh_tokens SET revoked_at=NOW() WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at > NOW() RETURNING user_id
    alt 0 rows updated (expired, already used, or stolen replay!)
        A-->>C: 401 Invalid/expired + clearCookie(refresh_token)
    else 1 row atomically burned!
        A->>DB: SELECT id, username, email, display_name, global_role FROM auth.users WHERE id=$1
        A->>A: Mint NEW 15m HS256 Access JWT
        A->>A: Generate NEW 64-byte RAW_2 -> hash2 = SHA-256(RAW_2)
        A->>DB: INSERT INTO auth.refresh_tokens (user_id, hash2, +7d)
        A-->>C: 200 OK {newAccessToken, user} + Set-Cookie: refresh_token=RAW_2 (Strict)
    end

    Note over C,DB: LOGOUT
    C->>A: POST /api/auth/logout (Cookie: refresh_token=RAW_2)
    A->>DB: UPDATE auth.refresh_tokens SET revoked_at=NOW() WHERE token_hash=SHA-256(RAW_2)
    A-->>C: 200 {message: "Logged out"} + clearCookie(refresh_token, exact same options!)
```

### Cookie Security Matrix (Why `refresh_token` vs `oauth_state` Differ!)

| Cookie | `HttpOnly` | `Secure` | `Path` | `SameSite` | Why That Exact `SameSite`? |
| :--- | :---: | :---: | :--- | :---: | :--- |
| **`refresh_token`** | `true` | `true` (prod) | `/api/auth` | **`strict`** | Only ever sent by our own React SPA on same-site `POST /api/auth/refresh` & `/logout` — maximum CSRF defense! |
| **`oauth_state`** | `true` | `true` (prod) | `/api/auth` | **`lax`** | **MUST** survive Google's cross-site top-level `GET` redirect back to `/api/auth/google/callback` in Hop 3 (`strict` would strip it → `403`)! |

---

## 5. Microservice Verification (`POST /internal/verify`) — Zero Stale-JWT Gap

```mermaid
sequenceDiagram
    participant C as Chrome / React
    participant B as Dev 3: syncspace-backend (:3000)
    participant A as YOUR syncspace-auth (:4000)
    participant DB as Postgres (auth.users)

    C->>B: GET /api/rooms (Header: Authorization: Bearer <15m JWT>)
    B->>A: POST http://auth:4000/internal/verify (Authorization: Bearer <JWT>, body: "{}")
    A->>A: 1. fastify.jwt.verify(token) [checks HS256 signature & 15m expiry]
    alt Forged or expired JWT
        A-->>B: 401 {valid: false}
        B-->>C: 401 Unauthorized
    else Signature valid!
        A->>DB: 2. SELECT id, username, email, global_role FROM auth.users WHERE id = payload.sub
        alt User was deleted by Admin!
            DB-->>A: 0 rows
            A-->>B: 401 {valid: false, error: "User account no longer exists"}
            B-->>C: 401 Unauthorized (Instant lockout!)
        else User exists!
            DB-->>A: Fresh {id, username, email, global_role}
            A-->>B: 200 {valid: true, sub: user.id, username: user.username, email: user.email, globalRole: user.global_role}
            B->>B: UserProfileSyncService syncs public.users + RoomRoleGuard checks room permissions
            B-->>C: 200 OK (Renames & Admin demotions take effect IMMEDIATELY!)
        end
    end
```

---

## 6. Global RBAC Admin Guard Pipeline (`routes/rbac.js` + `hooks/auth.js`)

```mermaid
flowchart TD
    REQ["Request to /api/rbac/admin/users or /:userId"] --> G1["preHandler #1: fastify.authenticate\nrequest.jwtVerify() (HS256)"]
    G1 -- "Missing / Invalid / Expired" --> E401A["401 Invalid or expired access token"]
    G1 -- "Valid JWT" --> G2["preHandler #2: fastify.requireAdmin\nLIVE DB Query: SELECT global_role FROM auth.users WHERE id = request.user.sub"]
    G2 -- "User deleted" --> E401B["401 User account no longer exists"]
    G2 -- "global_role !== ADMIN" --> E403["403 Admin privileges required"]
    G2 -- "global_role === ADMIN" --> ACT{"Which Admin Action?"}

    ACT -- "GET /rbac/admin/users" --> LIST["SELECT all users ORDER BY created_at DESC -> 200"]
    ACT -- "PATCH /:userId" --> P1{"Self-demote?\nuserId === me && newRole === USER"}
    P1 -- "YES" --> E400A["400 Admins cannot demote themselves"]
    P1 -- "NO" --> P2{"Demoting an ADMIN\nwhen countAdmins <= 1?"}
    P2 -- "YES" --> E400B["400 Cannot demote last remaining admin"]
    P2 -- "NO" --> P3["UPDATE auth.users SET\nusername = COALESCE($1, username),\ndisplay_name = COALESCE($2, display_name),\nglobal_role = COALESCE($3, global_role)\n-> 200 (409 on duplicate username)"]

    ACT -- "DELETE /:userId" --> D1{"Self-delete?\nuserId === me"}
    D1 -- "YES" --> E400C["400 Admins cannot delete themselves"]
    D1 -- "NO" --> D2{"Deleting an ADMIN\nwhen countAdmins <= 1?"}
    D2 -- "YES" --> E400D["400 Cannot delete last remaining admin"]
    D2 -- "NO" --> D3["DELETE FROM auth.users WHERE id = $1\n(ON DELETE CASCADE wipes refresh_tokens & oauth_accounts!)\n-> 200 {deletedUserId}"]
```

---

## 7. Google OAuth 2.0 — ALL 7 HOPS (Every Secret, Cookie, URL & Defense!)

```mermaid
sequenceDiagram
    participant C as Alice's Chrome Browser
    participant A as YOUR syncspace-auth (:4000)
    participant G as Google OAuth2 / OIDC
    participant DB as Postgres (auth schema)

    Note over C,A: HOP 1 — START LOGIN (Public Browser Redirect)
    C->>A: GET https://localhost:8443/api/auth/google
    A->>A: Check googleEnabled (else 503)
    A->>A: state = crypto.randomBytes(32).base64url (e.g. "k9Xp2...")
    A-->>C: 302 Found + Set-Cookie: oauth_state=k9Xp2 (HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=300)
    Note right of A: Location: accounts.google.com/o/oauth2/v2/auth?client_id=GOOGLE_CLIENT_ID&redirect_uri=GOOGLE_REDIRECT_URI&response_type=code&scope=openid email profile&state=k9Xp2&prompt=select_account

    Note over C,G: HOP 2 — GOOGLE CONSENT (YOUR Server Is Asleep!)
    C->>G: Alice logs into Google & clicks Allow (Google password NEVER touches SyncSpace!)
    G->>G: Verifies redirect_uri matches Google Cloud Console whitelist -> creates 60s single-use code="4/0Af..."
    G-->>C: 302 Found -> Location: https://localhost:8443/api/auth/google/callback?code=4/0Af...&state=k9Xp2

    Note over C,A: HOP 3 — CALLBACK & LOGIN-CSRF GATE
    C->>A: GET /api/auth/google/callback?code=4/0Af...&state=k9Xp2 + Cookie: oauth_state=k9Xp2
    A->>A: clearCookie("oauth_state") IMMEDIATELY (one-time use!)
    A->>A: If ?error=... (Cancel clicked) -> 302 /signin?oauth_error=cancelled
    A->>A: safeStateEqual(query.state, cookie.oauth_state) using crypto.timingSafeEqual -> mismatch = 403!

    Note over A,G: HOP 4 — PRIVATE BACK-CHANNEL #1 (Chrome NEVER Sees CLIENT_SECRET or ya29!)
    A->>G: POST https://oauth2.googleapis.com/token (code + GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET + GOOGLE_REDIRECT_URI + grant_type=authorization_code)
    G-->>A: 200 OK { access_token: "ya29.a0Af..." } (Google's temp token — NOT our JWT!)

    Note over A,G: HOP 5 — PRIVATE BACK-CHANNEL #2 (Fetch Verified Identity)
    A->>G: GET https://openidconnect.googleapis.com/v1/userinfo (Authorization: Bearer ya29.a0Af...)
    G-->>A: 200 OK { sub: "109876...", email: "alice@gmail.com", email_verified: true, name: "Alice" }
    A->>A: Throw away ya29 token! Check email_verified === true (else 403 -> stops Account Takeover!)

    Note over A,DB: HOP 6 — 3-STEP POSTGRES ACCOUNT RESOLUTION (See Diagram 8!)
    A->>DB: 1) oauth_accounts by (google, sub) -> 2) users by email -> 3) create new user (password_hash=NULL)
    DB-->>A: Real SyncSpace userId (UUID)

    Note over C,A: HOP 7 — MINT SYNCSPACE SESSION & REDIRECT (ZERO Tokens in URL!)
    A->>DB: issueRefreshSession(): INSERT SHA-256(rawRefresh) into auth.refresh_tokens
    A-->>C: 302 Found + Set-Cookie: refresh_token=rawRefresh (HttpOnly; Secure; SameSite=Strict; Path=/api/auth) -> Location: https://localhost:8443/home
    C->>A: React boots on /home -> POST /api/auth/refresh (sends Strict cookie) -> gets 15m SyncSpace JWT!
```

### Quick Memory Trigger for the 3 Google Env Vars
- **`GOOGLE_CLIENT_ID`** *(Public App Username)* → Used in **Hop 1** (URL to Google) AND **Hop 4** (Token POST body).
- **`GOOGLE_CLIENT_SECRET`** *(Private App Password — encrypted in Vault!)* → Used **ONLY in Hop 4** (private server-to-server POST from Docker to Google — Chrome never sees it!).
- **`GOOGLE_REDIRECT_URI`** *(Whitelisted Return URL)* → `https://localhost:8443/api/auth/google/callback` — checked by Google in **Hop 2** and re-verified in **Hop 4**.

---

## 8. OAuth Hop 6 — The 3-Branch PostgreSQL Lookup Decision Tree

```mermaid
flowchart TD
    IN["Verified Google Profile from Hop 5:\ngoogleSub='109876...', email='alice@gmail.com', emailVerified=true"] --> Q1

    Q1["SQL #1 (ALWAYS FIRST — Immutable Google ID!):\nSELECT user_id FROM auth.oauth_accounts\nWHERE provider = 'google' AND provider_user_id = $1"]
    Q1 -- "FOUND (Returning Google User)" --> DONE["Return existing user_id!\n(Works even if user later changed email!)"]
    Q1 -- "NOT FOUND" --> Q2

    Q2["SQL #2 (First Google login — Existing Email?):\nSELECT id FROM auth.users WHERE email = $1"]
    Q2 -- "FOUND (Already registered with password!)" --> LINK["SQL #2b: Link Google to existing account\nINSERT INTO auth.oauth_accounts (user_id, 'google', sub, email)\nON CONFLICT (provider, provider_user_id) DO NOTHING"]
    LINK --> DONE
    Q2 -- "NOT FOUND (Brand-New User!)" --> NEW1

    NEW1["SQL #3a: pickUniqueUsername(db, email)\nClean prefix -> a-z0-9_ (max 24 chars)\nIf taken, append random 4 digits (e.g. alice_4821)"] --> NEW2
    NEW2["SQL #3b: Create Google-Only User\nINSERT INTO auth.users (username, email, password_hash=NULL, display_name, global_role)\n(global_role = ADMIN if email === ADMIN_BOOTSTRAP_EMAIL)"] --> NEW3
    NEW3["SQL #3c: Link OAuth Row\nINSERT INTO auth.oauth_accounts (newUserId, 'google', sub, email)\nON CONFLICT DO NOTHING"] --> DONE
```

---

## 9. HashiCorp Vault (`services/vault/`) — Complete Crypto, Boot & Process Tree

### 9A. How Vault Locks, Unlocks, Isolates Drawers & Audits Attacks

```mermaid
flowchart TB
    subgraph FILES["Your 3 Files in services/vault/ (~115 lines total)"]
        F1["config.hcl (11 lines)\n- storage 'file' -> /vault/file (Server Mode!)\n- listener tcp 0.0.0.0:8200 (tls_disable=true)\n- ui = false\n- disable_mlock = true (42 rootless Docker)"]
        F2["init.sh (73 lines, set -eu)\n1. Wait vault status (exit 0 or 2)\n2. 1st run: operator init (1 share/1 threshold) -> /vault/init/keys (umask 077)\n3. Every run: operator unseal UNSEAL_KEY -> export VAULT_TOKEN=ROOT_TOKEN\n4. Enable kv-v2 (secret/) + file audit log\n5. Keep or generate 256-bit JWT_SECRET & ORCH_TOKEN\n6. Write 3 isolated drawers\n7. Write 3 read-only policies + revoke old + create orphan 0400 tokens -> EXIT 0!"]
        F3["load-secrets.mjs (32 lines)\n1. Read /run/vault/token\n2. GET http://vault:8200/v1/$VAULT_SECRET_PATH\n3. spawn(cmd, args, { env: {...process.env, ...secrets} })"]
    end

    subgraph VOLS["Isolated Docker Volumes (NEVER shared across services!)"]
        VDATA[("vault_data -> /vault/file\nAES-256-GCM Encrypted Secrets\n+ Locked Keybox (/core/keyring)")]
        VINIT[("vault_init -> /vault/init/keys\nUNSEAL_KEY + ROOT_TOKEN\n(Mounted ONLY by short-lived vault-init!\nNO 24/7 vault-unseal container!)")]
        VLOG[("vault_logs -> /vault/logs/audit.log\nSecurity Camera: logs EVERY read & 403\n(Secrets HMAC-SHA256 hashed!)")]
        VT1[("vault_token_auth\nchown 1000:1000, chmod 0400\nMounted :ro ONLY by auth")]
        VT2[("vault_token_backend\nchown 1000:1000, chmod 0400\nMounted :ro ONLY by backend")]
        VT3[("vault_token_orchestrator\nchown 1000:1000, chmod 0400\nMounted :ro ONLY by orchestrator")]
    end

    subgraph VAULTBOX["syncspace-vault (:8200 on internal 'vault' network)"]
        RAM["Vault RAM (Wipes on restart -> Auto-Seals!)\nUNSEAL_KEY decrypts /core/keyring -> Master Key in RAM"]
        D1["Drawer: secret/data/auth\nPolicy 'auth': capabilities = ['read']\nJWT_SECRET, DATABASE_URL, ADMIN_BOOTSTRAP_EMAIL, GOOGLE_*"]
        D2["Drawer: secret/data/backend\nPolicy 'backend': capabilities = ['read']\nDATABASE_URL, ORCHESTRATOR_API_TOKEN (NO JWT_SECRET!)"]
        D3["Drawer: secret/data/orchestrator\nPolicy 'orchestrator': capabilities = ['read']\nORCHESTRATOR_API_TOKEN ONLY!"]
    end

    F1 --> VAULTBOX
    F2 --> VINIT
    VINIT -- "UNSEAL_KEY unlocks keyring" --> RAM
    RAM <--> VDATA
    VAULTBOX --> VLOG
    F2 --> VT1 & VT2 & VT3
    VT1 -- "X-Vault-Token (read ONLY auth)" --> D1
    VT2 -- "X-Vault-Token (read ONLY backend -> 403 on auth!)" --> D2
    VT3 -- "X-Vault-Token (read ONLY orch -> 403 on auth/backend!)" --> D3
```

### 9B. The `minishell` `fork` + `execve` Trick (`load-secrets.mjs`) — Why `docker inspect` & `docker exec env` Show ZERO Secrets!

```mermaid
flowchart TB
    BASE["Docker Container Base Env for syncspace-auth\nONLY: NODE_ENV=production, PORT=4000, VAULT_SECRET_PATH=secret/data/auth,\nVAULT_TOKEN_FILE=/run/vault/token, CORS_ORIGIN, COOKIE_PATH=/api/auth\n(ZERO JWT_SECRET! ZERO DATABASE_URL! ZERO GOOGLE_CLIENT_SECRET!)"]

    BASE --> INSPECT["docker inspect syncspace-auth\nReads Container Base Env -> ZERO SECRETS!"]
    BASE --> EXEC["docker compose exec auth env\nBranches from Base Env (NOT child process!) -> ZERO SECRETS!"]
    BASE --> PID1["PID 1: node /vault/load-secrets.mjs node src/server.js\n1. readFileSync('/run/vault/token')\n2. fetch('http://vault:8200/v1/secret/data/auth', { 'X-Vault-Token': token })\n3. Extracts body.data.data (KV v2 wraps secrets inside .data.data!)\n4. Logs ONLY count: '[vault] loaded 6 secrets' (NEVER values!)"]
    PID1 -- "child_process.spawn('node', ['src/server.js'],\n{ stdio: 'inherit', env: { ...process.env, ...secrets } })\nForwards SIGTERM & SIGINT + child exit code!" --> CHILD["Child PID: node src/server.js\nONLY this process's private RAM holds\nJWT_SECRET, DATABASE_URL & GOOGLE_CLIENT_SECRET!\nsrc/config.js reads process.env normally (zero Vault SDK lock-in!)"]
```

### Tiny Vault Details Easy to Forget Under Pressure
- **Why `/data/` in `secret/data/auth`?** KV v2 separates every drawer into `secret/data/<svc>` (secret values) and `secret/metadata/<svc>` (version history & destroy). CLI `vault kv put` adds `/data/` automatically, while HCL policies and HTTP `GET /v1/secret/data/auth` MUST write it explicitly.
- **Why `chown 1000:1000` + `chmod 0400`?** `services/auth/Dockerfile` runs as non-root `USER node` (UID `1000`). `0400` makes `/run/vault/token` read-only for `node` only, plus `:ro` mount in `docker-compose.yml`.
- **Why `DATABASE_URL="$DATABASE_URL"` (no `:-`) vs `GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}"` (with `:-`)?** `set -eu` crashes on unset variables! Mandatory `DATABASE_URL` MUST crash if missing; optional `ADMIN_BOOTSTRAP_EMAIL` & `GOOGLE_*` default to `""` cleanly.
- **Why `disable_mlock = true`?** 42's rootless Docker caps `RLIMIT_MEMLOCK`, causing `mlock()` to crash Vault with `ENOMEM`; disk storage stays AES-256-GCM encrypted and auto-seals on restart.
- **Why NO `vault-unseal` container?** Keeping a 24/7 loop container with `vault_init` mounted would expose both `UNSEAL_KEY` and `ROOT_TOKEN` in a live container; `make up` runs short-lived `vault-init` which unseals Vault and exits `0`.

---

## 10. PostgreSQL `auth` Schema (`001_init_auth_schema.sql`)

```mermaid
erDiagram
    AUTH_USERS {
        uuid id PK "DEFAULT gen_random_uuid()"
        varchar_64 username UK "NOT NULL"
        varchar_255 email UK "NOT NULL (lowercased)"
        text password_hash "Argon2id (NULL for Google-only)"
        varchar_100 display_name
        global_role global_role "ENUM(USER, ADMIN) DEFAULT USER"
        timestamptz created_at
        timestamptz updated_at
    }

    AUTH_REFRESH_TOKENS {
        uuid id PK
        uuid user_id FK "ON DELETE CASCADE"
        char_64 token_hash UK "SHA-256 hex of 64B random token"
        timestamptz expires_at "7 days"
        timestamptz revoked_at "NULL while active"
        timestamptz created_at
    }

    AUTH_OAUTH_ACCOUNTS {
        uuid id PK
        uuid user_id FK "ON DELETE CASCADE"
        varchar_32 provider "e.g. google"
        varchar_255 provider_user_id "Immutable Google sub (UNIQUE with provider)"
        varchar_255 email
        timestamptz created_at
    }

    AUTH_USERS ||--o{ AUTH_REFRESH_TOKENS : "has sessions (cascade delete)"
    AUTH_USERS ||--o{ AUTH_OAUTH_ACCOUNTS : "links providers (cascade delete)"
```

---

## Live 30-Second Evaluation Demo Commands

```bash
# 1. Prove ZERO secrets in Docker metadata or docker exec env
docker inspect syncspace-auth --format '{{json .Config.Env}}' | tr ',' '\n'
docker compose exec auth env

# 2. Prove PID 1 (load-secrets.mjs) -> Child (node src/server.js) + 0400 token
docker compose exec auth ps -o pid,ppid,user,args
docker compose exec auth ls -la /run/vault/token

# 3. LIVE LEAST-PRIVILEGE DEMO: backend tries to steal auth's JWT_SECRET -> HTTP 403!
docker compose exec backend node -e '
  import("node:fs").then(async ({ readFileSync }) => {
    const token = readFileSync("/run/vault/token", "utf8").trim();
    const res = await fetch("http://vault:8200/v1/secret/data/auth", {
      headers: { "X-Vault-Token": token },
    });
    console.log("HTTP STATUS:", res.status, await res.json());
  });
'

# 4. Show Vault's security camera caught the 403 attempt (with HMAC-hashed secrets)
docker compose exec vault sh -c 'tail -n 3 /vault/logs/audit.log'

# 5. Prove Vault auto-seals on restart (Sealed: true) & unseals cleanly via vault-init
docker compose restart vault
docker compose exec vault vault status || true
docker compose up -d vault-init
docker compose exec vault vault status
```
