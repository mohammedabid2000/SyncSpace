# Task 2: Passwords, Register, Login & JWT (Practice)

> **What You Will Build Today:** Real user registration (**Argon2id** hashing), login (**username OR email** -> 15-minute signed **HS256 JWT**), protected profile (`GET /auth/me`), and Dev 3's private verification endpoint (`POST /internal/verify`) — **unblocking BOTH Yasser (Frontend) and aelbouss (Backend)!**  
> **3 Live Labs Included:**
> - **Lab A:** Prove random salts live in PostgreSQL (same password -> 2 totally different `$argon2id$...` hashes!).
> - **Lab B (Hack Yourself!):** Decode your real JWT, forge `"role": "USER"` -> `"role": "ADMIN"`, fire it at `GET /auth/me`, and watch Fastify bust the forgery with **`401 Unauthorized`**!
> - **Lab C:** Test Mass Assignment rejection (`400`), Login Enumeration shield (`401`), Dev 3's `/internal/verify`, and the clickable padlock inside Swagger `/docs`!

---

## High-Level View — Read This Map FIRST Before Touching Any File!

### 1. Your Updated `services/auth/` Folder Tree (What's NEW vs. REUSED from Task 1)

Run this one command from the repository root to create the 2 new folders (`security/` and `hooks/`):

```bash
mkdir -p services/auth/src/security services/auth/src/hooks
```

Now look at how cleanly Task 2 plugs into Task 1:

```text
services/auth/
├── Dockerfile                        [REUSED — UNCHANGED!]
├── .dockerignore                     [REUSED — UNCHANGED!]
├── package.json                      [REUSED & UPDATED]  + argon2, @fastify/jwt, @fastify/cors, fastify-plugin
└── src/
    ├── config.js                     [REUSED & UPDATED]  + jwtSecret (from JWT_SECRET env var)
    ├── db.js                         [REUSED — UNCHANGED!] Every route calls fastify.db.query(sql, [params])
    ├── migrations/
    │   └── 001_init_auth_schema.sql  [REUSED — UNCHANGED!] auth.users already has all columns we need!
    ├── security/
    │   └── hashing.js                [NEW!] hashPassword(), verifyPassword() + dummy timing shield
    ├── hooks/
    │   └── auth.js                   [NEW!] Registers @fastify/jwt (HS256, 15m) + fastify.authenticate bouncer
    ├── routes/
    │   ├── health.js                 [REUSED — UNCHANGED!] GET /health
    │   ├── auth.js                   [NEW!] POST /auth/register, POST /auth/login, GET /auth/me
    │   └── internal.js               [NEW!] POST /internal/verify (for Dev 3's Backend!)
    ├── app.js                        [REUSED & UPDATED]  Registers CORS + authPlugin + authRoutes + internalRoutes
    └── server.js                     [REUSED & UPDATED]  Passes config into buildApp({ db, config })
```

---

### 2. Visual Call Map — What Calls What Inside `services/auth`

```mermaid
flowchart TD
    SRV["server.js :: start()\n[REUSED] Entry point"] --> CFG["config.js :: loadConfig()\n[REUSED] + jwtSecret"]
    SRV --> DB["db.js :: createDatabase()\n[REUSED — UNCHANGED]"]
    SRV --> APP["app.js :: buildApp({ db, config })\n[REUSED] Server assembly factory"]

    APP --> CORS["@fastify/cors\n[NEW] Lets Yasser's UI call API"]
    APP --> HOOK["hooks/auth.js :: authPlugin\n[NEW] @fastify/jwt + fastify.authenticate"]
    APP --> HLT["routes/health.js\n[REUSED] GET /health"]
    APP --> AUTH["routes/auth.js\n[NEW] /register, /login, /me"]
    APP --> INT["routes/internal.js\n[NEW] /internal/verify"]

    AUTH -->|"hashes & verifies\npasswords"| HASH["security/hashing.js\n[NEW] Argon2id + dummy hash"]
    AUTH -->|"SQL $1 queries"| DB
    AUTH -->|"signs JWT / checks\npreHandler bouncer"| HOOK
    INT -->|"fastify.jwt.verify()"| HOOK
```

