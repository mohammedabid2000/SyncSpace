# Task 3: Refresh Sessions & Logout (Practice)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> **`[YOU ARE HERE] Task 3: Refresh Sessions & Logout (Practice)`** -> `Task 4: Dual-Layer RBAC` -> `Task 5: Google OAuth` -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **What You Will Build Today:**
> 1. Database table **`auth.refresh_tokens`** (storing ONLY SHA-256 hashes + `revoked_at` + `expires_at` + `ON DELETE CASCADE`).
> 2. Upgrade **`POST /auth/login`** so it mints BOTH your 15-minute Access JWT AND a 7-day `HttpOnly` Refresh Token cookie.
> 3. New **`POST /auth/refresh`** (atomic SQL row-locking rotation -> revokes Token #1, issues Token #2 + fresh 15-minute Access JWT).
> 4. New **`POST /auth/logout`** (sets `revoked_at = NOW()` in PostgreSQL + deletes the cookie from Chrome).
>
> **Cool Engineering Win:** Notice we create **ZERO brand-new files** in Task 3! Because your Task 1 & 2 architecture is so clean and modular, every single piece of Task 3 plugs directly into files you ALREADY built!

---

## High-Level View — Read This Map FIRST Before Touching Any File!

### 1. Your `services/auth/` Folder Tree (100% Clean Reuse!)

```text
services/auth/
├── Dockerfile                        [REUSED — UNCHANGED!]
├── .dockerignore                     [REUSED — UNCHANGED!]
├── package.json                      [REUSED & UPDATED]  + @fastify/cookie (ONLY 1 new package!)
└── src/
    ├── config.js                     [REUSED & UPDATED]  + cookieSecure, cookiePath, refreshTokenDays
    ├── db.js                         [REUSED — UNCHANGED!] Still runs 001_init_auth_schema.sql & fastify.db.query()
    ├── migrations/
    │   └── 001_init_auth_schema.sql  [REUSED & UPDATED]  + auth.refresh_tokens table & index
    ├── security/
    │   └── hashing.js                [REUSED & UPDATED]  + generateRefreshToken() & hashToken() (built-in node:crypto!)
    ├── hooks/
    │   └── auth.js                   [REUSED — UNCHANGED!] Still signs HS256 JWTs & runs fastify.authenticate!
    ├── routes/
    │   ├── health.js                 [REUSED — UNCHANGED!]
    │   ├── internal.js               [REUSED — UNCHANGED!]
    │   └── auth.js                   [REUSED & UPDATED]  /login sets cookie + NEW /auth/refresh & /auth/logout!
    ├── app.js                        [REUSED & UPDATED]  + fastify.decorate('config', config) & @fastify/cookie
    └── server.js                     [REUSED — UNCHANGED!]
```

---

### 2. Visual Call Map — What Calls What Across Your Whole Service Now

```mermaid
flowchart TD
    SRV["server.js :: start()\n[REUSED — UNCHANGED]"] --> CFG["config.js :: loadConfig()\n[UPDATED] + cookieSecure, cookiePath, refreshTokenDays"]
    SRV --> DB["db.js :: createDatabase()\n[REUSED — UNCHANGED]"]
    DB -->|"runs on startup"| SQL["001_init_auth_schema.sql\n[UPDATED] auth.users + auth.refresh_tokens"]
    SRV --> APP["app.js :: buildApp({ db, config })\n[UPDATED]"]

    APP -->|"fastify.decorate('config', config)"| CFGD["fastify.config\n[NEW DECORATOR]"]
    APP -->|"fastify.register(cookie)"| COOK["@fastify/cookie\n[NEW PLUGIN]\nAdds request.cookies & reply.setCookie()"]
    APP --> HOOK["hooks/auth.js :: authPlugin\n[REUSED — UNCHANGED]"]
    APP --> AUTH["routes/auth.js\n[UPDATED]\n/register, /login, /refresh, /logout, /me"]

    AUTH -->|"generateRefreshToken()\nhashToken()"| HASH["security/hashing.js\n[UPDATED] Argon2id + node:crypto SHA-256"]
    AUTH -->|"reads cookieSecure & cookiePath"| CFGD
    AUTH -->|"reads/sets/clears cookie"| COOK
    AUTH -->|"INSERT / atomic UPDATE"| DB
    AUTH -->|"fastify.jwt.sign()"| HOOK
```

---

### 3. Visual Lifecycle Map — Watch One User Session From Login -> Refresh -> Logout!

```mermaid
flowchart LR
    L["1. POST /auth/login\nValidates password"] -->|"issueRefreshSession()"| DB1["INSERT SHA-256(T1)\ninto auth.refresh_tokens\n+ Set-Cookie: T1 (HttpOnly)"]
    DB1 -->|"15 mins later,\nAccess JWT expires!"| R["2. POST /auth/refresh\nReads Cookie T1"]
    R -->|"Atomic SQL UPDATE:\nrevoked_at = NOW()\nWHERE hash=SHA256(T1)\nAND revoked_at IS NULL"| CHK{"Returned\n1 row?"}
    CHK -->|"0 rows\n(stolen/expired)"| E401["clearCookie + 401"]
    CHK -->|"1 row (user_id)\nT1 is NOW DEAD!"| DB2["issueRefreshSession()\nINSERT SHA-256(T2)\n+ Set-Cookie: T2\n+ New 15m JWT!"]
    DB2 -->|"User clicks Sign Out"| LO["3. POST /auth/logout\nReads Cookie T2"]
    LO --> DB3["UPDATE revoked_at = NOW()\nWHERE hash=SHA256(T2)\n+ clearCookie -> 200 OK"]
```

---

### 4. Master Function & Reuse Inventory (Task 3 Changes)

| File | Function / Addition | Input -> Output | Called By | Why It Exists |
| :--- | :--- | :--- | :--- | :--- |
| `001_init_auth_schema.sql` | Table `auth.refresh_tokens` | Stores `(id, user_id, token_hash UNIQUE, expires_at, revoked_at, created_at)` | `db.js -> initSchema()` on startup | Stateful session ledger so logout & rotation actually work! |
| `src/config.js` | `cookieSecure`, `cookiePath`, `refreshTokenDays` | Settings read from env with safe defaults | `app.js` -> `fastify.config` -> `routes/auth.js` | Lets local `http://localhost:4000` work today (`COOKIE_SECURE=false`) AND HTTPS Nginx work in Task 7 (`COOKIE_SECURE=true`)! |
| `src/security/hashing.js` | `generateRefreshToken()` | Nothing -> 86-char Base64URL string (512 bits random!) | `routes/auth.js -> issueRefreshSession()` | Cryptographically unguessable $2^{512}$ random token using Node's `crypto.randomBytes(64)`. |
| `src/security/hashing.js` | `hashToken(rawToken)` | Raw token string -> 64-char hex SHA-256 hash | `routes/auth.js` (`/login`, `/refresh`, `/logout`) | Ensures raw tokens NEVER touch PostgreSQL! |
| `src/app.js` | `fastify.decorate('config', config)` + `fastify.register(cookie)` | Adds `fastify.config`, `request.cookies`, `reply.setCookie()`, `reply.clearCookie()` | `server.js -> buildApp()` | Gives every route file clean cookie support & config access. |
| `src/routes/auth.js` | Helper `issueRefreshSession(...)` | Generates raw token -> saves SHA-256 hash in DB -> sets `HttpOnly` cookie | BOTH `/auth/login` AND `/auth/refresh` (zero duplicated code!) | Reuses the exact same session-creation logic cleanly in 1 place. |
| `src/routes/auth.js` | `POST /auth/refresh` | Cookie `refresh_token` -> `{ accessToken, tokenType, expiresIn, user }` + rotated cookie | Browser (every 15 min) / `curl` | Atomic rotation + fresh `global_role` lookup! |
| `src/routes/auth.js` | `POST /auth/logout` | Cookie `refresh_token` -> `{ message: 'Logged out' }` + clears cookie | Browser (`AppNav.jsx`) / `curl` | Real server-side revocation (`revoked_at = NOW()`). |

---

## Step 1 — Update `services/auth/package.json` `[REUSED from Task 1 & 2]`

> **Why:** We only add **ONE** official Fastify plugin: **`@fastify/cookie` (`^11.0.2`)** — the exact version built for Fastify v5!
> *(Why no package for SHA-256 or random bytes? Because `node:crypto` is ALREADY built directly into Node.js 22!)*

Update **`services/auth/package.json`**:

```json
{
  "name": "syncspace-auth",
  "version": "1.0.0",
  "description": "SyncSpace Identity, Access & Secrets microservice",
  "type": "module",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js"
  },
  "dependencies": {
    "@fastify/cookie": "^11.0.2",
    "@fastify/cors": "^10.0.1",
    "@fastify/jwt": "^9.0.4",
    "@fastify/swagger": "^9.9.5",
    "@fastify/swagger-ui": "^5.2.2",
    "argon2": "^0.41.1",
    "fastify": "5.2.1",
    "fastify-plugin": "^5.0.1",
    "pg": "^8.13.3"
  }
}
```

---

## Step 2 — Update `services/auth/src/migrations/001_init_auth_schema.sql` `[REUSED from Task 1]`

> **Why:** Adds your **`auth.refresh_tokens`** table inside your isolated `auth` schema!
> - **`IF NOT EXISTS`**: Safe on every restart — preserves all existing users in `auth.users`!
> - **`ON DELETE CASCADE`**: If an Admin deletes a user in Task 4, PostgreSQL **automatically deletes** all of that user's refresh tokens so no ghost sessions can survive!
> - **`token_hash CHAR(64) NOT NULL UNIQUE`**: A SHA-256 hex string is ALWAYS 64 hex chars. Making it `UNIQUE` automatically builds a fast B-tree index so `WHERE token_hash = $1` runs in microseconds!

Append this to the bottom of **`services/auth/src/migrations/001_init_auth_schema.sql`** (keep everything already in the file above it!):

```sql
-- Stateful refresh sessions table (owned 100% by services/auth)
-- Stores ONLY the SHA-256 hash of each refresh token — NEVER the raw secret!
CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Speeds up queries like "find/revoke all tokens belonging to user_id"
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
  ON auth.refresh_tokens (user_id);
```

---

## Step 3 — Update `services/auth/src/config.js` `[REUSED from Task 1 & 2]`

> **Why (2 Clever Production Catches Explained!):**
> 1. **`cookieSecure`**: Remember Theory Step 3! In production behind HTTPS Nginx (`https://localhost:8443`), `Secure` MUST be `true`. Today when testing locally with `curl http://localhost:4000`, `http://` won't send `Secure` cookies unless we set `COOKIE_SECURE=false` in local dev! So we read `process.env.COOKIE_SECURE` cleanly (`'true'` -> `true`, `'false'` -> `false`).
> 2. **`cookiePath`**: Think ahead to **Task 7 (Nginx)**! Locally the URL is `http://localhost:4000/auth/refresh`, but through Nginx the browser URL is `https://localhost:8443/api/auth/refresh`! If we hardcoded `path: '/auth'`, Chrome would NOT send the cookie to `/api/auth/refresh`! Making `cookiePath` configurable (`COOKIE_PATH`, defaulting to `'/'` locally, and `'/api/auth'` behind Nginx!) prevents a super sneaky bug!

Update **`services/auth/src/config.js`**:

```js
export function loadConfig() {
  // Server port (defaults to 4000 if PORT env var is missing)
  const port = Number(process.env.PORT ?? 4000);
  // PostgreSQL connection string from docker-compose.yml (Vault in Task 6!)
  const databaseUrl = process.env.DATABASE_URL;
  // Secret HMAC key used to sign/verify Access JWTs (Vault in Task 6!)
  const jwtSecret = process.env.JWT_SECRET;
  // 'development' locally, 'production' in deployment
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  // Fail fast if critical settings are missing or weak
  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }

  // Controls the cookie "Secure" flag (HTTPS-only):
  // - If COOKIE_SECURE is explicitly 'true' -> true
  // - If COOKIE_SECURE is explicitly 'false' -> false (for local http://localhost:4000 testing)
  // - Otherwise default to true in production, false in development
  const cookieSecure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : nodeEnv === 'production';

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin: process.env.CORS_ORIGIN ?? 'https://localhost:8443',
    cookieSecure,
    // Path scope for the refresh cookie ('/' works locally & behind Nginx; set '/api/auth' behind Nginx to narrow it!)
    cookiePath: process.env.COOKIE_PATH ?? '/',
    // Refresh session lifetime in days (7 days = 604,800 seconds)
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
  };
}
```

---

## Step 4 — Update `services/auth/src/security/hashing.js` `[REUSED from Task 2]`

> **Why:** All cryptographic helpers live in ONE clean file (`src/security/hashing.js`)!
> - **Keep** `hashPassword()` and `verifyPassword()` (Argon2id — for human passwords!).
> - **Add** `generateRefreshToken()` (512 bits of OS cryptographic randomness via `crypto.randomBytes(64)` -> encoded as clean URL-safe text) and `hashToken(rawToken)` (deterministic 64-char SHA-256 hex fingerprint for `auth.refresh_tokens`!).

Update **`services/auth/src/security/hashing.js`**:

```js
import crypto from 'node:crypto'; // Built into Node.js 22 — zero npm install needed!
import argon2 from 'argon2';

// Argon2id settings for HUMAN passwords (slow + 64 MiB RAM -> defeats GPU cracking)
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

// Generated once at startup for our Stopwatch Timing-Attack shield (Task 2)
const dummyHashPromise = argon2.hash(
  'syncspace-dummy-timing-shield-never-matched',
  ARGON2_OPTIONS,
);

// [REUSED from Task 2]: Hash a human password with Argon2id + auto random salt
export async function hashPassword(plainPassword) {
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

// [REUSED from Task 2]: Verify a human password against a stored Argon2id string
export async function verifyPassword(storedHash, plainPassword) {
  if (!storedHash) {
    const dummyHash = await dummyHashPromise;
    await argon2.verify(dummyHash, plainPassword);
    return false;
  }

  try {
    return await argon2.verify(storedHash, plainPassword);
  } catch {
    return false;
  }
}

// [NEW in Task 3]: Generate a 512-bit (64-byte) cryptographically random Refresh Token
// base64url produces clean characters (A-Z, a-z, 0-9, -, _) safe for HTTP cookies
export function generateRefreshToken() {
  return crypto.randomBytes(64).toString('base64url');
}

// [NEW in Task 3]: Hash a 512-bit Refresh Token into a 64-char hex SHA-256 string
// Safe because 2^512 entropy cannot be dictionary/GPU cracked, AND allows O(1) SQL index lookup!
export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
```

---

## Step 5 — Update `services/auth/src/app.js` `[REUSED from Task 1 & 2]`

> **Why:** Just 2 tiny additions inside `buildApp`:
> 1. **`fastify.decorate('config', config);`** — attaches `config` onto `fastify.config` (just like `fastify.db`!) so `routes/auth.js` can read `fastify.config.cookieSecure`, `cookiePath`, and `refreshTokenDays` cleanly!
> 2. **`await fastify.register(cookie);`** — loads `@fastify/cookie` **BEFORE** registering `authRoutes` (remember Task 2 Wiring Q2: register plugins BEFORE routes that use them!), giving every route `request.cookies`, `reply.setCookie()`, and `reply.clearCookie()`!

Update **`services/auth/src/app.js`**:

```js
import Fastify from 'fastify';
import cookie from '@fastify/cookie'; // [NEW in Task 3]: parses Cookie header & adds reply.setCookie()/clearCookie()
import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import authPlugin from './hooks/auth.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { internalRoutes } from './routes/internal.js';

export async function buildApp({ db, config, logger = true }) {
  const fastify = Fastify({
    logger,
    ajv: {
      customOptions: {
        removeAdditional: false, // Reject unknown extra JSON fields (stops Mass Assignment!)
      },
    },
  });

  // [REUSED from Task 1]: attach PostgreSQL pool onto fastify.db
  fastify.decorate('db', db);
  // [NEW in Task 3]: attach config onto fastify.config so routes can read cookie settings
  fastify.decorate('config', config);

  // [REUSED from Task 2]: allow Frontend origin AND credentials (REQUIRED for cookies across origins!)
  await fastify.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  // [NEW in Task 3]: register @fastify/cookie BEFORE routes that read/write cookies!
  await fastify.register(cookie);

  // [REUSED from Task 1 & 2]: Swagger OpenAPI docs + Bearer padlock at /docs
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'SyncSpace Auth Service API',
        description: 'Identity, Authentication, Dual-Layer RBAC & OAuth 2.0 Microservice',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
  });

  // [REUSED from Task 2]: register JWT + fastify.authenticate bouncer BEFORE routes!
  await fastify.register(authPlugin, { jwtSecret: config.jwtSecret });

  // Register all route groups
  await fastify.register(healthRoutes);
  await fastify.register(authRoutes);
  await fastify.register(internalRoutes);

  return fastify;
}
```

---

## Step 6 — Update `services/auth/src/routes/auth.js` `[REUSED from Task 2]`

> **Why & What Changed (Crystal-Clear Breakdown):**
> - **Cookie Constant & Helper (`REFRESH_COOKIE_NAME` + `getRefreshCookieOptions`):** One single source of truth for the cookie name (`'refresh_token'`) and its 4 shields (`httpOnly: true`, `secure`, `sameSite: 'lax'`, `path`) so `setCookie()` and `clearCookie()` ALWAYS match 100%!
> - **Reusable Helper (`issueRefreshSession`):** Used by BOTH `/auth/login` AND `/auth/refresh` (and later **Task 5: Google OAuth**!!). In 4 clean lines it generates a 512-bit random token, computes its SHA-256 hash, saves the hash into `auth.refresh_tokens` with a 7-day `expires_at`, and attaches the `HttpOnly` cookie onto `reply`!
> - **`POST /auth/login` (1 new line!):** Calls `await issueRefreshSession(fastify, reply, user.id)` right before returning `{ accessToken, user }`!
> - **`POST /auth/refresh` (NEW!):** Reads `request.cookies.refresh_token` -> hashes with SHA-256 -> runs our **single Atomic SQL `UPDATE ... WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW() RETURNING user_id`** (kills 2-tab race conditions & stolen replays!) -> loads fresh user from `auth.users` -> rotates by calling `issueRefreshSession()` for a brand-new Token #2 -> returns fresh 15-min Access JWT!
> - **`POST /auth/logout` (NEW!):** Reads `request.cookies.refresh_token` -> if present, sets `revoked_at = NOW()` in `auth.refresh_tokens` -> always calls `reply.clearCookie(...)` -> returns `200 OK`!

Update **`services/auth/src/routes/auth.js`**:

```js
import {
  hashPassword,
  verifyPassword,
  generateRefreshToken, // [NEW in Task 3]
  hashToken,            // [NEW in Task 3]
} from '../security/hashing.js';

// Single constant for the cookie name so login, refresh, and logout never mistype it
const REFRESH_COOKIE_NAME = 'refresh_token';

// [REUSED from Task 2]: Safe response shape (NEVER exposes password_hash!)
const publicUserSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    username: { type: 'string' },
    email: { type: 'string' },
    displayName: { type: ['string', 'null'] },
    globalRole: { type: 'string' },
    createdAt: { type: 'string' },
  },
};

// [REUSED from Task 2]: Convert SQL snake_case row -> camelCase JSON for Frontend
function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    globalRole: row.global_role,
    createdAt: row.created_at,
  };
}

// [NEW in Task 3]: Builds the 4 Cookie Security Shields from fastify.config
// Reused by BOTH setCookie() AND clearCookie() so attributes always match!
function getRefreshCookieOptions(config) {
  return {
    httpOnly: true,             // Shield 1: JavaScript (XSS) CANNOT read document.cookie!
    secure: config.cookieSecure, // Shield 2: HTTPS-only in production (false on local http://localhost:4000)
    sameSite: 'lax',            // Shield 3: Blocks cross-site POST CSRF, still allows Google OAuth GET redirects!
    path: config.cookiePath,    // Shield 4: Limits which URLs receive the cookie
  };
}

// [NEW in Task 3]: Reusable session creator — called by /login, /refresh, AND Task 5 Google OAuth!
async function issueRefreshSession(fastify, reply, userId) {
  // 1. Create a brand-new 512-bit random secret string (ONLY sent to the user's browser cookie)
  const rawRefreshToken = generateRefreshToken();

  // 2. Hash it with SHA-256 (ONLY this 64-char hash is saved in PostgreSQL!)
  const tokenHash = hashToken(rawRefreshToken);

  // 3. Calculate expiration date (now + 7 days in milliseconds)
  const maxAgeSeconds = fastify.config.refreshTokenDays * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);

  // 4. Save the hashed refresh token inside your isolated auth.refresh_tokens table
  await fastify.db.query(
    `INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt],
  );

  // 5. Tell Chrome to store the raw token inside its protected HttpOnly cookie jar
  reply.setCookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
    ...getRefreshCookieOptions(fastify.config), // Spread operator: copies all 4 shields into this object!
    maxAge: maxAgeSeconds,                      // Tells Chrome how many seconds to keep the cookie (7 days)
  });
}