---

### 3. Request Flow Map — Watch All 4 New Endpoints at a Glance!

```mermaid
flowchart LR
    R1["POST /auth/register"] -->|"1. JSON Schema checks fields"| R1B["hashPassword() -> INSERT auth.users -> 201"]
    R2["POST /auth/login"] -->|"1. SELECT by username OR email"| R2B["verifyPassword() -> fastify.jwt.sign() -> 200"]
    R3["GET /auth/me"] -->|"1. preHandler: fastify.authenticate"| R3B["SELECT fresh user by request.user.sub -> 200"]
    R4["POST /internal/verify\n(Dev 3 Backend only)"] -->|"1. fastify.jwt.verify(token)"| R4B["Returns { valid, userId, username, globalRole }"]
```

---

### 4. Master Function & Reuse Inventory

| File | Function / Export | Input -> Output | Called By | Reuses From Task 1 |
| :--- | :--- | :--- | :--- | :--- |
| `src/security/hashing.js` | `hashPassword(plain)` | Plain string -> `$argon2id$...` string | `routes/auth.js` (`/register`) | *(pure crypto helper)* |
| `src/security/hashing.js` | `verifyPassword(storedHash, plain)` | Stored hash (or `null`) + typed pwd -> `true`/`false` *(runs dummy hash if `null`!)* | `routes/auth.js` (`/login`) | *(pure crypto helper)* |
| `src/hooks/auth.js` | `authPlugin(fastify, opts)` *(wrapped in `fp`)* | Registers `@fastify/jwt` (`HS256`, `15m`) & decorates `fastify.authenticate` | `app.js` via `fastify.register` | `config.jwtSecret` |
| `src/routes/auth.js` | `authRoutes(fastify)` | Registers `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | `app.js` via `fastify.register` | `fastify.db.query()`, `auth.users`, `fastify.authenticate` |
| `src/routes/internal.js` | `internalRoutes(fastify)` | Registers `POST /internal/verify` | `app.js` via `fastify.register` | `fastify.jwt.verify()` |

---

## Step 1 — Update `services/auth/package.json` `[REUSED from Task 1]`

> **Role in the Big Picture:** Adds the 4 packages Task 2 needs:
> - `argon2` — OWASP #1 memory-hard password hashing
> - `@fastify/jwt` — signs & verifies HS256 JWT wristbands
> - `@fastify/cors` — allows Yasser's React browser app to call your API
> - `fastify-plugin` — unlocks plugin scope so `fastify.authenticate` & `fastify.jwt` are visible inside ALL route files!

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

## Step 2 — Update `services/auth/src/config.js` `[REUSED from Task 1]`

> **Role in the Big Picture:** Same fail-fast pattern you built in Task 1 — now also loads **`JWT_SECRET`** (and `CORS_ORIGIN` for Yasser's browser). Crashes immediately if `JWT_SECRET` is missing or dangerously short (< 32 chars, blocking the weak-secret GPU attack from Theory Step 5!).

Update **`services/auth/src/config.js`**:

```js
export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;
  const jwtSecret = process.env.JWT_SECRET;

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin: process.env.CORS_ORIGIN ?? 'https://localhost:8443',
  };
}
```

---

## Step 3 — Create `services/auth/src/security/hashing.js` `[NEW!]`

> **Role in the Big Picture:** Your password vault module.
> - Called by `routes/auth.js` during `/register` (`hashPassword`) and `/login` (`verifyPassword`).
> - Pre-generates ONE valid `dummyHashPromise` at startup so when a hacker tries a fake email, `verifyPassword(null, typed)` STILL runs Argon2id (~55 ms) — completely blinding the stopwatch timing attack!

Create **`services/auth/src/security/hashing.js`**:

```js
import argon2 from 'argon2';

// Argon2id settings: 64 MiB RAM (65536 KiB), 3 passes — destroys GPU cracking
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

// Generated once at startup for our Stopwatch Timing-Attack shield (Theory Step 4)
const dummyHashPromise = argon2.hash(
  'syncspace-dummy-timing-shield-never-matched',
  ARGON2_OPTIONS,
);

export async function hashPassword(plainPassword) {
  // Auto-generates a 16-byte random salt and embeds it inside the returned string
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

export async function verifyPassword(storedHash, plainPassword) {
  // User doesn't exist (or OAuth-only user with null password_hash):
  // Still run Argon2id against the dummy hash so response time stays ~55ms!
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
```

---

## Step 4 — Create `services/auth/src/hooks/auth.js` `[NEW!]`

> **Role in the Big Picture:** Your **JWT Wristband Printer + Security Bouncer** (Theory Steps 5 & 6).
> - Registered once in `app.js`.
> - **Why `fp(...)` (`fastify-plugin`)?** By default Fastify traps plugins inside a private child box. Wrapping `authPlugin` in `fp(...)` opens the box so **`fastify.jwt`** and **`fastify.authenticate`** are available in `routes/auth.js`, `routes/internal.js`, and all future Task 4 RBAC routes!

Create **`services/auth/src/hooks/auth.js`**:

```js
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';

async function authPlugin(fastify, { jwtSecret }) {
  // Register @fastify/jwt: signs with HS256 (15m TTL) and ONLY accepts HS256 (blocks "alg: none"!)
  await fastify.register(fastifyJwt, {
    secret: jwtSecret,
    sign: {
      algorithm: 'HS256',
      expiresIn: '15m',
    },
    verify: {
      algorithms: ['HS256'],
    },
  });

  // Reusable Stage-2 preHandler bouncer — attach to ANY protected route in 1 line!
  fastify.decorate('authenticate', async (request, reply) => {
    try {
      // Checks "Authorization: Bearer <token>", recomputes HMAC-SHA256, checks exp,
      // and attaches decoded payload onto request.user ({ sub, username, role, iat, exp })
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  });
}

// fp() exports fastify.jwt & fastify.authenticate to the entire Fastify app!
export default fp(authPlugin);
```

---

## Step 5 — Create `services/auth/src/routes/auth.js` `[NEW!]`

> **Role in the Big Picture:** Your 3 main public authentication endpoints:
> - **`POST /auth/register`** — validates input (min 8 / max 128 pwd, `additionalProperties: false`), hashes password with `hashPassword()`, inserts into **`auth.users`** *(reusing Task 1's `fastify.db.query()`!)*, handles duplicate email/username cleanly (`409 Conflict`).
> - **`POST /auth/login`** — accepts **`username` OR `email` OR `identifier`** (so Yasser's `SignIn.jsx` works out of the box!), verifies password with `verifyPassword()` (including timing shield!), signs a 15-minute JWT via `fastify.jwt.sign()`, returns `{ accessToken, tokenType, expiresIn, user }`.
> - **`GET /auth/me`** — guarded by `preHandler: [fastify.authenticate]`, reads `request.user.sub`, queries fresh user details from `auth.users`, and NEVER returns `password_hash`!

Create **`services/auth/src/routes/auth.js`**:

```js
import { hashPassword, verifyPassword } from '../security/hashing.js';

// Reusable safe user shape for Swagger & Stage-4 response filtering (NEVER includes password_hash!)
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

// Small helper to convert snake_case SQL columns -> clean camelCase JSON for Yasser's Frontend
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

export async function authRoutes(fastify) {
  // ---------------- 1. REGISTER ----------------
  fastify.post(
    '/auth/register',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Create a new SyncSpace account',
        body: {
          type: 'object',
          required: ['username', 'email', 'password'],
          additionalProperties: false, // Blocks Mass Assignment (e.g. sneaky "globalRole": "ADMIN")!
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
            email: { type: 'string', format: 'email', maxLength: 255 },
            password: { type: 'string', minLength: 8, maxLength: 128 }, // Max 128 stops Argon2 DoS!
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
      const email = request.body.email.trim().toLowerCase(); // Lowercase avoids Alice@X.com vs alice@x.com
      const displayName = request.body.displayName?.trim() || username;

      // Hash password on libuv worker thread (never blocks Event Loop!)
      const passwordHash = await hashPassword(request.body.password);

      try {
        // [REUSED from Task 1]: fastify.db.query() with $1..$4 stops SQL Injection!
        const result = await fastify.db.query(
          `INSERT INTO auth.users (username, email, password_hash, display_name)
           VALUES ($1, $2, $3, $4)
           RETURNING id, username, email, display_name, global_role, created_at`,
          [username, email, passwordHash, displayName],
        );

        return reply.code(201).send({ user: toPublicUser(result.rows[0]) });
      } catch (err) {
        // PostgreSQL error '23505' = UNIQUE constraint violation (username or email already taken)
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username or email already exists' });
        }
        throw err;
      }
    },
  );

  // ---------------- 2. LOGIN ----------------
  fastify.post(
    '/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Login with username or email and receive a 15-minute Access JWT',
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
      // Flexible login field: works with Yasser's { username, password } OR { email } OR { identifier }!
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

      // Always runs Argon2id (uses dummy hash if user is undefined -> kills stopwatch attack!)
      const isValid = await verifyPassword(user?.password_hash ?? null, request.body.password);

      if (!user || !isValid) {
        // Identical error for unknown user & wrong password -> kills user enumeration!
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      // Print stateless 15-minute HS256 JWT wristband (NEVER stored on server!)
      const accessToken = fastify.jwt.sign({
        sub: user.id,
        username: user.username,
        role: user.global_role,
      });

      return reply.code(200).send({
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900, // 15 minutes in seconds
        user: toPublicUser(user),
      });
    },
  );

  // ---------------- 3. WHO AM I (/auth/me) ----------------
  fastify.get(
    '/auth/me',
    {
      // Stage-2 Bouncer from hooks/auth.js! Stops invalid/expired tokens with 401 before handler runs
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Return the currently authenticated user profile',
        security: [{ bearerAuth: [] }], // Adds padlock button in Swagger /docs!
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
      // request.user.sub was unpacked from the verified JWT by fastify.authenticate!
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

---

## Step 6 — Create `services/auth/src/routes/internal.js` `[NEW!]`

> **Role in the Big Picture:** The private service-to-service endpoint for **Dev 3 (`aelbouss`)**.
> - Never routed by Nginx (only reachable inside Docker's `backend` network at `http://auth:4000/internal/verify`).
> - Accepts `{ "token": "<jwt>" }` (or an `Authorization: Bearer <jwt>` header), runs `fastify.jwt.verify()`, and tells Dev 3 whether the token is genuine and who it belongs to!

Create **`services/auth/src/routes/internal.js`**:

```js
export async function internalRoutes(fastify) {
  fastify.post(
    '/internal/verify',
    {
      schema: {
        tags: ['Internal (Backend Only)'],
        summary: 'Verify an Access JWT for internal SyncSpace microservices (Dev 3 Backend)',
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            token: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      // Accept token either in JSON body { token } OR in Authorization: Bearer header
      const authHeader = request.headers.authorization;
      const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const token = request.body?.token ?? headerToken;

      if (!token) {
        return reply.code(401).send({ valid: false, error: 'Missing token' });
      }

      try {
        const payload = fastify.jwt.verify(token);
        return reply.code(200).send({
          valid: true,
          userId: payload.sub,
          username: payload.username,
          globalRole: payload.role,
        });
      } catch {
        return reply.code(401).send({ valid: false, error: 'Invalid or expired token' });
      }
    },
  );
}
```

---

## Step 7 — Update `services/auth/src/app.js` & `server.js` `[REUSED from Task 1]`

> **Role in the Big Picture:** Remember Wiring Quiz Q3! A route file does NOTHING until `app.js` calls `fastify.register(...)`!
> - `app.js` now receives `{ db, config }`, adds the Swagger `bearerAuth` padlock button, enables `@fastify/cors`, registers `authPlugin`, `authRoutes`, and `internalRoutes`!
> - `server.js` simply changes **1 line**: `buildApp({ db })` -> `buildApp({ db, config })`!

Update **`services/auth/src/app.js`**:

```js
import Fastify from 'fastify';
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
        removeAdditional: false,
      },
    },
  });

  // [REUSED from Task 1]: attach PostgreSQL pool onto fastify.db
  fastify.decorate('db', db);

  // Allow Yasser's Frontend origin to call our API (with cookies ready for Task 3!)
  await fastify.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  // Swagger OpenAPI docs + green "Authorize" Bearer JWT button!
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

  // Register JWT + authenticate bouncer BEFORE routes that use fastify.authenticate!
  await fastify.register(authPlugin, { jwtSecret: config.jwtSecret });

  // Register all route groups
  await fastify.register(healthRoutes);
  await fastify.register(authRoutes);
  await fastify.register(internalRoutes);

  return fastify;
}
```

Update **`services/auth/src/server.js`** *(only line 11 changes — pass `config` into `buildApp`!)*:

```js
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { buildApp } from './app.js';

async function start() {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);

  await db.initSchema();

  const fastify = await buildApp({ db, config });

  const shutdown = async (signal) => {
    fastify.log.info(`Received ${signal}, shutting down cleanly...`);
    await fastify.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await fastify.listen({ port: config.port, host: config.host });
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
```

---

## Step 8 — Update `docker-compose.yml` & Your Local `.env` `[REUSED from Task 1]`

1. **Generate a real 64-character random `JWT_SECRET`** and make sure your local `.env` (which is gitignored — NEVER commit `.env`!) has a strong 64-char `JWT_SECRET`:
   ```bash
   openssl rand -hex 32
   ```
   Open your local `.env` file and set `JWT_SECRET=<paste the 64-char output here>`.

2. **Update the `auth:` block in `docker-compose.yml`** *(BONUS FIX: also fixes the tiny `postgressql://` double-`s` typo on line 268 -> `postgresql://`!)*:
   ```yaml
     auth:
       build: ./services/auth
       container_name: syncspace-auth
       depends_on:
         postgres:
           condition: service_healthy
       restart: unless-stopped
       environment:
         NODE_ENV: development
         PORT: 4000
         DATABASE_URL: postgresql://${POSTGRES_USER:-postgres}:${POSTGRES_PASSWORD:-postgres}@postgres:5432/${POSTGRES_DB:-syncspace}
         JWT_SECRET: ${JWT_SECRET}
         CORS_ORIGIN: https://localhost:8443
       ports:
         - "127.0.0.1:4000:4000"
       networks:
         - database
         - backend
       healthcheck:
         test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:4000/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
         interval: 10s
         timeout: 5s
         retries: 5
         start_period: 15s
   ```

3. **Build & boot!**
   ```bash
   docker compose config --quiet
   docker compose up -d --build postgres auth
   docker compose logs -f auth
   ```
   *(You should see Fastify listening on `0.0.0.0:4000` with zero errors! Press `Ctrl+C` to exit logs.)*

---

## Step 9 — 3 Live Hands-On Hack Labs! (Test, Break, Verify!)

### Lab A — Prove Random Salts Live in PostgreSQL!
Register **TWO users (`alice` and `bob`) with the EXACT SAME password (`SyncSpace123`)**:

```bash
# Register Alice (201 Created):
curl -i -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","email":"Alice@SyncSpace.Local","password":"SyncSpace123"}'

# Register Bob with the EXACT SAME password (201 Created):
curl -i -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"bob","email":"bob@syncspace.local","password":"SyncSpace123"}'

# Try registering Alice a second time -> Watch 409 Conflict!
curl -i -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","email":"alice2@syncspace.local","password":"SyncSpace123"}'

# Inspect PostgreSQL directly! Look at password_hash for alice vs bob:
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT username, email, password_hash FROM auth.users;"'
```
**What to notice:**
1. `Alice@SyncSpace.Local` was automatically lowercased to `alice@syncspace.local`!
2. Even though Alice and Bob chose the **exact same password**, both start with `$argon2id$v=19$m=65536,t=3,p=4$` — and their **salt + final hash are 100% DIFFERENT!**

---

### Lab B — HACK YOUR OWN JWT! (Forge `"USER"` -> `"ADMIN"` Live!)

1. **Log in as Alice and save her real JWT into a shell variable `$TOKEN`:**
   ```bash
   TOKEN=$(curl -s -X POST http://localhost:4000/auth/login \
     -H 'Content-Type: application/json' \
     -d '{"username":"alice","password":"SyncSpace123"}' | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.accessToken);")

   echo "Alice's REAL JWT:"
   echo "$TOKEN"
   ```

2. **Test `GET /auth/me` with her REAL JWT -> Expect `200 OK`!**
   ```bash
   curl -i http://localhost:4000/auth/me -H "Authorization: Bearer $TOKEN"
   ```

3. **NOW BE THE HACKER!** Decode Alice's payload (proving anyone can read it!), change `"role": "USER"` to `"role": "ADMIN"`, keep the original signature, and send the **FORGED JWT** to `GET /auth/me`:
   ```bash
   FORGED=$(node -e '
     const [header, payload, sig] = process.argv[1].split(".");
     const decoded = JSON.parse(Buffer.from(payload, "base64url").toString());
     console.error("Decoded payload BEFORE hack:", decoded);
     decoded.role = "ADMIN";
     console.error("Decoded payload AFTER hack: ", decoded);
     const evilPayload = Buffer.from(JSON.stringify(decoded)).toString("base64url");
     console.log(`${header}.${evilPayload}.${sig}`);
   ' "$TOKEN")

   curl -i http://localhost:4000/auth/me -H "Authorization: Bearer $FORGED"
   ```
   **BOOM!! `HTTP/1.1 401 Unauthorized {"error":"Invalid or expired access token"}`!!**
   Fastify NEVER saved Alice's token anywhere — it simply recomputed `HMAC-SHA256(header.evilPayload, JWT_SECRET)`, saw it didn't match `sig`, and slammed the door shut!

---

### Lab C — Mass Assignment, Login Enumeration, Dev 3's `/internal/verify`, & Swagger Padlock!

```bash
# 1. Mass Assignment Hack: try sneaking "globalRole": "ADMIN" into register -> Expect 400 Bad Request!
curl -i -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"hacker","email":"h@x.com","password":"Password123","globalRole":"ADMIN"}'

# 2. User Enumeration Check: fake user vs wrong password -> Expect IDENTICAL 401 {"error":"Invalid credentials"}!
curl -s -w "\nTime: %{time_total}s\n" -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"nobody_exists","password":"WrongPassword123"}'

curl -s -w "\nTime: %{time_total}s\n" -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"WrongPassword123"}'

# 3. Test Dev 3's Private Verification Route (/internal/verify) with Alice's real token -> Expect 200 valid:true!
curl -i -X POST http://localhost:4000/internal/verify \
  -H 'Content-Type: application/json' \
  -d "{\"token\":\"$TOKEN\"}"
```

4. **Bonus Visual Check:** Open **`http://localhost:4000/docs`** in your browser -> click the green **`Authorize`** button at the top right -> paste Alice's real `$TOKEN` -> click **`GET /auth/me`** -> **`Try it out`** -> **`Execute`** -> watch your live JSON profile appear!

---

## Quick Post-Practice Wiring Check (4 Fast Questions — Answer Right Below!)

*(Fill these in after you build & run Labs A–C so I can confirm you own the Task 2 architecture before we move to **Task 3: Refresh Sessions & Logout**!)*

1. **The `fastify-plugin` (`fp`) Rule:** In `src/hooks/auth.js`, we wrapped `authPlugin` inside `export default fp(authPlugin)`. What would happen inside `src/routes/auth.js` (`preHandler: [fastify.authenticate]`) if we forgot `fp(...)`?

answer:
We did decorate authenticate inside fastify in the authPlugin
but what is fp how we did wrapp authPlugin inside it I do not understand

2. **The Order Trap in `app.js`:** In `src/app.js`, why MUST `await fastify.register(authPlugin, ...)` run **BEFORE** `await fastify.register(authRoutes)`?

answer:
I do not know why

3. **Trace a Failed Login:** Suppose someone sends `POST /auth/login` with `{"username": "ghost", "password": "123"}`. Trace **which exact files & functions** run in order (start at `routes/auth.js`!), and explain why it takes ~55ms even though `"ghost"` isn't in PostgreSQL.

answer:
fastify.post('/auth/login')  the request passes the schema rules. then passes rawLogin check. we query the DB to get the users data and password_hash either by email or username. I do not know why you forgote to add the identifier also! we try verifying the password even if the user is not found we generate a tmp password hash for him. we take then the result if user not found or password is not valid we repy with 401 invalid credentials, else we reply with 200 and the users data with a JWT access token

4. **Team Handoff:** Your teammate **aelbouss (Dev 3)** asks: *"When a browser sends a JWT to my NestJS backend to create a room, which exact URL and HTTP method do I call on your container to verify it, and what fields do you give me back?"*

answer:
you send me POST localhost:8443/internal/verify -> body: {JWT access token}
I give you 200 with
          valid: true,
          userId: payload.sub,
          username: payload.username,
          globalRole: payload.role,
or 401 'Invalid or expired token'


---

## Grading & Clear Explanations — Task 2 Wiring Check (`1.8 / 4`)

> **Code Audit:** Your actual Task 2 code in `services/auth/` is **clean and working!** *(Only 2 tiny text typos to fix when you commit: `'Misssing token'` -> `'Missing token'` in `src/routes/internal.js:23`, and `'no longer exist'` -> `'no longer exists'` in `src/routes/auth.js:180`.)*  
> **Architecture Verdict:** Your login trace is strong, and we caught **3 super important Fastify/Docker wiring rules** (`fp`, registration order in `app.js`, and internal Docker URL `http://auth:4000`) that you will reuse in Tasks 3 & 4! Read the 3 quick explanations below — once they click, say **"go ahead"** and we unlock **Task 3: Refresh Sessions & Logout (Theory)**!

| Q# | Score | Verdict & C++ / Docker Explanation |
| :-: | :-: | :--- |
| **1** | **0.2 / 1** | **What `fp(...)` (`fastify-plugin`) actually does (C++ `{ }` scope analogy!):** By default, Fastify runs every `fastify.register(myPlugin)` inside an **isolated private `{ ... }` scope** so plugins can't accidentally pollute each other. Without `fp()`, `fastify.decorate('authenticate', ...)` lives ONLY inside `authPlugin`'s private box and **is `undefined` inside `routes/auth.js` -> crash!** Wrapping `export default fp(authPlugin)` simply tells Fastify: *"Skip the private box — attach `fastify.jwt` and `fastify.authenticate` directly onto the PARENT `fastify` object so ALL route files can use them!"* |
| **2** | **0.0 / 1** | **Why `authPlugin` MUST run BEFORE `authRoutes` in `app.js` (C++ declare-before-use!):** `app.js` runs top-to-bottom line by line. Line 50 (`authPlugin`) **creates** `fastify.authenticate`. Line 53 (`authRoutes`) **reads** `preHandler: [fastify.authenticate]` immediately during registration! If `authRoutes` ran first, `fastify.authenticate` wouldn't exist yet -> **`undefined`!** (Exact same as reading a C function pointer before initializing it!) |
| **3** | **0.9 / 1** | **Great trace — plus answers to your sharp note!** **(a) Why `identifier` isn't in the SQL `WHERE`:** `auth.users` only has `username` and `email` columns. In JS (`auth.js` lines 109–114), `rawLogin` grabs whichever input key the client sent (`identifier` OR `username` OR `email`) and passes that single `$1` into `WHERE username = $1 OR email = LOWER($1)` — so `identifier` ALREADY works for both! **(b) Tiny polish on dummy hash:** we don't generate a new dummy hash on each failed login — `hashing.js` generates ONE `dummyHashPromise` at startup and reuses it on every unknown-user login! |
| **4** | **0.7 / 1** | **Response fields & `401` are 100% right — HUGE Docker Networking Catch on the URL!** You wrote `POST localhost:8443/internal/verify`, which fails for **2 reasons**: (1) `8443` is public Nginx, and Nginx **never** exposes `/internal/*` to the internet; (2) inside Docker, `localhost` inside Dev 3's container means *Dev 3's own container*, NOT yours! Remember Inception Container DNS: Dev 3 calls **`POST http://auth:4000/internal/verify`** over the private `backend` Docker network (with JSON body `{ "token": "<accessToken>" }`)! |