export async function authRoutes(fastify) {
  // ---------------- 1. REGISTER [REUSED from Task 2] ----------------
  fastify.post(
    '/auth/register',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Create a new SyncSpace account',
        body: {
          type: 'object',
          required: ['username', 'email', 'password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
            email: { type: 'string', format: 'email', maxLength: 255 },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const username = request.body.username.trim();
      const email = request.body.email.trim().toLowerCase();
      const displayName = request.body.displayName?.trim() || username;

      const passwordHash = await hashPassword(request.body.password);

      try {
        const result = await fastify.db.query(
          `INSERT INTO auth.users (username, email, password_hash, display_name)
           VALUES ($1, $2, $3, $4)
           RETURNING id, username, email, display_name, global_role, created_at`,
          [username, email, passwordHash, displayName],
        );
        return reply.code(201).send({ user: toPublicUser(result.rows[0]) });
      } catch (err) {
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username or email already exists' });
        }
        throw err;
      }
    },
  );

  // ---------------- 2. LOGIN [UPDATED in Task 3: now also sets Refresh Cookie!] ----------------
  fastify.post(
    '/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Login with username or email, get 15m Access JWT + 7d HttpOnly Refresh Cookie',
        body: {
          type: 'object',
          required: ['password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 255 },
            email: { type: 'string', minLength: 1, maxLength: 255 },
            identifier: { type: 'string', minLength: 1, maxLength: 255 },
            password: { type: 'string', minLength: 1, maxLength: 128 },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              accessToken: { type: 'string' },
              tokenType: { type: 'string' },
              expiresIn: { type: 'number' },
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const rawLogin = (
        request.body.identifier ??
        request.body.username ??
        request.body.email ??
        ''
      ).trim();

      if (!rawLogin) {
        return reply.code(400).send({ error: 'Please provide username or email' });
      }

      const result = await fastify.db.query(
        `SELECT id, username, email, password_hash, display_name, global_role, created_at
         FROM auth.users
         WHERE username = $1 OR email = LOWER($1)
         LIMIT 1`,
        [rawLogin],
      );

      const user = result.rows[0];
      const isValid = await verifyPassword(user?.password_hash ?? null, request.body.password);

      if (!user || !isValid) {
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      // Sign 15-minute stateless Access JWT (lives in Frontend JS memory)
      const accessToken = fastify.jwt.sign({
        sub: user.id,
        username: user.username,
        role: user.global_role,
      });

      // [NEW in Task 3]: Create 7-day stateful Refresh Token (SHA-256 in DB + HttpOnly Cookie!)
      await issueRefreshSession(fastify, reply, user.id);

      return reply.code(200).send({
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: toPublicUser(user),
      });
    },
  );

  // ---------------- 3. REFRESH SESSION [NEW in Task 3!] ----------------
  fastify.post(
    '/auth/refresh',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Rotate HttpOnly refresh cookie and receive a fresh 15m Access JWT',
        response: {
          200: {
            type: 'object',
            properties: {
              accessToken: { type: 'string' },
              tokenType: { type: 'string' },
              expiresIn: { type: 'number' },
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      // 1. Read the raw refresh token automatically sent by Chrome in the Cookie header
      const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];
      if (!rawToken) {
        return reply.code(401).send({ error: 'Missing refresh token' });
      }

      // 2. Hash the incoming raw token with SHA-256 to match what we saved in auth.refresh_tokens
      const tokenHash = hashToken(rawToken);

      // 3. ATOMIC ROTATION QUERY (kills 2-tab race conditions & stolen replays in 1 SQL step!):
      //    PostgreSQL row-locks this row, marks revoked_at = NOW() ONLY if it is still active
      //    (revoked_at IS NULL) and not expired (expires_at > NOW()), and returns the owner's user_id.
      const revoked = await fastify.db.query(
        `UPDATE auth.refresh_tokens
         SET revoked_at = NOW()
         WHERE token_hash = $1
           AND revoked_at IS NULL
           AND expires_at > NOW()
         RETURNING user_id`,
        [tokenHash],
      );

      // If 0 rows matched -> token is fake, expired, or ALREADY revoked (stolen replay!)
      if (revoked.rows.length === 0) {
        // Clear the dead cookie from Chrome so it doesn't keep retrying a broken cookie
        reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions(fastify.config));
        return reply.code(401).send({ error: 'Invalid or expired refresh token' });
      }

      const userId = revoked.rows[0].user_id;

      // 4. Load the user's FRESH record from auth.users (picks up any recent ADMIN role changes!)
      const userResult = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at
         FROM auth.users
         WHERE id = $1`,
        [userId],
      );

      const user = userResult.rows[0];
      if (!user) {
        reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions(fastify.config));
        return reply.code(401).send({ error: 'User account no longer exists' });
      }

      // 5. Mint a fresh 15-minute Access JWT
      const accessToken = fastify.jwt.sign({
        sub: user.id,
        username: user.username,
        role: user.global_role,
      });

      // 6. Issue a BRAND-NEW Refresh Token (Token #2) + set fresh HttpOnly cookie!
      await issueRefreshSession(fastify, reply, user.id);

      return reply.code(200).send({
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: toPublicUser(user),
      });
    },
  );

  // ---------------- 4. LOGOUT [NEW in Task 3!] ----------------
  fastify.post(
    '/auth/logout',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Revoke current refresh session in DB and clear HttpOnly cookie',
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // 1. Read the current refresh cookie (if the user actually has one)
      const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];

      if (rawToken) {
        const tokenHash = hashToken(rawToken);

        // 2. Stamp revoked_at = NOW() in PostgreSQL (keeps audit trail instead of DELETE!)
        await fastify.db.query(
          `UPDATE auth.refresh_tokens
           SET revoked_at = NOW()
           WHERE token_hash = $1
             AND revoked_at IS NULL`,
          [tokenHash],
        );
      }

      // 3. Always instruct Chrome to delete the refresh_token cookie
      reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions(fastify.config));

      return reply.code(200).send({ message: 'Logged out' });
    },
  );

  // ---------------- 5. WHO AM I (/auth/me) [REUSED from Task 2] ----------------
  fastify.get(
    '/auth/me',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Return the currently authenticated user profile',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at
         FROM auth.users
         WHERE id = $1`,
        [request.user.sub],
      );

      const user = result.rows[0];
      if (!user) {
        return reply.code(401).send({ error: 'User account no longer exists' });
      }

      return reply.code(200).send({ user: toPublicUser(user) });
    },
  );
}
```

> **Quick JS Syntax Note (`...getRefreshCookieOptions(...)` on line 57):**  
> Those 3 dots (`...`) are called the **Spread Operator**! It simply copies every `key: value` pair out of `getRefreshCookieOptions(...)` (`httpOnly`, `secure`, `sameSite`, `path`) into the new object alongside `maxAge: maxAgeSeconds` — saves you from typing those 4 fields twice!

---

## Step 7 — Update `docker-compose.yml` & Rebuild `[REUSED from Task 1 & 2]`

Look at `docker-compose.yml` lines 265–271 inside your `auth:` block:
1. **Bonus fix caught during review:** Line 270 currently has `CORS_ORIGIN: http://localhost:8443` — fix `http://` -> **`https://localhost:8443`**!
2. Add `COOKIE_SECURE: "false"` (so local `curl http://localhost:4000` works today — we'll flip it to `"true"` behind HTTPS Nginx in Task 7!).

```yaml
    environment:
      NODE_ENV: development
      PORT: 4000
      DATABASE_URL: postgresql://${POSTGRES_USER:-postgres}:${POSTGRES_PASSWORD:-postgres}@postgres:5432/${POSTGRES_DB:-syncspace}
      JWT_SECRET: ${JWT_SECRET}
      CORS_ORIGIN: https://localhost:8443
      COOKIE_SECURE: "false"
      COOKIE_PATH: /
```

Now rebuild & verify startup cleanly:

```bash
docker compose config --quiet
docker compose up -d --build postgres auth
docker compose logs -f auth
```
*(Wait until you see Fastify listening on `0.0.0.0:4000`, then hit `Ctrl+C`.)*

Verify your new table was auto-created in your isolated `auth` schema:
```bash
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dt auth.*"'
# Expected: BOTH auth.users AND auth.refresh_tokens listed!
```

---

## Step 8 — 3 Live Hands-On Hack Labs! (Test, Break, Verify!)

### Lab A — Inspect Your Real `#HttpOnly_` Cookie & Prove Only the SHA-256 Hash Hits PostgreSQL!

```bash
# 1. Login as Alice AND tell curl to save the Set-Cookie header into /tmp/cookies.txt (-c)
curl -i -c /tmp/cookies.txt -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"SyncSpace123"}'

# 2. Look inside /tmp/cookies.txt!
#    Notice "#HttpOnly_localhost" AND the long 86-char raw refresh_token!
cat /tmp/cookies.txt

# 3. Now inspect PostgreSQL auth.refresh_tokens!
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT id, user_id, token_hash, revoked_at, expires_at FROM auth.refresh_tokens;"'
```
**What to notice:**
- Look at the `Set-Cookie` header from curl: `HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`!
- Compare the raw token inside `/tmp/cookies.txt` vs `token_hash` in PostgreSQL -> **100% DIFFERENT!** Only the 64-char SHA-256 fingerprint is stored in PostgreSQL!

---

### Lab B — HACK YOURSELF! (Steal Token #1, Rotate to Token #2, Replay Stolen Token #1!)

```bash
# 1. Pretend a hacker secretly copied Alice's cookie file BEFORE Alice refreshed!
cp /tmp/cookies.txt /tmp/stolen_cookies.txt

# 2. Now Alice's 15-min Access JWT expires -> Alice's browser calls POST /auth/refresh
#    (-b sends old cookie T1, -c saves the brand-new rotated cookie T2!)
curl -i -b /tmp/cookies.txt -c /tmp/cookies.txt -X POST http://localhost:4000/auth/refresh

# 3. Check PostgreSQL right now!
#    You will see TWO rows: Row #1 now has a REAL timestamp in revoked_at, Row #2 has revoked_at = NULL!
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT left(token_hash, 12) AS hash_prefix, revoked_at FROM auth.refresh_tokens ORDER BY created_at;"'

# 4. NOW BE THE HACKER! Try replaying the stolen Token #1 (/tmp/stolen_cookies.txt):
curl -i -b /tmp/stolen_cookies.txt -X POST http://localhost:4000/auth/refresh
```
**BOOM!! `HTTP/1.1 401 Unauthorized {"error":"Invalid or expired refresh token"}`!!**
Token #1 is dead forever, while Alice's rotated Token #2 (`/tmp/cookies.txt`) still works!

---

### Lab C — Real Server-Side Logout!

```bash
# 1. Save a backup of Alice's active Token #2 before logging out
cp /tmp/cookies.txt /tmp/before_logout.txt

# 2. Alice clicks "Sign Out" (POST /auth/logout):
curl -i -b /tmp/cookies.txt -c /tmp/cookies.txt -X POST http://localhost:4000/auth/logout
# Expected: 200 OK {"message":"Logged out"} + Set-Cookie clearing refresh_token!

# 3. Now try refreshing with the cookie copied BEFORE logout -> MUST FAIL WITH 401!
curl -i -b /tmp/before_logout.txt -X POST http://localhost:4000/auth/refresh
# Expected: 401 Unauthorized!

# 4. Clean up your temporary curl cookie files
rm -f /tmp/cookies.txt /tmp/stolen_cookies.txt /tmp/before_logout.txt
```

---

## Quick Post-Practice Wiring Check (4 Fast Questions — Answer Right Below!)

*(Fill these in after building & running Labs A–C, then tell me here so I can grade them before we start **Task 4: Dual-Layer RBAC — 2 Mandatory Points!**)*

1. **Why `COOKIE_PATH` Can't Be Hardcoded to `'/auth'`:** Locally our refresh URL is `http://localhost:4000/auth/refresh`, while behind Dev 5's Nginx it will be `https://localhost:8443/api/auth/refresh`. What happens in Chrome if the cookie had `path: '/auth'` once Nginx is in front?

answer:
you speed up when you explained that, I did never understand it at all. All of it

2. **Code Reuse (`issueRefreshSession`):** Inside `src/routes/auth.js`, we pulled 5 steps into one helper function `issueRefreshSession(fastify, reply, userId)`. Which **2 routes today** call it, and which **future task (Task 5)** will also reuse it?

answer:
it is called by '/auth/login' and '/auth/refresh' and will be called by google auth

3. **`app.js` Registration Order Again!** In `src/app.js`, why did we call `fastify.decorate('config', config)` and `await fastify.register(cookie)` **BEFORE** `await fastify.register(authRoutes)`?

answer:
routes are now useing both cookie and fastify.config, we must decorate config and register the cookie plugin before registering routes. otherwise for routes config and cookie will be undefined.

4. **Database Cascade Safety:** In `001_init_auth_schema.sql`, we wrote `user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE`. What happens in `auth.refresh_tokens` tomorrow when an `ADMIN` deletes a banned user from `auth.users`?

answer:
postgre will delete all refresh tokens that thier user_id belongs to the deleted user!


---

## Grading & Code Audit — Task 3 Wiring Check (`3.0 / 4` — PASSED!)

### Code Audit of Your `services/auth/` Files (1 Real Bug Caught!)
Everything in `hashing.js`, `config.js`, `app.js`, and `001_init_auth_schema.sql` is **spotless**! In **`services/auth/src/routes/auth.js`**, fix these 3 quick lines before committing:
1. **Real Bug (Line 292):** `return reply.code(200).send({ meassage: 'Logged out' });` -> spelling typo **`meassage`**! Because your `response.200` schema expects **`message`**, Fastify's Stage-4 serializer **strips `meassage` out** and sends an empty `{}`! Change to `message`.
2. **Minor Typo (Line 227):** `'Invalid or expired refersh token'` -> `'Invalid or expired refresh token'`.
3. **Minor Cleanup (Line 233):** `SELECT id, username, email, email, display_name...` -> remove the duplicate `email,`.

### Quiz Grading (`3.0 / 4`)

| Q# | Score | Verdict |
| :-: | :-: | :--- |
| **1** | **0.0 / 1** | **Totally my fault for rushing it!** Read **Deep Dive #1** right below — it slows `COOKIE_PATH` down step-by-step with a visual example so it clicks in 60 seconds. |
| **2** | **1.0 / 1** | **10/10!** `/auth/login`, `/auth/refresh`, and Task 5 Google OAuth! |
| **3** | **1.0 / 1** | **10/10!** Exact right reason: plugins & decorators (`config`, `cookie`) must exist *before* `authRoutes` registers, otherwise they are `undefined`. |
| **4** | **1.0 / 1** | **10/10!** PostgreSQL automatically cascades the deletion to every refresh token owned by that `user_id` — zero ghost sessions! |

---

## Deep Dive #1 — Slow-Motion Guide to `COOKIE_PATH` (Fixing Q1 Forever!)

When a server sets a cookie with `Path=/something`, Chrome follows **ONE dumb prefix rule**:

> **Chrome's Rule:** *"Before I attach this cookie to an HTTP request, does the **browser's URL path** start with `Path`? YES -> attach cookie. NO -> do NOT attach cookie!"*

Now watch what happens in **two different environments** if we hardcoded `Path=/auth`:

```mermaid
flowchart TD
    subgraph LOCAL["1. LOCAL TESTING (No Nginx — Direct to Fastify :4000)"]
        U1["Browser / curl URL:\nhttp://localhost:4000/auth/refresh"] --> C1{"Does '/auth/refresh'\nstart with '/auth'?"}
        C1 -->|"YES!"| OK1["Chrome ATTACHES cookie!\nWorks!"]
    end

    subgraph PROD["2. BEHIND DEV 5's NGINX (HTTPS :8443)"]
        U2["Browser URL:\nhttps://localhost:8443/api/auth/refresh"] --> C2{"Does '/api/auth/refresh'\nstart with '/auth'?"}
        C2 -->|"NO!! It starts with '/api/auth'!"| FAIL["Chrome STRIPS the cookie!\nFastify receives NO cookie -> 401 Missing refresh token!"]
    end
```

**Why did Nginx break it?** Because **Chrome ONLY sees `https://localhost:8443/api/auth/refresh`**! Chrome has **no idea** that Nginx later strips `/api` and forwards `/auth/refresh` to `auth:4000` behind the scenes!

**Our Clean Fix (`COOKIE_PATH` in `config.js`):**
- Locally on `http://localhost:4000`: set `COOKIE_PATH=/` (matches `/auth/refresh` AND `/auth/logout`).
- Behind Nginx on `https://localhost:8443`: set `COOKIE_PATH=/api/auth` -> Chrome attaches the cookie **ONLY** on `/api/auth/*` URLs (so it works behind Nginx AND stays hidden from `/api/rooms`, `/api/chat`, images, etc.)!

---

## Deep Dive #2 — Why Do We Need BOTH Refresh Tokens AND Access JWTs?

> **Your exact questions:**
> 1. *Why do we need BOTH Refresh Tokens and JWT? Why not ONLY a Refresh Token / Session Cookie?*
> 2. *When is each one used? Are cookies ONLY used to refresh the JWT?*
> 3. *Does Frontend keep calling `/auth/me` all the time? How does Frontend know when the JWT expired so it calls `/auth/refresh`?*

### Part A — Why NOT Use ONLY a Session Cookie (No JWT)?

First, be 100% honest: **in a small single-server monolith** (like a WordPress blog), using *ONLY* a database-backed session cookie (no JWT at all!) actually works fine!

**SO WHY DOES SYNCSPACE USE BOTH?** Because SyncSpace is a **Microservices + Real-Time WebSockets** system! Look at what happens in BOTH designs when **200 users** are active in rooms sending chat messages, friend updates, and Neko cursor clicks on **Dev 3's `services/backend`**:

```mermaid
flowchart TD
    subgraph ONLY_COOKIE["Design A: ONLY Session Cookie (NO JWT)"]
        B1["200 Users send 1,000 requests/sec\nto Dev 3 (services/backend)"] -->|"Backend can't read opaque cookie!\nMust call Auth + Postgres EVERY request!"| A1["services/auth + PostgreSQL\nHAMMERED with 1,000 DB queries/sec!\nAuth becomes a single bottleneck!"]
    end

    subgraph BOTH["Design B: BOTH — 15m Access JWT + 7d Refresh Cookie (SYNCSPACE!)"]
        B2["99.9% of requests (rooms, chat, clicks, /auth/me)\nCarry 15m Access JWT in Authorization header"] -->|"0.01ms pure HMAC math!\nZERO database queries!"| FAST["Fast, Stateless, Microservice-Friendly!\nDev 3 can even verify JWT locally using Vault key!"]
        B3["0.1% of requests (once every 15 min, page reload, logout)\nChrome auto-sends HttpOnly Refresh Cookie"] -->|"Hits auth.refresh_tokens in Postgres"| SAFE["Real Logout + Instant Revocation\n+ Stay logged in for 7 days!"]
    end
```

**In one unforgettable sentence for your 42 defense:**
> *"The **Access JWT** gives us **speed and stateless microservices scalability** on 99.9% of requests (zero DB queries per click/message), while the **HttpOnly Refresh Cookie** gives us **7-day persistence, XSS protection, and real server-side logout/revocation** on the remaining 0.1%!"*

---

### Part B — Exact Cheat Table: When Is Each Token & Endpoint Used?

**YES — you got it right:** the `HttpOnly` Refresh Cookie is **ONLY** ever used on **`POST /auth/refresh`** and **`POST /auth/logout`**! It is NEVER used to load rooms, send messages, or call `/auth/me`.

| Situation in Alice's Browser | What Yasser's Frontend Calls | Which Token Travels? | Why? |
| :--- | :--- | :--- | :--- |
| **1. Alice creates an account** | `POST /api/auth/register` | *(None yet)* | Creates row in `auth.users` with Argon2id hash. |
| **2. Alice logs in** | `POST /api/auth/login` | *(Sends password)* -> Receives **Access JWT** (in JSON -> React RAM) + **Refresh Cookie** (`Set-Cookie` -> Chrome Cookie Jar) | Starts her session! |
| **3. Normal app usage** (create room, chat, friends, grant controller) | `POST /api/rooms`, WebSocket, `GET /api/friends`, etc. | **Access JWT ONLY** (`Authorization: Bearer <jwt>`) | Fast stateless verification on every request! |
| **4. Opening Profile / refreshing user data** | `GET /api/auth/me` | **Access JWT ONLY** (`Authorization: Bearer <jwt>`) | **NOT spammed!** Only called when UI needs fresh profile info (e.g., Settings page or checking updated role). |
| **5. Alice hits F5 (page reload) OR opens SyncSpace tomorrow** | `POST /api/auth/refresh` *(called ONCE on app boot!)* | **Refresh Cookie ONLY** (Chrome sends it automatically!) | Reloading wipes React JS RAM (Access JWT is gone!), so React silently asks `/auth/refresh` for a fresh Access JWT + user object! |
| **6. Minute 15:01 — Access JWT expires mid-session!** | `POST /api/auth/refresh` *(automatic silent retry!)* | **Refresh Cookie ONLY** | Swaps expired JWT for a brand-new 15-min Access JWT + rotates cookie T1 -> T2! |
| **7. Alice clicks "Sign Out"** | `POST /api/auth/logout` | **Refresh Cookie ONLY** | Sets `revoked_at = NOW()` in DB + clears Chrome's cookie + React sets `accessToken = null` in RAM! |

---

### Part C — How Does Yasser's Frontend Know the JWT Expired?! (The "401 Auto-Retry" Pattern)

Frontend does **NOT** spam `/auth/me` in a loop! Watch what ACTUALLY happens inside Yasser's React app at **Minute 15:01**:

```mermaid
flowchart TD
    CLICK["Minute 15:01: Alice clicks 'Create Room'\nReact calls POST /api/rooms with expired Access JWT"] --> R1["Backend / Auth verifies JWT\nSees exp < NOW() -> replies 401 Unauthorized!"]
    R1 --> INTERCEPT["Yasser's shared apiFetch() helper catches 401!\n(Does NOT show an error to Alice yet!)"]
    INTERCEPT --> REF["apiFetch() silently calls POST /api/auth/refresh\n(Chrome auto-sends HttpOnly Refresh Cookie!)"]
    REF --> CHK{"Did /auth/refresh\nreturn 200 OK?"}
    CHK -->|"YES! Fresh Access JWT T2\n+ rotated Refresh Cookie!"| RETRY["Save new Access JWT in React RAM\nAUTOMATICALLY RETRY POST /api/rooms -> 201 Created!\nAlice never even noticed!"]
    CHK -->|"NO! (401 — cookie expired\nor logged out!)"| LOGIN["Clear React state\nRedirect Alice to /signin!"]
```

**Look how smooth that is:**
1. **Does Frontend keep calling `/auth/me`?** **NO!** Only on demand (like loading a Profile page).
2. **What happens on `F5` (page reload)?** React RAM is cleared, so React calls **`POST /api/auth/refresh` ONCE** when the page loads — if Alice has a valid cookie, she stays logged in seamlessly!
3. **How does Frontend know the JWT expired at minute 15:01?** The server rejects the next API call with **`401 Unauthorized`**, and Frontend's wrapper catches that `401`, silently calls **`POST /api/auth/refresh`**, stores the new Access JWT in RAM, and retries Alice's original click automatically! *(Optionally, Frontend can also refresh proactively at minute 14 since `/login` tells it `expiresIn: 900` seconds.)*


---

## Grading & Code Audit — Task 3 Wiring Check (`3.0 / 4` — PASSED!)

### Code Audit of Your `services/auth/` Files (1 Real Bug Caught!)
Everything in `hashing.js`, `config.js`, `app.js`, and `001_init_auth_schema.sql` is **spotless**! In **`services/auth/src/routes/auth.js`**, fix these 3 quick lines before committing:
1. **Real Bug (Line 292):** `return reply.code(200).send({ meassage: 'Logged out' });` -> spelling typo **`meassage`**! Because your `response.200` schema expects **`message`**, Fastify's Stage-4 serializer **strips `meassage` out** and sends an empty `{}`! Change to `message`.
2. **Minor Typo (Line 227):** `'Invalid or expired refersh token'` -> `'Invalid or expired refresh token'`.
3. **Minor Cleanup (Line 233):** `SELECT id, username, email, email, display_name...` -> remove the duplicate `email,`.

### Quiz Grading (`3.0 / 4`)

| Q# | Score | Verdict |
| :-: | :-: | :--- |
| **1** | **0.0 / 1** | **Totally my fault for rushing it!** Read **Deep Dive #1** right below — it slows `COOKIE_PATH` down step-by-step with a visual example so it clicks in 60 seconds. |
| **2** | **1.0 / 1** | **10/10!** `/auth/login`, `/auth/refresh`, and Task 5 Google OAuth! |
| **3** | **1.0 / 1** | **10/10!** Exact right reason: plugins & decorators (`config`, `cookie`) must exist *before* `authRoutes` registers, otherwise they are `undefined`. |
| **4** | **1.0 / 1** | **10/10!** PostgreSQL automatically cascades the deletion to every refresh token owned by that `user_id` — zero ghost sessions! |

---

## Deep Dive #1 — Slow-Motion Guide to `COOKIE_PATH` (Fixing Q1 Forever!)

When a server sets a cookie with `Path=/something`, Chrome follows **ONE dumb prefix rule**:

> **Chrome's Rule:** *"Before I attach this cookie to an HTTP request, does the **browser's URL path** start with `Path`? YES -> attach cookie. NO -> do NOT attach cookie!"*

Now watch what happens in **two different environments** if we hardcoded `Path=/auth`:

```mermaid
flowchart TD
    subgraph LOCAL["1. LOCAL TESTING (No Nginx — Direct to Fastify :4000)"]
        U1["Browser / curl URL:\nhttp://localhost:4000/auth/refresh"] --> C1{"Does '/auth/refresh'\nstart with '/auth'?"}
        C1 -->|"YES!"| OK1["Chrome ATTACHES cookie!\nWorks!"]
    end

    subgraph PROD["2. BEHIND DEV 5's NGINX (HTTPS :8443)"]
        U2["Browser URL:\nhttps://localhost:8443/api/auth/refresh"] --> C2{"Does '/api/auth/refresh'\nstart with '/auth'?"}
        C2 -->|"NO!! It starts with '/api/auth'!"| FAIL["Chrome STRIPS the cookie!\nFastify receives NO cookie -> 401 Missing refresh token!"]
    end
```

**Why did Nginx break it?** Because **Chrome ONLY sees `https://localhost:8443/api/auth/refresh`**! Chrome has **no idea** that Nginx later strips `/api` and forwards `/auth/refresh` to `auth:4000` behind the scenes!

**Our Clean Fix (`COOKIE_PATH` in `config.js`):**
- Locally on `http://localhost:4000`: set `COOKIE_PATH=/` (matches `/auth/refresh` AND `/auth/logout`).
- Behind Nginx on `https://localhost:8443`: set `COOKIE_PATH=/api/auth` -> Chrome attaches the cookie **ONLY** on `/api/auth/*` URLs (so it works behind Nginx AND stays hidden from `/api/rooms`, `/api/chat`, images, etc.)!

---

## Deep Dive #2 — Why Do We Need BOTH Refresh Tokens AND Access JWTs?

> **Your exact questions:**
> 1. *Why do we need BOTH Refresh Tokens and JWT? Why not ONLY a Refresh Token / Session Cookie?*
> 2. *When is each one used? Are cookies ONLY used to refresh the JWT?*
> 3. *Does Frontend keep calling `/auth/me` all the time? How does Frontend know when the JWT expired so it calls `/auth/refresh`?*

### Part A — Why NOT Use ONLY a Session Cookie (No JWT)?

First, be 100% honest: **in a small single-server monolith** (like a WordPress blog), using *ONLY* a database-backed session cookie (no JWT at all!) actually works fine!

**SO WHY DOES SYNCSPACE USE BOTH?** Because SyncSpace is a **Microservices + Real-Time WebSockets** system! Look at what happens in BOTH designs when **200 users** are active in rooms sending chat messages, friend updates, and Neko cursor clicks on **Dev 3's `services/backend`**:

```mermaid
flowchart TD
    subgraph ONLY_COOKIE["Design A: ONLY Session Cookie (NO JWT)"]
        B1["200 Users send 1,000 requests/sec\nto Dev 3 (services/backend)"] -->|"Backend can't read opaque cookie!\nMust call Auth + Postgres EVERY request!"| A1["services/auth + PostgreSQL\nHAMMERED with 1,000 DB queries/sec!\nAuth becomes a single bottleneck!"]
    end

    subgraph BOTH["Design B: BOTH — 15m Access JWT + 7d Refresh Cookie (SYNCSPACE!)"]
        B2["99.9% of requests (rooms, chat, clicks, /auth/me)\nCarry 15m Access JWT in Authorization header"] -->|"0.01ms pure HMAC math!\nZERO database queries!"| FAST["Fast, Stateless, Microservice-Friendly!\nDev 3 can even verify JWT locally using Vault key!"]
        B3["0.1% of requests (once every 15 min, page reload, logout)\nChrome auto-sends HttpOnly Refresh Cookie"] -->|"Hits auth.refresh_tokens in Postgres"| SAFE["Real Logout + Instant Revocation\n+ Stay logged in for 7 days!"]
    end
```

**In one unforgettable sentence for your 42 defense:**
> *"The **Access JWT** gives us **speed and stateless microservices scalability** on 99.9% of requests (zero DB queries per click/message), while the **HttpOnly Refresh Cookie** gives us **7-day persistence, XSS protection, and real server-side logout/revocation** on the remaining 0.1%!"*

---

### Part B — Exact Cheat Table: When Is Each Token & Endpoint Used?

**YES — you got it right:** the `HttpOnly` Refresh Cookie is **ONLY** ever used on **`POST /auth/refresh`** and **`POST /auth/logout`**! It is NEVER used to load rooms, send messages, or call `/auth/me`.

| Situation in Alice's Browser | What Yasser's Frontend Calls | Which Token Travels? | Why? |
| :--- | :--- | :--- | :--- |
| **1. Alice creates an account** | `POST /api/auth/register` | *(None yet)* | Creates row in `auth.users` with Argon2id hash. |
| **2. Alice logs in** | `POST /api/auth/login` | *(Sends password)* -> Receives **Access JWT** (in JSON -> React RAM) + **Refresh Cookie** (`Set-Cookie` -> Chrome Cookie Jar) | Starts her session! |
| **3. Normal app usage** (create room, chat, friends, grant controller) | `POST /api/rooms`, WebSocket, `GET /api/friends`, etc. | **Access JWT ONLY** (`Authorization: Bearer <jwt>`) | Fast stateless verification on every request! |
| **4. Opening Profile / refreshing user data** | `GET /api/auth/me` | **Access JWT ONLY** (`Authorization: Bearer <jwt>`) | **NOT spammed!** Only called when UI needs fresh profile info (e.g., Settings page or checking updated role). |
| **5. Alice hits F5 (page reload) OR opens SyncSpace tomorrow** | `POST /api/auth/refresh` *(called ONCE on app boot!)* | **Refresh Cookie ONLY** (Chrome sends it automatically!) | Reloading wipes React JS RAM (Access JWT is gone!), so React silently asks `/auth/refresh` for a fresh Access JWT + user object! |
| **6. Minute 15:01 — Access JWT expires mid-session!** | `POST /api/auth/refresh` *(automatic silent retry!)* | **Refresh Cookie ONLY** | Swaps expired JWT for a brand-new 15-min Access JWT + rotates cookie T1 -> T2! |
| **7. Alice clicks "Sign Out"** | `POST /api/auth/logout` | **Refresh Cookie ONLY** | Sets `revoked_at = NOW()` in DB + clears Chrome's cookie + React sets `accessToken = null` in RAM! |

---

### Part C — How Does Yasser's Frontend Know the JWT Expired?! (The "401 Auto-Retry" Pattern)

Frontend does **NOT** spam `/auth/me` in a loop! Watch what ACTUALLY happens inside Yasser's React app at **Minute 15:01**:

```mermaid
flowchart TD
    CLICK["Minute 15:01: Alice clicks 'Create Room'\nReact calls POST /api/rooms with expired Access JWT"] --> R1["Backend / Auth verifies JWT\nSees exp < NOW() -> replies 401 Unauthorized!"]
    R1 --> INTERCEPT["Yasser's shared apiFetch() helper catches 401!\n(Does NOT show an error to Alice yet!)"]
    INTERCEPT --> REF["apiFetch() silently calls POST /api/auth/refresh\n(Chrome auto-sends HttpOnly Refresh Cookie!)"]
    REF --> CHK{"Did /auth/refresh\nreturn 200 OK?"}
    CHK -->|"YES! Fresh Access JWT T2\n+ rotated Refresh Cookie!"| RETRY["Save new Access JWT in React RAM\nAUTOMATICALLY RETRY POST /api/rooms -> 201 Created!\nAlice never even noticed!"]
    CHK -->|"NO! (401 — cookie expired\nor logged out!)"| LOGIN["Clear React state\nRedirect Alice to /signin!"]
```

**Look how smooth that is:**
1. **Does Frontend keep calling `/auth/me`?** **NO!** Only on demand (like loading a Profile page).
2. **What happens on `F5` (page reload)?** React RAM is cleared, so React calls **`POST /api/auth/refresh` ONCE** when the page loads — if Alice has a valid cookie, she stays logged in seamlessly!
3. **How does Frontend know the JWT expired at minute 15:01?** The server rejects the next API call with **`401 Unauthorized`**, and Frontend's wrapper catches that `401`, silently calls **`POST /api/auth/refresh`**, stores the new Access JWT in RAM, and retries Alice's original click automatically! *(Optionally, Frontend can also refresh proactively at minute 14 since `/login` tells it `expiresIn: 900` seconds.)*
