# My Complete Story: Identity, Access & Secrets in SyncSpace

> **How to use this document:** Read this from top to bottom like a story told in your own voice. Every single sentence is written in the first person ("I...") and grounded 100% in the real code you actually wrote in `services/auth/`, `services/vault/`, `docker-compose.yml`, and `infra/nginx/`. There are no diagrams here — only clear explanations, every single edge case, and the exact snippets of code showing where and how you handled it.

---

## Prologue: What I Own in SyncSpace and Why I Designed It This Way

In SyncSpace, my responsibility is **Identity, Access, and Secrets**. In concrete terms, I built and own two standalone microservices:

1. **`services/auth/` (`syncspace-auth`)** — a dedicated Node.js 22 + Fastify 5 microservice responsible for user registration, password hashing, login, JWT access tokens, rotating refresh sessions, Google OAuth 2.0, Global Role-Based Access Control (RBAC), and internal token verification for the rest of the backend.
2. **`services/vault/` (`syncspace-vault`, `vault-init`, and `load-secrets.mjs`)** — a real HashiCorp Vault Server-Mode secrets engine (never `-dev` mode) that stores all application secrets encrypted on disk, enforces strict per-service read-only policies, records every access in an audit log, and injects secrets straight into each service's process RAM at startup so zero secrets ever appear in `docker inspect` or container environment dumps.

Before I talk about a single line of JavaScript or shell script, I want to explain the core architectural rule I followed: **single responsibility and zero trust between containers**.

A very common shortcut in student projects is to put login, passwords, JWT signing, and business logic all inside one giant monolith, and then pass `JWT_SECRET` and `DATABASE_URL` as plain environment variables inside `docker-compose.yml`. I refused to do that for three reasons:

First, **blast-radius isolation**. Dev 3's NestJS `syncspace-backend` handles rooms, chats, friends, DMs, WebSockets, and orchestrator calls — it has a huge attack surface. By separating `syncspace-auth` into its own container with its own isolated `auth` PostgreSQL schema, Dev 3's backend **never even possesses `JWT_SECRET`**. Even if someone found a vulnerability inside `syncspace-backend` tomorrow, they still could not forge a single SyncSpace JWT or read a single password hash from `auth.users` through Vault, because Vault refuses to give `backend` access to `secret/data/auth`.

Second, **strict network boundaries**. In `docker-compose.yml`, none of my sensitive services publish a host port. `syncspace-auth` listens on port `4000` inside Docker only. `syncspace-vault` listens on port `8200` on an `internal: true` Docker network called `vault` (zero internet route, zero host port, and Nginx isn't even connected to it). PostgreSQL sits on an `internal: true` network called `database`. My `syncspace-auth` container sits at the controlled intersection of exactly three networks: `database` (to reach PostgreSQL), `vault` (to pull its own secrets on boot), and `backend` (so Nginx can proxy public auth routes to it, Dev 3's backend can call `/internal/verify`, and `auth` itself can make outbound HTTPS requests to Google's servers during OAuth). Meanwhile, the per-room Neko Firefox browsers live exclusively on `syncspace-neko`, completely unable to reach `auth`, `vault`, or `postgres`.

Third, **defense in depth**. I never rely on just one layer to protect a feature. If an attacker tries to send `globalRole: "ADMIN"` during registration, strict schema validation rejects it. If an attacker tries to brute-force passwords, Nginx rate-limits `/api/auth/login` and `/api/auth/register` to 20 requests/minute, Argon2id slows each guess down with 64 MiB of RAM, and my constant-time dummy hash stops them from even telling which accounts exist. If an admin deletes or demotes a user, I don't wait 15 minutes for their JWT to expire — both `requireAdmin` and `/internal/verify` query live PostgreSQL so the revocation takes effect immediately.

Now let me walk through everything I built, file by file, line by line, and edge case by edge case.

---

## Chapter 1: Containerization, Startup Order, Configuration, and Database Isolation

### 1.1 How I Packaged `syncspace-auth` (`services/auth/Dockerfile` and `package-lock.json`)

I built `services/auth/Dockerfile` as a two-stage Node 22 Alpine image:

```dockerfile
# services/auth/Dockerfile
FROM node:22-alpine AS deps
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

COPY --chown=node:node package*.json ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node src ./src

USER node

EXPOSE 4000

ENTRYPOINT [ "node" ]
CMD [ "src/server.js" ]
```

There are four deliberate decisions packed into those 23 lines:

1. **`npm ci --omit=dev` with a committed `package-lock.json`**: Unlike `npm install`, `npm ci` installs the exact dependency versions and integrity hashes pinned in `package-lock.json` and fails the build if `package.json` and `package-lock.json` disagree. That matters for CI/CD supply-chain security (and Trivy scanning) because builds are deterministic and reproducible — no surprise minor package upgrade can sneak into a production image. `--omit=dev` keeps dev tooling out of the runtime container, and `npm cache clean --force` keeps the image small.
2. **Multi-stage build (`deps` → `runner`)**: Compiling native addons like `argon2` or unpacking npm caches happens in `deps`. The final `runner` stage copies only `package*.json`, `node_modules`, and `src/`.
3. **Non-root `USER node` (UID 1000)**: I never run a Node web server as `root` inside Docker. Every file is copied with `--chown=node:node`, and `USER node` drops privileges to UID `1000`. Remember that number `1000` — later in `services/vault/init.sh`, I run `chown 1000:1000` and `chmod 0400` on `/vault/tokens/auth/token` specifically so this non-root `node` user can read its Vault token while nobody else can write to it.
4. **Clean `ENTRYPOINT` / `CMD` override**: Standing alone, the image runs `node src/server.js`. Inside `docker-compose.yml` (lines 538–539), we override `entrypoint: ["node", "/vault/load-secrets.mjs"]` and `command: ["node", "src/server.js"]`, mounting `./services/vault/load-secrets.mjs` read-only. That way the image itself stays clean and testable locally while production runs through the Vault loader.

### 1.2 Fail-Fast Configuration (`services/auth/src/config.js`)

The very first thing my server does when it boots is call `loadConfig()` in `services/auth/src/config.js`. My rule here is **fail fast at boot, never fail weirdly at 3 AM when a user hits an endpoint**:

```js
// services/auth/src/config.js (lines 1-31)
export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;
  const jwtSecret = process.env.JWT_SECRET;
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }

  const cookieSecure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : nodeEnv === 'production';

  const adminBootstrapEmail =
    process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || null;

  const corsOrigin = process.env.CORS_ORIGIN ?? 'https://localhost:8443';

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || null;
  const googleRedirectUri = process.env.GOOGLE_REDIRECT_URI?.trim() || null;
  const googleEnabled = Boolean(
    googleClientId && googleClientSecret && googleRedirectUri,
  );
  const frontendUrl = (process.env.FRONTEND_URL?.trim() || corsOrigin).replace(/\/$/, '');
```

Look closely at every edge case I handled inside `loadConfig()`:

- **Missing or weak `JWT_SECRET`**: If Vault failed to inject `JWT_SECRET`, or if someone during local testing accidentally set `JWT_SECRET=secret`, `jwtSecret.length < 32` throws immediately and refuses to boot. A short HMAC secret can be brute-forced offline; Vault generates a 64-hex-character (256-bit) random secret, which easily clears this guard.
- **Automatic HTTPS `Secure` cookies in production**: `cookieSecure` checks whether `COOKIE_SECURE` was explicitly passed. If not (which is the case in `docker-compose.yml`), it falls back to `nodeEnv === 'production'`. Because `docker-compose.yml` sets `NODE_ENV: production`, both `refresh_token` and `oauth_state` are automatically marked `Secure` in Docker (so browsers refuse to transmit them over plain HTTP), while during local development without TLS I can still run without hacking source code.
- **Scoped `COOKIE_PATH`**: `cookiePath` defaults to `'/'` locally, and in `docker-compose.yml` (line 559) I set `COOKIE_PATH: /api/auth`. That tells the browser: *"Only attach `refresh_token` and `oauth_state` when the URL path starts with `/api/auth`."* The browser never sends my auth cookies to `/api/rooms`, `/api/users`, `/ws/`, or static frontend assets, shrinking the exposure surface dramatically.
- **Normalized `ADMIN_BOOTSTRAP_EMAIL`**: If someone writes `Admin@SyncSpace.Local ` with uppercase letters or accidental trailing spaces in `.env`, `.trim().toLowerCase()` normalizes it once at startup so comparisons against normalized user emails never fail because of capitalization.
- **Graceful OAuth Degradation (`googleEnabled`)**: What if an evaluator or teammate boots SyncSpace without configuring Google Cloud OAuth credentials in `.env`? Instead of crashing the entire auth service, `googleEnabled` simply evaluates to `false`. Normal registration, login, JWTs, refresh tokens, and RBAC all keep working 100%, and clicking Google OAuth cleanly returns `503 Service Unavailable`.
- **Clean `frontendUrl` trailing slash removal**: `.replace(/\/$/, '')` strips any trailing slash from `FRONTEND_URL` (or `CORS_ORIGIN`) so when I redirect to `${fastify.config.frontendUrl}/home`, I never accidentally generate a broken double slash like `https://localhost:8443//home`.

### 1.3 PostgreSQL Connection Pooling & Isolated `auth` Schema (`services/auth/src/db.js` and `001_init_auth_schema.sql`)

In SyncSpace, both `syncspace-auth` and Dev 3's NestJS `syncspace-backend` share one PostgreSQL 17 instance, so I had to prevent any schema collision between my raw SQL tables and Dev 3's Prisma migrations. My solution was **schema-level isolation**: all of my tables live inside a dedicated PostgreSQL schema called `auth`, completely separate from Prisma's `public` schema.

In `services/auth/src/db.js`, I configured a bounded `pg.Pool`:

```js
// services/auth/src/db.js (lines 8-35)
const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createDatabase(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.message);
  });

  async function initSchema() {
    const sqlPath = path.join(currentDir, 'migrations', '001_init_auth_schema.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    await pool.query(sql);
  }
```

Three subtle edge cases live right here:

1. **Why `fileURLToPath(import.meta.url)`?** Because `package.json` uses `"type": "module"` (ES Modules), Node's legacy CommonJS `__dirname` variable does not exist. Using `fileURLToPath(import.meta.url)` resolves the migration path relative to `db.js` regardless of what working directory Node was launched from.
2. **Why `pool.on('error', ...)`?** If PostgreSQL restarts or drops an idle TCP connection sitting in the pool, `pg.Pool` emits an `'error'` event. In Node.js, an unhandled `'error'` event on an EventEmitter crashes the entire process immediately. Attaching this listener logs the issue safely and lets the pool discard the dead socket and open a fresh one on the next query.
3. **Bounded pool timeouts**: `max: 10` caps open database connections so `auth` can never exhaust Postgres's connection limit, `idleTimeoutMillis: 30_000` releases idle sockets after 30 seconds, and `connectionTimeoutMillis: 5_000` ensures requests fail cleanly in 5 seconds instead of hanging forever if Postgres becomes unreachable.

Every time `syncspace-auth` boots, `initSchema()` executes `services/auth/src/migrations/001_init_auth_schema.sql`. Because it runs on every startup, every single statement in that SQL file is **100% idempotent** (safe to run once or a thousand times):

```sql
-- services/auth/src/migrations/001_init_auth_schema.sql
CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'global_role' AND n.nspname = 'auth'
  ) THEN
    CREATE TYPE auth.global_role AS ENUM ('USER', 'ADMIN');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS auth.users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      VARCHAR(64) NOT NULL UNIQUE,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT,
  display_name  VARCHAR(100),
  global_role   auth.global_role NOT NULL DEFAULT 'USER',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth.oauth_accounts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider          VARCHAR(32) NOT NULL,
  provider_user_id  VARCHAR(255) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON auth.refresh_tokens (user_id);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id ON auth.oauth_accounts (user_id);
```

Notice every intentional detail in this schema:

- **PostgreSQL does not support `CREATE TYPE IF NOT EXISTS`**, so I wrapped `CREATE TYPE auth.global_role AS ENUM ('USER', 'ADMIN')` inside a `DO $$` block checking `pg_type` joined with `pg_namespace` (`auth`). That guarantees the enum is created once and never throws a duplicate-type error on restart, and forces the database itself to reject any invalid role string!
- **UUID primary keys (`gen_random_uuid()`)** instead of auto-incrementing integers (`1, 2, 3...`), so nobody can guess how many users SyncSpace has or enumerate user IDs sequentially.
- **`password_hash TEXT` is nullable (no `NOT NULL`)**: Users who sign up exclusively via Google OAuth have no local password, so their `password_hash` is intentionally `NULL`.
- **`token_hash CHAR(64) NOT NULL UNIQUE`**: A SHA-256 hex digest is always exactly 64 characters long, and `UNIQUE` automatically builds a fast B-tree index for instant lookups during `/auth/refresh` and `/auth/logout`.
- **`UNIQUE (provider, provider_user_id)` on `auth.oauth_accounts`**: One Google account (`provider = 'google'`, `provider_user_id = sub`) can NEVER be linked to two different SyncSpace accounts — enforced at the database engine level, even under concurrent double-click race conditions!
- **`ON DELETE CASCADE` on both child tables**: When an admin deletes a user from `auth.users`, PostgreSQL automatically wipes every refresh token in `auth.refresh_tokens` and every linked provider row in `auth.oauth_accounts` in the same atomic transaction — zero orphan sessions, zero dangling foreign keys.
- **Explicit indexes on `user_id`** (`idx_refresh_tokens_user_id` and `idx_oauth_accounts_user_id`): PostgreSQL does NOT automatically index foreign key columns, so creating these two indexes makes `ON DELETE CASCADE` and per-user lookups fast even as the tables grow.
- **Every single SQL query across my entire service uses parameterized placeholders (`$1`, `$2`, ...)** — I never concatenate user input into a SQL string, eliminating SQL injection by design.

### 1.4 Boot Order, Strict AJV Validation, Graceful Shutdown, and Health Checks (`server.js`, `app.js`, `health.js`)

In `services/auth/src/server.js`, the boot sequence is deliberately ordered:

```js
// services/auth/src/server.js (lines 5-24)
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
```

I run `await db.initSchema()` **before** `fastify.listen()` so the server never accepts a single HTTP request before the `auth` schema and tables exist. When Docker stops the container (`docker compose down`), Docker sends `SIGTERM` to PID 1 (`load-secrets.mjs`), which forwards `SIGTERM` to `server.js`, which drains in-flight HTTP requests via `await fastify.close()`, cleanly closes all PostgreSQL connections via `await db.close()`, and exits `0`.

Inside `services/auth/src/app.js`, there is one Fastify option I want to highlight because it catches a subtle security pitfall:

```js
// services/auth/src/app.js (lines 14-29)
const fastify = Fastify({
  logger,
  ajv: {
    customOptions: {
      removeAdditional: false,
    },
  },
});

fastify.decorate('db', db);
fastify.decorate('config', config);

await fastify.register(cors, {
  origin: config.corsOrigin,
  credentials: true,
});
```

By default, Fastify configures AJV with `removeAdditional: true`, which silently deletes unknown fields from JSON bodies! If an attacker sends `{ "username": "eve", "email": "eve@test.com", "password": "...", "globalRole": "ADMIN" }`, default Fastify would silently ignore `globalRole` and return `201 Created`, hiding client bugs and mass-assignment probes. By setting `removeAdditional: false` globally combined with `additionalProperties: false` on my route schemas, **any unexpected or forged field immediately triggers `400 Bad Request` (`FST_ERR_VALIDATION: body must NOT have additional properties`)** before my route handler ever runs!

For CORS, I restrict `origin` strictly to `config.corsOrigin` (`https://localhost:8443`) with `credentials: true` — NEVER `origin: '*'` (which browsers forbid alongside credentials anyway). I also register `@fastify/swagger` and `@fastify/swagger-ui` at `/docs` for internal API documentation during development, while Nginx intentionally only proxies `/api/auth/` and `/api/rbac/`, keeping `/docs` invisible from the outside world.

Finally, `GET /health` in `services/auth/src/routes/health.js` executes `await fastify.db.ping()` (`SELECT 1`). If PostgreSQL answers, it returns `200 { status: 'ok', service: 'syncspace-auth', database: 'connected', timestamp }`; if the database is unreachable, it logs the error and returns `503 { status: 'error', service: 'syncspace-auth', database: 'disconnected' }`. Docker Compose's healthcheck calls `fetch('http://127.0.0.1:4000/health')`, and Nginx waits for `auth: condition: service_healthy` before coming online.

---

## Chapter 2: Password Hashing, Timing Shields, and Token Cryptography (`services/auth/src/security/hashing.js`)

This 40-line file is the cryptographic heart of my auth service, and every single line exists for a specific security reason:

```js
// services/auth/src/security/hashing.js
import crypto from 'node:crypto';
import argon2 from 'argon2';

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

const dummyHashPromise = argon2.hash(
  'syncspace-dummy-timing-shield-never-matched',
  ARGON2_OPTIONS,
);

export async function hashPassword(plainPassword) {
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}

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

export function generateRefreshToken() {
  return crypto.randomBytes(64).toString('base64url');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
```

### Why Argon2id for Passwords, but SHA-256 for Refresh Tokens?

An evaluator loves asking why I used two different hashing algorithms in the same file. Here is my answer:

- **Human passwords are low-entropy and guessable** (people pick words, dates, or variations of common passwords). If an attacker steals `auth.users`, they will try billions of guesses offline on GPUs. Fast hashes like SHA-256 can be brute-forced at billions of guesses per second on a single graphics card. That is why I use **Argon2id** (winner of the Password Hashing Competition and OWASP's #1 recommendation):
  - `argon2id` combines Argon2i (resistant to side-channel cache attacks) and Argon2d (resistant to GPU cracking).
  - `memoryCost: 65536` forces every single password guess to allocate **64 MiB of RAM** — making massive GPU parallel cracking economically brutal.
  - `timeCost: 3` runs 3 passes over that 64 MiB buffer, and `parallelism: 4` uses 4 lanes.
  - Argon2 automatically generates a unique cryptographically random salt per password and encodes the algorithm, parameters, salt, and digest in a single PHC string (`$argon2id$v=19$m=65536,t=3,p=4$<salt>$<hash>`). Even if two users pick the exact same password, their `password_hash` values are completely different, defeating rainbow tables.
- **Refresh tokens are NOT human passwords** — they are generated by `crypto.randomBytes(64).toString('base64url')`, which gives **512 bits of pure cryptographic entropy** ($2^{512}$ possible values). Nobody in the universe can brute-force 512 random bits even with SHA-256. So storing `SHA-256(rawToken)` in `auth.refresh_tokens` gives me two huge wins: if someone dumps `auth.refresh_tokens`, the hashes are useless (they cannot reverse SHA-256 to recover the raw cookie!), AND every `/auth/refresh` request takes microseconds instead of burning 64 MiB of RAM on Argon2id.

### Edge Case 1: User Enumeration via Timing Attack

Suppose an attacker wants to know whether `alice@syncspace.local` has an account on SyncSpace. They send `POST /api/auth/login` with `alice@syncspace.local` and a fake password.

If my code did `if (!user) return 401;` immediately before running Argon2id, look at the response times:
- When the email does **not** exist: PostgreSQL returns 0 rows and Fastify replies `401` in **~3 milliseconds**.
- When the email **does** exist: Fastify runs Argon2id (64 MiB, 3 passes) and replies `401` in **~80 milliseconds**.

Even though both responses say `"Invalid credentials"`, the attacker just measured the clock and learned with 100% certainty which emails exist in my database!

To close that leak completely, I compute `dummyHashPromise` **once at module startup** (using the exact same `ARGON2_OPTIONS` so I don't waste CPU hashing a new dummy password on every failed request). Then in `verifyPassword(storedHash, plainPassword)`, whenever `storedHash` is falsy — which happens in **two** situations:
1. No row was found in `auth.users` (`user?.password_hash ?? null` is `null`), OR
2. The user **does** exist, but signed up via Google OAuth only, so their `password_hash` column in `auth.users` is `NULL`!

In BOTH cases, `verifyPassword()` awaits `dummyHashPromise`, runs a real `argon2.verify(dummyHash, plainPassword)` burning the exact same ~80 ms of CPU and 64 MiB of RAM, and unconditionally returns `false`. An attacker cannot tell whether the account does not exist, whether it is a Google-only account, or whether the password was simply wrong!

### Edge Case 2: Corrupted Hash String in the Database

If a database row ever contained a malformed string instead of a valid `$argon2id$...` hash, `argon2.verify()` throws an exception instead of returning `false`. Wrapping it in `try { return await argon2.verify(...); } catch { return false; }` ensures a malformed hash cleanly fails closed (`401 Invalid credentials`) rather than crashing the route with a `500 Internal Server Error`.

---

## Chapter 3: JWT Plugin Encapsulation, Algorithm Pinning, and Live RBAC Hooks (`services/auth/src/hooks/auth.js`)

Let's look at `services/auth/src/hooks/auth.js`:

```js
// services/auth/src/hooks/auth.js
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';

async function authPlugin(fastify, { jwtSecret }) {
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

  fastify.decorate('authenticate', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  });

  fastify.decorate('requireAdmin', async (request, reply) => {
    const result = await fastify.db.query(
      'SELECT global_role FROM auth.users WHERE id = $1',
      [request.user.sub],
    );

    const user = result.rows[0];

    if (!user) {
      return reply.code(401).send({ error: 'User account no longer exists' });
    }

    if (user.global_role !== 'ADMIN') {
      return reply.code(403).send({ error: 'Admin privileges required' });
    }
  });
}

export default fp(authPlugin);
```

There are **three critical engineering details** hidden in these 42 lines:

1. **Why `export default fp(authPlugin)` (`fastify-plugin`)?** Fastify isolates every `fastify.register(...)` call inside its own encapsulation context by default. If I exported `authPlugin` without `fp(...)`, then `fastify.jwt`, `fastify.authenticate`, and `fastify.requireAdmin` would only exist *inside* `authPlugin` and would be `undefined` inside `authRoutes`, `rbacRoutes`, and `internalRoutes`! Wrapping it with `fastify-plugin` breaks encapsulation deliberately so the decorators are shared with sibling route plugins.
2. **Explicitly pinning `algorithms: ['HS256']` on BOTH `sign` and `verify`**: Classic JWT libraries have suffered from two infamous attacks — the `"alg": "none"` attack (where an attacker edits the JWT header to `"alg": "none"` and strips the signature) and algorithm confusion attacks. By explicitly pinning `verify: { algorithms: ['HS256'] }`, `@fastify/jwt` rejects any token signed with anything other than `HS256` using my 256-bit `jwtSecret` from Vault. And by pinning `expiresIn: '15m'`, a stolen access token has at most a 15-minute window.
3. **Why `requireAdmin` NEVER trusts `request.user.role` from the JWT!** Think about this edge case: suppose Bob is an `ADMIN`. At 10:00 AM, Bob logs in and gets a valid 15-minute JWT containing `{ role: "ADMIN" }`. At 10:01 AM, another admin catches Bob misbehaving and demotes him to `USER` (or deletes his account completely). At 10:02 AM, Bob tries to call `DELETE /api/rbac/admin/users/<someone>` using his 10:00 AM JWT!
   - If `requireAdmin` only checked `if (request.user.role !== 'ADMIN')`, Bob's stale JWT still says `"ADMIN"` — so Bob could keep deleting users for another 13 minutes!
   - Instead, my `requireAdmin` runs `SELECT global_role FROM auth.users WHERE id = $1` using `request.user.sub`. If Bob was deleted, `!user` immediately rejects him with **`401 User account no longer exists`**. If Bob was demoted, `user.global_role !== 'ADMIN'` immediately rejects him with **`403 Admin privileges required`**. Zero 15-minute delay!

---

## Chapter 4: Registration, Login, Dual-Token Sessions, Atomic Refresh Rotation, Logout, and `/auth/me` (`services/auth/src/routes/auth.js`)

Before walking through each of the 5 endpoints in `auth.js`, notice how I prevent accidental data leaks twice:

```js
// services/auth/src/routes/auth.js (lines 10-31)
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
```

First, `toPublicUser()` manually whitelists only safe public fields (never `password_hash`) and maps SQL `snake_case` to JSON `camelCase`. Second, Fastify compiles `publicUserSchema` with `fast-json-stringify` for the response — so even if a developer accidentally passed a raw database row containing `password_hash`, Fastify's response serializer would strip it automatically before sending the bytes over the wire!

### 4.1 `POST /auth/register` (Public URL: `POST /api/auth/register`)

Here is what happens when a brand-new user signs up:

1. **Strict AJV input validation runs first** (lines 68–78):
   - `username`: required string, length `3–32`, regex `^[a-zA-Z0-9_]+$` (no spaces, no HTML `<script>` tags, no SQL punctuation).
   - `email`: required string, `format: 'email'`, max length `255`.
   - `password`: required string, length `8–128` (min 8 to prevent trivial passwords; max 128 to prevent Denial-of-Service by sending a 10 MB string into Argon2id!).
   - `displayName`: optional string, length `1–100`.
   - `additionalProperties: false` (paired with `removeAdditional: false` in `app.js`): if an attacker tries a **mass-assignment attack** by injecting `"globalRole": "ADMIN"` or `"id": "..."`, AJV instantly returns `400 Bad Request`.
2. **Normalization & Admin Bootstrap** (lines 90–99):
   - `username` is trimmed; `email` is trimmed AND lowercased (`Alice@Gmail.com` and `alice@gmail.com` can never register as two separate accounts!).
   - `displayName` defaults to `username` if omitted or blank (`request.body.displayName?.trim() || username`).
   - If `ADMIN_BOOTSTRAP_EMAIL` is configured in Vault and matches `email`, the user is automatically assigned `global_role = 'ADMIN'`; otherwise `'USER'`. That gives the team a clean, deterministic way to bootstrap the first platform administrator without hardcoding default admin passwords in source code!
   - The password is hashed with Argon2id (`await hashPassword(request.body.password)`).
3. **Database Insert & Duplicate Edge Case** (lines 101–114):
   - `INSERT INTO auth.users (username, email, password_hash, display_name, global_role) VALUES ($1, $2, $3, $4, $5) RETURNING id, username, email, display_name, global_role, created_at`.
   - **What if the username OR email is already taken?** Instead of running a racy `SELECT` before `INSERT` (where two simultaneous signups with the same username could both pass the `SELECT` and one would crash with a 500!), I rely on PostgreSQL's `UNIQUE` constraints and catch PostgreSQL error code `'23505'` (`unique_violation`), returning `409 Conflict` with `{ error: 'Username or email already exists' }`. Any other unexpected database error is re-thrown so Fastify logs it properly.
   - Notice that registration returns `201 Created` with `{ user }` — it does not log the user in automatically (the frontend can call `/auth/login` or redirect to sign-in cleanly).

### 4.2 `POST /auth/login` (Public URL: `POST /api/auth/login`)

Let's trace every detail of logging in:

```js
// services/auth/src/routes/auth.js (lines 149-190)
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

const accessToken = fastify.jwt.sign({
  sub: user.id,
  username: user.username,
  email: user.email,
  role: user.global_role,
});

await issueRefreshSession(fastify, reply, user.id);
```

Look at all the edge cases handled here:

- **Flexible login field**: The frontend or API callers can send `identifier`, `username`, OR `email`. Because AJV requires `password` (not a specific identifier key), I explicitly check `if (!rawLogin)` after `.trim()` so sending `{ "password": "abc" }` or `{ "identifier": "   ", "password": "abc" }` returns a clean `400 Bad Request`.
- **Case-insensitive email matching**: `WHERE username = $1 OR email = LOWER($1)` lets Alice type `ALICE@GMAIL.COM` and still match her stored lowercase email.
- **Timing-safe failure & Google-only user edge case**: If Alice doesn't exist OR if Alice signed up via Google OAuth (`password_hash` is `NULL`), `verifyPassword(null, password)` still executes the dummy Argon2id check and returns `false`, and both paths return the exact same generic `401 { error: 'Invalid credentials' }`.
- **Dual-Token Architecture (Why TWO tokens instead of one?)**:
  1. **Short-lived Access JWT (`15m`, `expiresIn: 900`)** returned in the JSON response body. The React SPA stores this JWT **exclusively in JavaScript RAM** — never in `localStorage` or `sessionStorage`! Why? Because `localStorage` persists on disk and can be read by any injected script across sessions; keeping the access token in memory limits exposure, and its 15-minute lifetime caps the damage window.
  2. **Long-lived Refresh Token (`7 days`)** generated via `issueRefreshSession()`:
     ```js
     // services/auth/src/routes/auth.js (lines 33-59)
     function getRefreshCookieOption(config) {
       return {
         httpOnly: true,
         secure: config.cookieSecure,
         sameSite: 'strict',
         path: config.cookiePath,
       };
     }

     export async function issueRefreshSession(fastify, reply, userId) {
       const rawRefreshToken = generateRefreshToken();
       const tokenHash = hashToken(rawRefreshToken);

       const maxAgeSeconds = fastify.config.refreshTokenDays * 24 * 60 * 60;
       const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);

       await fastify.db.query(
         `INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
         [userId, tokenHash, expiresAt],
       );

       reply.setCookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
         ...getRefreshCookieOption(fastify.config),
         maxAge: maxAgeSeconds,
       });
     }
     ```
     Every single flag on that cookie defends against a specific attack:
     - **`HttpOnly: true`**: JavaScript (`document.cookie`) CANNOT read it — defeating XSS token theft!
     - **`Secure: true`** (in production): Browsers refuse to transmit it over unencrypted HTTP — defeating Wi-Fi/network sniffing!
     - **`SameSite: 'strict'`**: Browsers NEVER attach `refresh_token` on cross-site requests from `evil.com` (not even top-level links or hidden forms!) — completely killing CSRF attacks on `/api/auth/refresh` and `/api/auth/logout`! (And unlike `oauth_state`, `refresh_token` NEVER needs to ride in on a redirect from Google — I will explain why in Chapter 7!)
     - **`Path: /api/auth`**: Browsers don't wastefully attach the cookie to `/api/rooms`, `/ws/`, or static JS/CSS files.
     - **Only `SHA-256(rawRefreshToken)` hits PostgreSQL**, so even a full SQL dump of `auth.refresh_tokens` cannot be replayed to hijack sessions!

### 4.3 `POST /auth/refresh` — Single-Statement Atomic Rotation (Public URL: `POST /api/auth/refresh`)

Whenever Alice hits F5 (wiping her React RAM JWT) or after 15 minutes when her access JWT expires, the frontend calls `POST /api/auth/refresh`. The browser automatically attaches the `HttpOnly` `refresh_token` cookie. Here is the exact code I wrote:

```js
// services/auth/src/routes/auth.js (lines 213-265)
async (request, reply) => {
  const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];
  if (!rawToken) {
    return reply.code(401).send({ error: 'Missing refresh token' });
  }

  const tokenHash = hashToken(rawToken);

  const revoked = await fastify.db.query(
    `UPDATE auth.refresh_tokens
    SET revoked_at = NOW()
    WHERE token_hash = $1
      AND revoked_at IS NULL
      AND expires_at > NOW()
    RETURNING user_id`,
    [tokenHash],
  );

  if (revoked.rows.length === 0) {
    reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));
    return reply.code(401).send({ error: 'Invalid or expired refresh token' });
  }

  const userId = revoked.rows[0].user_id;

  const userResult = await fastify.db.query(
    `SELECT id, username, email, display_name, global_role, created_at FROM auth.users
    WHERE id = $1`,
    [userId],
  );

  const user = userResult.rows[0];
  if (!user) {
    reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));
    return reply.code(401).send({ error: 'User account no longer exists' });
  }

  const accessToken = fastify.jwt.sign({
    sub: user.id,
    username: user.username,
    email: user.email,
    role: user.global_role,
  });

  await issueRefreshSession(fastify, reply, user.id);

  return reply.code(200).send({
    accessToken,
    tokenType: 'Bearer',
    expiresIn: 900,
    user: toPublicUser(user),
  });
}
```

Pause and appreciate the **four edge cases** this handles cleanly:

1. **Missing cookie**: If an anonymous browser calls `/api/auth/refresh`, `!rawToken` returns `401 Missing refresh token` without touching PostgreSQL.
2. **Atomic single-statement rotation vs TOCTOU race condition**: A naive implementation does `SELECT * FROM refresh_tokens` to check if it's valid, and then in a second query does `UPDATE ... SET revoked_at = NOW()`. What happens if a hacker (or two concurrent tabs) fires two `/auth/refresh` requests at the exact same millisecond? Both `SELECT`s succeed before either `UPDATE` runs, minting TWO live sessions from one token!
   - My code uses ONE atomic SQL `UPDATE ... SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW() RETURNING user_id`. PostgreSQL acquires a row-level lock on that exact row during the `UPDATE`. Only the FIRST request matches `revoked_at IS NULL`, marks it revoked, and gets `RETURNING user_id`. Any second concurrent request (or any attacker replaying an already-used token later!) sees `revoked_at IS NOT NULL`, gets **0 rows back**, has its browser cookie cleared, and receives `401 Invalid or expired refresh token`!
3. **Expired token**: Checked directly against PostgreSQL's clock (`AND expires_at > NOW()`), so even if a client manually tampers with cookie expiration dates in DevTools, the database still rejects it.
4. **Deleted or updated user**: After burning the old token, I fetch the fresh user row from `auth.users`. If the account was deleted (`!user`), I clear the cookie and return `401`. If the user was promoted/demoted or renamed, the newly minted 15m JWT automatically picks up their latest `username`, `email`, and `global_role`, AND `issueRefreshSession()` issues a brand-new 7-day `refresh_token` cookie (rolling rotation)!

### 4.4 `POST /auth/logout` and `GET /auth/me`

In `POST /auth/logout` (lines 284–300):
- If a `refresh_token` cookie is present, I hash it with SHA-256 and run `UPDATE auth.refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`.
- Then I call `reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config))`.
- **Crucial browser edge case**: Why do I pass `getRefreshCookieOption(fastify.config)` to `clearCookie()`? Because browsers identify cookies by the tuple `(name, domain, path)`! If a cookie was set with `Path=/api/auth` and you call `clearCookie('refresh_token')` without `path: '/api/auth'`, Fastify sends `Set-Cookie: refresh_token=; Path=/` — which deletes the wrong path and leaves the real `/api/auth` cookie alive in Chrome! Passing the exact same helper function guarantees both `setCookie` and `clearCookie` match 100% of the time.
- **Idempotency edge case**: What if the user clicks Logout twice, or calls Logout when their cookie already expired? Because `if (rawToken)` guards the SQL update and `clearCookie` still runs, Logout cleanly returns `200 { message: 'Logged out' }` instead of failing with a 401 or 500.

In `GET /auth/me` (lines 303–337):
- Runs `preHandler: [fastify.authenticate]`, then queries LIVE `auth.users WHERE id = $1` using `request.user.sub` instead of lazily returning `request.user` from the JWT. If an admin deleted the user 10 seconds ago, `/auth/me` immediately returns `401 User account no longer exists`, and if their `display_name` or `global_role` changed, `/auth/me` returns the live fresh values.

---

## Chapter 5: Global RBAC & The Anti-Lockout Shield (`services/auth/src/routes/rbac.js`)

In SyncSpace, authorization is split cleanly into **two distinct layers of Role-Based Access Control (RBAC)**:

- **Layer 1 — Global Platform RBAC (`USER` vs `ADMIN`)**, owned by **me** in `services/auth/` (`auth.users.global_role`). Global admins can view all users, rename accounts, promote/demote users between `USER` and `ADMIN`, and delete accounts across the whole platform.
- **Layer 2 — Room-Level RBAC (`OWNER`, `MODERATOR`, `MEMBER`)**, owned by Dev 3 in `services/backend/` (`public.room_members.role`). Room roles govern who controls the shared Neko browser, kicks room members, or manages a specific room.

Every single endpoint in `services/auth/src/routes/rbac.js` is locked behind **two chained `preHandler` hooks**:

```js
preHandler: [fastify.authenticate, fastify.requireAdmin]
```

First, `fastify.authenticate` verifies the HS256 JWT signature and expiry (`401` if invalid/missing). Second, `fastify.requireAdmin` queries **live PostgreSQL** `SELECT global_role FROM auth.users WHERE id = $1` (`401` if deleted, `403` if `USER`, even if the JWT still says `"ADMIN"`).

### 5.1 `GET /rbac/admin/users` (Public URL: `GET /api/rbac/admin/users`)

Lists every user ordered newest-first (`ORDER BY created_at DESC`) and maps every row through `toPublicUser()` so `password_hash` is never selected or returned.

### 5.2 `PATCH /rbac/admin/users/:userId` — Partial Updates & Anti-Lockout Guards

Let's look closely at both the schema and the handler I wrote in `services/auth/src/routes/rbac.js` (lines 74–149):

```js
// services/auth/src/routes/rbac.js (lines 82-148)
params: {
  type: 'object',
  required: ['userId'],
  properties: {
    userId: { type: 'string', format: 'uuid' },
  },
},
body: {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
    displayName: { type: 'string', minLength: 1, maxLength: 100 },
    globalRole: { type: 'string', enum: ['USER', 'ADMIN'] },
  },
},
```

```js
async (request, reply) => {
  const { userId } = request.params;
  const newUsername = request.body.username?.trim() ?? null;
  const newDisplayName = request.body.displayName?.trim() || null;
  const newRole = request.body.globalRole ?? null;

  if (userId === request.user.sub && newRole === 'USER') {
    return reply.code(400).send({ error: 'Admins cannot demote their own account' });
  }

  const existingResult = await fastify.db.query(
    'SELECT id, global_role FROM auth.users WHERE id = $1',
    [userId],
  );
  const targetUser = existingResult.rows[0];
  if (!targetUser) {
    return reply.code(404).send({ error: 'User not found' });
  }

  if (targetUser.global_role === 'ADMIN' && newRole === 'USER') {
    const adminCount = await countAdmins(fastify.db);
    if (adminCount <= 1) {
      return reply.code(400).send({ error: 'Cannot demote the last remaining admin' });
    }
  }

  try {
    const updated = await fastify.db.query(
      `UPDATE auth.users
      SET username = COALESCE($1, username),
        display_name = COALESCE($2, display_name),
        global_role = COALESCE($3, global_role),
        updated_at = NOW()
      WHERE id = $4
      RETURNING id, username, email, display_name, global_role, created_at`,
      [newUsername, newDisplayName, newRole, userId],
    );

    return reply.code(200).send({ user: toPublicUser(updated.rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return reply.code(409).send({ error: 'Username already exists' });
    }
    throw err;
  }
}
```

Count how many real-world edge cases are handled in those 60 lines:

1. **Invalid UUID in the URL (`/rbac/admin/users/not-a-uuid`)**: Without `format: 'uuid'`, PostgreSQL would throw a `22P02` (`invalid input syntax for type uuid`) crash returning `500`. AJV catches it upfront and returns a clean `400 Bad Request` before Postgres is ever touched!
2. **Empty JSON body `{}`**: `minProperties: 1` rejects empty PATCH payloads with `400 Bad Request` — no pointless no-op DB writes.
3. **Unknown or illegal properties (`email`, `password`, `id`)**: `additionalProperties: false` (combined with `removeAdditional: false` in `app.js`) rejects any unlisted field with `400 Bad Request`.
4. **Invalid role string (`globalRole: "SUPERADMIN"`)**: Blocked twice — first by AJV `enum: ['USER', 'ADMIN']` (`400`), and at the DB layer by `auth.global_role` ENUM.
5. **Whitespace-only `displayName: "   "`**: Look at line 106: `request.body.displayName?.trim() || null`. Trimming `"   "` produces `""`, which is falsy, so `|| null` converts it to `null`, and `COALESCE($2, display_name)` keeps the user's existing `display_name` intact instead of saving an empty blank name!
6. **Partial updates via SQL `COALESCE($1, username)`**: If an admin sends ONLY `{ "globalRole": "ADMIN" }`, then `newUsername` is `null` and `newDisplayName` is `null`. PostgreSQL's `COALESCE(NULL, username)` evaluates to the existing column value — so one clean parameterized query handles any combination of the 3 editable fields without dynamic SQL string concatenation!
7. **Anti-Lockout Guard #1 (Self-Demotion)**: `if (userId === request.user.sub && newRole === 'USER')` returns `400 Admins cannot demote their own account`. Notice how smart this check is: an admin CAN still edit their own `username` or `displayName` — it only blocks stripping their own `ADMIN` role!
8. **Target user doesn't exist**: Returns `404 User not found`.
9. **Anti-Lockout Guard #2 (Last Remaining Admin)**: If the target is currently an `ADMIN` and `newRole === 'USER'`, I call `countAdmins(fastify.db)`:
   ```js
   async function countAdmins(db) {
     const result = await db.query(
       "SELECT COUNT(*)::int AS total FROM auth.users WHERE global_role = 'ADMIN'",
     );
     return result.rows[0].total;
   }
   ```
   Notice the `::int` cast! In PostgreSQL, `COUNT(*)` returns a 64-bit `BIGINT`, which Node's `pg` driver parses as a JavaScript string (`"1"`) to avoid precision loss. Casting `COUNT(*)::int` turns it into a real JavaScript integer `1` so `adminCount <= 1` is an exact numeric comparison! If only 1 admin remains, SyncSpace refuses to leave the platform admin-less (`400 Cannot demote the last remaining admin`).
10. **Username collision**: If an admin tries to rename Bob to a username already owned by Alice, catching PostgreSQL error code `'23505'` returns `409 Conflict: Username already exists`.

### 5.3 `DELETE /rbac/admin/users/:userId` — Cascading Global Lockout

In `DELETE /rbac/admin/users/:userId` (lines 151–201):
- Validates `userId` as a UUID (`400` if malformed).
- **Anti-Lockout Guard #1**: `if (userId === request.user.sub)` returns `400 Admins cannot delete their own account`.
- Checks target exists (`404 User not found`).
- **Anti-Lockout Guard #2**: If `targetUser.global_role === 'ADMIN'` and `countAdmins(fastify.db) <= 1`, returns `400 Cannot delete the last remaining admin`.
- Executes `DELETE FROM auth.users WHERE id = $1`.
- **Two huge things happen instantly the moment that `DELETE` commits**:
  1. PostgreSQL's `ON DELETE CASCADE` automatically erases all rows for that user in `auth.refresh_tokens` and `auth.oauth_accounts`, so they can never call `/auth/refresh` or re-enter via an old linked session.
  2. Because my `POST /internal/verify`, `GET /auth/me`, and `requireAdmin` all query live `auth.users`, **even their active 15-minute access JWT immediately fails with `401 Unauthorized`** on their very next API call!

---

## Chapter 6: The Internal Microservice Bridge (`services/auth/src/routes/internal.js`)

This 52-line file is how my auth microservice powers Dev 3's NestJS backend without ever sharing `JWT_SECRET`:

```js
// services/auth/src/routes/internal.js
export async function internalRoutes(fastify) {
  fastify.post(
    '/internal/verify',
    {
      schema: {
        tags: ['Internal (Backend Only)'],
        summary: 'Verify an access JWT for internal SyncSpace microservices (Dev 3 Backend)',
        body: {
          type: ['object', 'null'],
          additionalProperties: false,
          properties: {
            token: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const token = request.body?.token ?? headerToken;

      if (!token) {
        return reply.code(401).send({ valid: false, error: 'Missing token' });
      }

      let payload;
      try {
        payload = fastify.jwt.verify(token);
      } catch {
        return reply.code(401).send({ valid: false, error: 'Invalid or expired token' });
      }

      const result = await fastify.db.query(
        'SELECT id, username, email, global_role FROM auth.users WHERE id = $1',
        [payload.sub],
      );
      const user = result.rows[0];
      if (!user) {
        return reply.code(401).send({ valid: false, error: 'User account no longer exists' });
      }

      return reply.code(200).send({
        valid: true,
        sub: user.id,
        userId: user.id,
        username: user.username,
        email: user.email,
        globalRole: user.global_role,
      });
    },
  );
}
```

Here is every edge case and architectural decision packed inside `/internal/verify`:

1. **Zero external reachability**: In `infra/nginx/conf.d/default.conf.template` (lines 121–152), Nginx ONLY proxies `/api/auth/` to `http://syncspace_auth/auth/` and `/api/rbac/` to `http://syncspace_auth/rbac/`. And `syncspace-auth` publishes **zero host ports**. That means an external attacker on the internet can NEVER reach `/internal/verify` — only containers on Docker's private `backend` network (specifically `syncspace-backend` via `AUTH_SERVICE_URL: http://auth:4000`) can call it.
2. **Flexible caller contract (header OR JSON body, even empty body)**: Dev 3's NestJS `AuthGuard` and Socket.IO WebSocket handshake can pass the JWT either in `{ "token": "eyJ..." }` OR in `Authorization: Bearer eyJ...` with no JSON body at all! Notice line 9: `type: ['object', 'null']`. Early during integration, sending an empty `POST` with an `Authorization` header failed strict `type: 'object'` schema validation unless the caller sent `{}`. Allowing `['object', 'null']` fixed that cleanly at the source while still rejecting unknown fields (`additionalProperties: false`).
3. **Verify cryptographic signature FIRST, touch PostgreSQL SECOND**: `fastify.jwt.verify(token)` checks the HS256 signature and expiration purely in RAM before hitting PostgreSQL. So random garbage or forged tokens get rejected in microseconds (`401`) without wasting a single database query!
4. **How I killed the classic 15-Minute Stale-JWT Vulnerability**: Originally, `/internal/verify` only ran `fastify.jwt.verify(token)` and returned `payload.sub`, `payload.username`, `payload.email`, and `payload.role` straight from the token. Wait — think about what goes wrong when an admin deletes, renames, or demotes a user!
   - If an admin deletes Bob, Bob's 15-minute JWT is still cryptographically valid for up to 15 more minutes! Without a DB lookup here, Bob could keep calling backend endpoints (and backend profile auto-sync could even recreate a ghost row for him!).
   - If an admin renames Bob or demotes him from `ADMIN` to `USER`, Bob's JWT would still advertise the old username and old `ADMIN` role for up to 15 minutes!
   - So I upgraded `/internal/verify` (lines 33–49) to run `SELECT id, username, email, global_role FROM auth.users WHERE id = $1` using `payload.sub`! If `!user`, I immediately return `401 { valid: false, error: 'User account no longer exists' }`. If the user exists, I return the **live database columns** (`user.id`, `user.username`, `user.email`, `user.global_role`) — NOT the stale JWT claims! That gives us the clean ergonomics of JWTs with **zero-second revocation and instant role/rename propagation** across the entire SyncSpace platform.

---

## Chapter 7: The Complete 7-Hop Story of Google OAuth 2.0 (`services/auth/src/routes/oauth.js`)

Google OAuth 2.0 is one of the parts evaluators love to interrogate the deepest, because lots of developers copy-paste an OAuth tutorial without understanding what happens on each hop or where the attacks hide. I built the entire OAuth 2.0 Authorization Code flow from scratch using Node's native `fetch` and `node:crypto` — zero heavy black-box Passport.js magic — in `services/auth/src/routes/oauth.js`.

Before walking through the 7 hops, let me make two foundational things crystal clear:

**First, what are the 3 Google credentials and where does each one go?**
All three are stored encrypted inside HashiCorp Vault at `secret/data/auth` and injected into `syncspace-auth`'s RAM by `load-secrets.mjs`:
- **`GOOGLE_CLIENT_ID`**: Our app's **public** identifier registered in Google Cloud Console. It IS allowed to appear in the browser URL during Hop 1 so Google knows which app is asking Alice to log in, and it is also sent privately in Hop 4.
- **`GOOGLE_CLIENT_SECRET`**: Our app's **top-secret password** with Google. It **NEVER** touches the browser, **NEVER** appears in a URL, **NEVER** lives in frontend React code, and **NEVER** leaves Docker except in ONE single private server-to-server `POST` during Hop 4!
- **`GOOGLE_REDIRECT_URI`**: Set to `https://localhost:8443/api/auth/google/callback` (and in Google Cloud Console, I removed plain HTTP and whitelisted ONLY this exact HTTPS callback URL). It is sent in Hop 1, verified by Google in Hop 2 against our Cloud Console whitelist, and sent again in Hop 4 so Google confirms the callback URL wasn't swapped mid-flight.

**Second, there are TWO completely different roads in OAuth 2.0:**
- **Road 1 (The Public Browser Road — Hops 1, 2, 3, and 7)**: Data passes through Alice's Chrome address bar and redirects. Anything in a browser URL can leak into browser history, extensions, or logs — so we **NEVER** put `GOOGLE_CLIENT_SECRET`, Google's access token, or SyncSpace's JWT into a URL!
- **Road 2 (The Private Server-to-Server Road — Hops 4, 5, and 6)**: Direct HTTPS requests from inside my `syncspace-auth` Docker container to Google's APIs (`oauth2.googleapis.com` and `openidconnect.googleapis.com`), plus SQL queries over the internal `database` network to PostgreSQL. Alice's browser NEVER sees what travels on Road 2!

Now let's follow Alice from the exact millisecond she clicks **"Continue with Google"** all the way to landing logged in on `/home`.

### Hop 1: Alice Clicks "Continue with Google" (`GET /auth/google` — lines 158–191)

When Alice clicks the Google button in React (`GoogleAuthOption.tsx`), her browser does a normal top-level navigation to `https://localhost:8443/api/auth/google`. Nginx forwards `/api/auth/google` to `auth:4000/auth/google`. Here is what my handler does:

```js
// services/auth/src/routes/oauth.js (lines 166-190)
async (_request, reply) => {
  if (!fastify.config.googleEnabled) {
    return reply
      .code(503)
      .send({ error: 'Google OAuth is not configured on this server' });
  }

  const state = crypto.randomBytes(32).toString('base64url');

  reply.setCookie(OAUTH_STATE_COOKIE, state, {
    ...getStateCookieOptions(fastify.config),
    maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
  });

  const params = new URLSearchParams({
    client_id: fastify.config.googleClientId,
    redirect_uri: fastify.config.googleRedirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });

  return reply.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
}
```

Walk through every single detail here:

1. **Feature-toggle edge case**: If `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, or `GOOGLE_REDIRECT_URI` wasn't configured in `.env`, `googleEnabled` is `false` and I return a clean `503` instead of redirecting Alice to a broken Google URL with `client_id=null`.
2. **Generating the 256-bit `state` anti-CSRF token**: I generate 32 cryptographically random bytes encoded as `base64url` (`state`). I put **Copy #1** inside an `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/auth` cookie named `oauth_state` with a 5-minute TTL (`Max-Age=300`), and I put **Copy #2** inside the Google redirect URL (`&state=...`).
3. **Why is storing `state` in Alice's browser cookie instead of PostgreSQL 100% secure?** Think about what an attacker (Eve) is trying to do: Eve wants to trick Alice's browser into sending Eve's `?state=EVE_STATE` in Hop 3. Because Alice's `oauth_state` cookie belongs to `https://localhost:8443` and is `HttpOnly`, **Eve on `evil.com` can neither read Alice's cookie nor write a cookie into Alice's browser for `localhost:8443`**! Only Alice's own browser — if and only if Alice herself started Hop 1 on SyncSpace — holds the matching cookie. That gives us stateless CSRF protection with zero database writes!
4. **Why MUST `oauth_state` be `SameSite=Lax`, whereas `refresh_token` is `SameSite=Strict`?**
   This is one of the smartest questions an evaluator can ask, and I know it cold:
   - In Hop 2 → Hop 3, Alice's browser is on `https://accounts.google.com` and Google redirects Chrome's top-level address bar via `GET` back to `https://localhost:8443/api/auth/google/callback?code=...&state=...`.
   - From Chrome's point of view, jumping from `google.com` to `localhost:8443` is a **cross-site navigation**!
   - If `oauth_state` were `SameSite=Strict`, Chrome would refuse to attach `Cookie: oauth_state=...` on ANY cross-site navigation — even a visible top-level `GET` redirect from Google! So `request.cookies.oauth_state` would be `undefined` in Hop 3, and every single Google login would crash with `403 Invalid or missing OAuth state`!
   - `SameSite=Lax` tells Chrome: *"Do NOT send this cookie on hidden background cross-site requests (`POST` forms, `fetch`, `<img>`, `<iframe>`), BUT DO send it on a safe, visible, top-level `GET` navigation that changes the URL bar."* Note that Chrome does NOT have a "Google whitelist" — `Lax` allows top-level `GET` navigations from any site, and even if `evil.com` redirects Alice's top-level tab to `/api/auth/google/callback`, `evil.com` STILL cannot read Alice's `HttpOnly` `oauth_state` cookie to put the matching `?state=` into the URL, so my Hop 3 check immediately rejects it with `403`!
   - Meanwhile, **`refresh_token` NEVER rides in on a redirect from Google** — it is only ever sent by my own React app running on `https://localhost:8443` calling `POST /api/auth/refresh` (100% same-site!). That's why I locked `refresh_token` down to `SameSite=Strict` while keeping `oauth_state` at `SameSite=Lax`.
5. **Why `response_type=code` and `prompt=select_account`?** `response_type=code` requests the secure Authorization Code flow (never the deprecated implicit token-in-URL flow). `scope=openid email profile` requests minimal OpenID Connect identity claims (never Gmail inbox or Google Drive permissions!). `prompt=select_account` ensures Google always shows the account picker so users with multiple Google accounts (or shared testing machines during an evaluation!) can choose which account to sign in with instead of silently auto-logging into one account.

### Hop 2: Alice Logs In On Google (`accounts.google.com`)

During Hop 2, my `syncspace-auth` container is **100% idle**. Alice interacts strictly with `https://accounts.google.com`:
- Alice enters her Google password and 2FA **only on Google's servers** — SyncSpace never sees her Google password.
- Google validates that our `redirect_uri` matches the exact HTTPS callback URL whitelisted in Google Cloud Console (`https://localhost:8443/api/auth/google/callback`). If an attacker tried to tamper with `redirect_uri=https://evil.com/steal` in Hop 1 to steal Alice's code, Google immediately aborts!
- Once Alice approves, Google creates a **single-use, ~60-second temporary authorization `code`** and sends Chrome a `302` redirect to `https://localhost:8443/api/auth/google/callback?code=4/0Af...&state=<our_exact_state>`.
- **Why does Google send a temporary `code` instead of Alice's token directly?** Because Hop 2 travels through the public browser URL! That `code` is completely useless to anyone who intercepts it without also holding our secret `GOOGLE_CLIENT_SECRET` stored safely inside Vault!

### Hop 3: Callback Arrives & The Security Gate (`GET /auth/google/callback` — lines 193–223)

Chrome follows Google's `302` redirect to `https://localhost:8443/api/auth/google/callback?code=...&state=...` and — because `oauth_state` is `SameSite=Lax` and `Path=/api/auth` — Chrome automatically attaches `Cookie: oauth_state=...`. Look at how my security gate executes in strict order:

```js
// services/auth/src/routes/oauth.js (lines 201-223)
async (request, reply) => {
  if (!fastify.config.googleEnabled) {
    return reply
      .code(503)
      .send({ error: 'Google OAuth is not configured on this server' });
  }

  const { code, state, error } = request.query ?? {};
  const cookieState = request.cookies?.[OAUTH_STATE_COOKIE];

  reply.clearCookie(OAUTH_STATE_COOKIE, getStateCookieOptions(fastify.config));

  if (error) {
    return reply.redirect(`${fastify.config.frontendUrl}/signin?oauth_error=cancelled`);
  }

  if (!state || !cookieState || !safeStateEqual(state, cookieState)) {
    return reply.code(403).send({ error: 'Invalid or missing OAuth state' });
  }

  if (typeof code !== 'string' || code.length === 0) {
    return reply.code(400).send({ error: 'Missing OAuth authorization code' });
  }
```

Every single line here stops a specific edge case or attack:

1. **Burning `oauth_state` cookie IMMEDIATELY**: Before checking `error`, `state`, or `code`, I call `reply.clearCookie(OAUTH_STATE_COOKIE, getStateCookieOptions(fastify.config))`. That makes `oauth_state` strictly single-use — whether the callback succeeds, fails, or is cancelled, the state cookie is destroyed immediately.
2. **Edge Case — Alice Clicks "Cancel" on Google**: Google redirects back with `?error=access_denied` (and no `code`). Instead of crashing with a raw JSON 400 or 403 error page, `if (error)` redirects Alice gracefully back to `${frontendUrl}/signin?oauth_error=cancelled`, where the React sign-in page shows a clean user-friendly cancellation notice.
3. **Attack — Login CSRF (Eve's Trap Link)**: Suppose Eve logs into *her own* Google account in Hop 2, catches her own valid `?code=EVE_CODE&state=EVE_STATE` before visiting SyncSpace, and tricks Alice into clicking `https://localhost:8443/api/auth/google/callback?code=EVE_CODE&state=EVE_STATE`. If I didn't verify `state`, SyncSpace would trade `EVE_CODE` and silently log Alice into **Eve's SyncSpace account** (so anything Alice later uploads or creates belongs to Eve!). Because Alice never ran Hop 1 (or ran her own Hop 1 with a different random cookie), Alice's `cookieState` is either missing or does not match `EVE_STATE` — and my gate instantly rejects the trap with **`403 Invalid or missing OAuth state`** before ever contacting Google!
4. **Attack — Timing Side-Channel & Why `safeStateEqual()` Exists**: Look at lines 19–29:
   ```js
   // services/auth/src/routes/oauth.js (lines 19-29)
   function safeStateEqual(a, b) {
     if (typeof a !== 'string' || typeof b !== 'string') {
       return false;
     }
     const bufA = Buffer.from(a);
     const bufB = Buffer.from(b);
     if (bufA.length !== bufB.length) {
       return false;
     }
     return crypto.timingSafeEqual(bufA, bufB);
   }
   ```
   A regular JavaScript `===` string comparison stops on the very first mismatched byte (short-circuiting): comparing `"X..."` against `"k..."` fails on byte 0 in nanoseconds, while `"k9Xp..."` matching the first 4 bytes takes slightly longer. Over many requests, a timing attack can measure tiny nanosecond differences to guess a secret one character at a time. `crypto.timingSafeEqual(bufA, bufB)` always compares EVERY single byte from start to finish in constant time! **And notice the crash-prevention edge case**: Node's `crypto.timingSafeEqual()` throws a `RangeError` crash if `bufA.length !== bufB.length`, or a `TypeError` if an attacker passes `?state[]=a&state[]=b` (which Fastify parses as an array instead of a string!). My `typeof` check and `bufA.length !== bufB.length` guard prevent both crashes cleanly!
5. **Edge Case — Missing or empty `code`**: If someone passes a valid state with no `code` (or `?code=`), `typeof code !== 'string' || code.length === 0` rejects it with `400 Missing OAuth authorization code` before wasting a network call to Google.

### Hop 4: Private Back-Channel #1 — Trading `code` + `GOOGLE_CLIENT_SECRET` (`exchangeCodeForGoogleToken` — lines 31–55)

Now we step off the public browser road and onto **Road 2 (Private Server-to-Server HTTPS inside Docker)**. While Alice's browser briefly waits on the Hop 3 request, `syncspace-auth` makes a direct outbound HTTPS `POST` to `https://oauth2.googleapis.com/token`:

```js
// services/auth/src/routes/oauth.js (lines 31-55)
async function exchangeCodeForGoogleToken(config, code) {
  const formBody = new URLSearchParams({
    code,
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    redirect_uri: config.googleRedirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  if (!response.ok) {
    throw new Error(`Google token exchange failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    throw new Error('Google token response missing access_token');
  }
  return data.access_token;
}
```

Look closely at what happens here:
- This is the **first and ONLY place** where `GOOGLE_CLIENT_SECRET` (pulled from Vault into RAM) is ever transmitted — strictly server-to-server over TLS directly to Google!
- Google verifies FOUR things together: the `code` is real and unused and not expired (< 60s), `client_id` matches, `client_secret` matches, and `redirect_uri` matches the exact URL from Hop 1. Then Google **permanently burns the `code`** (so nobody can ever replay it!) and returns Google's temporary access token (`ya29.a0Af...`).
- **CRITICAL distinction**: That `ya29...` token is **Google's access token** — it is **NOT** a SyncSpace JWT! I NEVER send `ya29...` to Chrome, I NEVER store it in PostgreSQL, and I use it for ONE single request in Hop 5 before letting it get garbage-collected.
- **Error-handling edge case**: What if the `code` already expired, or was replayed, or Google returned a 400/500, or the response lacked `access_token`? Both `throw new Error(...)` statements bubble right into the `try { ... } catch (err)` block in `/auth/google/callback` (lines 248–251):
  ```js
  } catch (err) {
    request.log.error({ err }, 'Google OAuth callback failed');
    return reply.code(502).send({ error: 'Google authentication failed' });
  }
  ```
  `request.log.error({ err }, 'Google OAuth callback failed')` logs the full structured stack trace and error details internally (which Docker's GELF driver ships to Logstash/Elasticsearch for debugging), while Alice's browser receives only a safe generic `502 Bad Gateway: { error: 'Google authentication failed' }` — never leaking internal URLs, secrets, or stack traces!

### Hop 5: Private Back-Channel #2 — Fetching & Verifying Google's Profile (`fetchGoogleUserProfile` — lines 57–73 & 231–237)

Immediately after receiving Google's temporary `ya29...` token, `syncspace-auth` calls Google's OpenID Connect UserInfo endpoint over HTTPS:

```js
// services/auth/src/routes/oauth.js (lines 57-73)
async function fetchGoogleUserProfile(googleAccessToken) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${googleAccessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Google userinfo request failed with status ${response.status}`);
  }

  const profile = await response.json();
  return {
    googleSub: profile.sub,
    email: profile.email?.trim().toLowerCase(),
    emailVerified: profile.email_verified === true,
    displayName: profile.name?.trim() || null,
  };
}
```

And right back in the callback (lines 233–237):

```js
if (!profile.googleSub || !profile.email || !profile.emailVerified) {
  return reply
    .code(403)
    .send({ error: 'Google account email must be verified' });
}
```

**Why is checking `profile.email_verified === true` a HUGE security deal?**
Many people assume every Google account is `@gmail.com` and automatically verified. **That is false!** Anyone can create a Google account using a non-Gmail address (like `alice@yahoo.com` or `alice@company.com`) and leave it unverified (`email_verified: false`). Now imagine BOTH attack edge cases if I didn't enforce `email_verified === true`:

1. **Account Takeover (Existing Password User)**: Suppose real Alice created a SyncSpace account with `alice@yahoo.com` and a password. A hacker creates an unverified Google account claiming the email `alice@yahoo.com`, clicks "Continue with Google" on SyncSpace, and reaches Hop 6. Without the `email_verified` gate, Hop 6 Branch 2 would see `alice@yahoo.com` already exists in `auth.users`, link the hacker's Google ID to real Alice's account, and hand the hacker full access to Alice's SyncSpace account!
2. **Pre-Hijacking (Brand-New User)**: Suppose real Alice hasn't joined SyncSpace yet. A hacker registers an unverified Google account for `alice@yahoo.com` and signs into SyncSpace first, squatting on her email forever.

By strictly checking `profile.email_verified === true` (using strict equality `=== true`, not truthy coercion!) and rejecting anything else with `403 Google account email must be verified`, I shut down BOTH attacks completely. And right after Hop 5 finishes, `googleAccessToken` (`ya29...`) goes out of scope and is thrown away forever.

### Hop 6: The 3-Branch PostgreSQL Identity Resolution (`findOrCreateGoogleUser` — lines 75–155)

Now I have a 100% verified Google identity: `googleSub` (Google's permanent, immutable numeric user ID), normalized lowercase `email`, and optional `displayName`. My job is to map this to a real SyncSpace UUID inside PostgreSQL using **three exact branches in strict priority order**:

**Branch 1 — Returning Google User (Look up by immutable `provider_user_id`, NEVER email first!):**
```js
// services/auth/src/routes/oauth.js (lines 102-111)
const oauthResult = await db.query(
  `SELECT user_id
  FROM auth.oauth_accounts
  WHERE provider = 'google' AND provider_user_id = $1`,
  [profile.googleSub],
);

if (oauthResult.rows.length > 0) {
  return oauthResult.rows[0].user_id;
}
```
Why do I check `(provider = 'google', provider_user_id = sub)` **BEFORE** checking `email`? Because a user can change their email address later (especially on Google Workspace accounts), whereas Google's numeric `sub` is permanent and immutable like a passport number. Checking `sub` first guarantees a returning Google user ALWAYS lands in their exact original SyncSpace account even if their email ever changes!

**Branch 2 — First-Time Google Login for an Existing Password User (Safe Account Linking!):**
```js
// services/auth/src/routes/oauth.js (lines 113-129)
const existingUser = await db.query(
  `SELECT id FROM auth.users WHERE email = $1`,
  [profile.email],
);

if (existingUser.rows.length > 0) {
  const userId = existingUser.rows[0].id;

  await db.query(
    `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
    VALUES ($1, 'google', $2, $3)
    ON CONFLICT (provider, provider_user_id) DO NOTHING`,
    [userId, profile.googleSub, profile.email],
  );

  return userId;
}
```
Suppose Alice registered last week with `alice@gmail.com` + password, and today she clicks "Continue with Google" for the first time. Because Hop 5 ALREADY proved `email_verified === true`, it is safe to link her Google account to her existing SyncSpace `userId`! She keeps all her rooms, friends, messages, and role, AND can now log in with either her password or Google.
- **Race-Condition Edge Case (`ON CONFLICT (provider, provider_user_id) DO NOTHING`)**: What if Alice double-clicks or two parallel callbacks reach this `INSERT` simultaneously? Without `ON CONFLICT DO NOTHING`, the second query hits our `UNIQUE (provider, provider_user_id)` constraint and crashes with PostgreSQL error `23505` (`502` to the user). With `ON CONFLICT DO NOTHING`, PostgreSQL silently treats the duplicate insert as a clean no-op and returns `userId`!

**Branch 3 — Brand-New SyncSpace User (Google-Only Account, `password_hash = NULL`):**
```js
// services/auth/src/routes/oauth.js (lines 131-154)
const username = await pickUniqueUsername(db, profile.email);
const displayName = (profile.displayName || username).slice(0, 100);
const globalRole =
  config.adminBootstrapEmail && profile.email === config.adminBootstrapEmail
    ? 'ADMIN'
    : 'USER';

const createdUser = await db.query(
  `INSERT INTO auth.users (username, email, password_hash, display_name, global_role)
  VALUES ($1, $2, NULL, $3, $4)
  RETURNING id`,
  [username, profile.email, displayName, globalRole],
);

const newUserId = createdUser.rows[0].id;

await db.query(
  `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
  VALUES ($1, 'google', $2, $3)
  ON CONFLICT (provider, provider_user_id) DO NOTHING`,
  [newUserId, profile.googleSub, profile.email],
);

return newUserId;
```

Look at all the edge cases handled inside Branch 3 and `pickUniqueUsername()` (lines 75–99):
```js
async function pickUniqueUsername(db, email) {
  const rawBase = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const base = rawBase.length >= 3 ? rawBase : `user_${rawBase || 'sync'}`;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate =
      attempt === 0 ? base : `${base}_${crypto.randomInt(1000, 9999)}`;

    const exists = await db.query(
      'SELECT 1 FROM auth.users WHERE username = $1',
      [candidate],
    );
    if (exists.rows.length === 0) {
      return candidate;
    }
  }

  return `user_${crypto.randomBytes(6).toString('hex')}`;
}
```
- **Dirty email prefixes**: If Alice's email is `Alice.Smith+work@gmail.com`, `split('@')[0]` grabs `Alice.Smith+work`, `.toLowerCase()` makes `alice.smith+work`, `.replace(/[^a-z0-9_]/g, '_')` turns dots/pluses/hyphens into underscores (`alice_smith_work`), `.replace(/^_+|_+$/g, '')` trims ugly leading/trailing underscores, and `.slice(0, 24)` caps the base at 24 characters (leaving room for `_9999` without ever exceeding our 32-character username limit!).
- **Super short email prefix** (like `a@gmail.com` or `..@gmail.com`): After cleaning, `rawBase.length < 3`, so `base` falls back to `user_a` or `user_sync`, guaranteeing our 3-character minimum rule!
- **Username collision**: First try is clean `base` (e.g. `alice`). If another user already owns `alice`, attempts 1–4 append a random 4-digit suffix (`alice_4821`). If even all 5 attempts collide, it falls back to `user_<12 random hex chars>` (`user_a4f9c210e8b1`).
- **Overlong Google display name**: `(profile.displayName || username).slice(0, 100)` guarantees we never crash `VARCHAR(100)` even if someone's Google display name is 150 characters long.
- **Admin bootstrap works for OAuth too**: If the admin signs up for the first time via Google with `ADMIN_BOOTSTRAP_EMAIL`, they still get promoted to `ADMIN` cleanly.
- **`password_hash = NULL`**: Because Alice created a Google-only account, she has no local password. If anyone later tries `POST /api/auth/login` with her email and any password, `verifyPassword(null, password)` runs the dummy Argon2id timing shield and rejects them with `401 Invalid credentials`!

### Hop 7: SyncSpace Session Hand-Off & Redirect to `/home` (lines 245–247)

```js
await issueRefreshSession(fastify, reply, userId);

return reply.redirect(`${fastify.config.frontendUrl}/home`);
```

Look how clean the finish is:
- I reuse the **exact same `issueRefreshSession()` helper** from `routes/auth.js`: it generates a 512-bit SyncSpace refresh token, inserts `SHA-256(rawRefresh)` into `auth.refresh_tokens`, and attaches `Set-Cookie: refresh_token=...; HttpOnly; Secure; SameSite=Strict; Path=/api/auth; Max-Age=604800` to the `302` redirect response!
- Then Fastify redirects Chrome to `https://localhost:8443/home` with **ZERO tokens in the URL** (never `?token=eyJ...` which leaks into browser history, Referer headers, and screenshots!).
- **Wait — why does `SameSite=Strict` on `refresh_token` STILL work right after Google OAuth?**
  1. First, `SameSite` ONLY restricts **sending** cookies — browsers ALWAYS **save** a `Set-Cookie` header received from `localhost:8443` in Hop 7!
  2. Next, Chrome loads the static React SPA at `https://localhost:8443/home` (which doesn't need cookies). Now the top-level site in Chrome's URL bar IS `https://localhost:8443`!
  3. On boot, React sees it has no Access JWT in RAM yet, so React fires `POST https://localhost:8443/api/auth/refresh` — a **100% same-site request** from `localhost:8443` to `localhost:8443`!
  4. Chrome happily attaches Alice's `SameSite=Strict` `refresh_token` cookie, my `/auth/refresh` route atomically rotates it, and returns Alice's brand-new **15-minute SyncSpace Access JWT** straight into React RAM! Alice is now fully logged in, indistinguishable from a password user, with maximum cookie security!

---

## Chapter 8: HashiCorp Vault — How I Built a Standalone Secrets Microservice From Scratch (`services/vault/`)

### 8.1 Why I Rejected `-dev` Mode, Removed `vault-unseal`, and Owned Every Single Line

Originally, Vault was partially set up under `infra/vault/` with a 24/7 `vault-unseal` sidecar container. During integration, I took full ownership of Vault, deleted `infra/vault/` and `vault-unseal`, and built a clean, standalone, minimal `services/vault/` microservice consisting of just **three files** that I understand word for word:

1. `services/vault/config.hcl` (11 lines)
2. `services/vault/init.sh` (73 lines)
3. `services/vault/load-secrets.mjs` (32 lines)

First, why did I refuse Vault's `-dev` mode? Because `vault server -dev` keeps everything unencrypted in RAM, starts permanently unsealed, gives out a hardcoded static root token, and wipes everything on restart — that is completely fake security and fails any serious evaluation.

Second, why did I delete the 24/7 `vault-unseal` container? Think about what a 24/7 auto-unseal container has to hold: it needs the `vault_init` volume (which contains BOTH the `UNSEAL_KEY` and the `ROOT_TOKEN`) mounted into a container that runs **forever**! Keeping a live container holding the unseal key and root token defeats the entire point of separating initialization from runtime. In my architecture, `vault-init` is a **one-shot job (`restart: "no"`)**: it runs once at startup, unseals Vault, provisions drawers and read-only scoped tokens, and **exits `0`**. Once SyncSpace is up and running, **ZERO running containers mount `vault_init`, and ZERO running containers possess the unseal key or root token!**

### 8.2 The 5-Piece Mental Model of How My Vault Works

Whenever I explain Vault, I break it down into five clear pieces so there is zero confusion:

1. **`/vault/file` (`vault_data` Docker volume)**: Persistent disk storage where Vault stores all secrets encrypted at rest with **AES-256-GCM**. If someone steals the raw `vault_data` volume off disk, all they get is unreadable ciphertext.
2. **The Master Key**: Lives **strictly inside `syncspace-vault`'s RAM** — it is NEVER written to disk in plaintext! It is what encrypts and decrypts everything in `/vault/file`. The exact millisecond `syncspace-vault` stops or restarts, RAM is wiped, the Master Key vanishes, and Vault wakes up **SEALED** (returning HTTP `503` to every secret request).
3. **The Unseal Key**: Created once on the very first boot and saved into `/vault/init/keys` inside the `vault_init` volume (mounted ONLY by `vault-init`). Its job is to decrypt the encrypted keyring inside `/vault/file` so Vault can reload the exact same Master Key back into RAM!
4. **The Root Token**: Also created once on first boot and saved inside `/vault/init/keys`. It is Vault's admin key, used ONLY by `vault-init` while configuring KV v2, audit logging, drawers, policies, and per-service tokens — never handed to any application container!
5. **Drawers & Per-Service Read-Only Tokens**: Logical KV v2 paths (`secret/data/auth`, `secret/data/backend`, `secret/data/orchestrator`) paired with three isolated Docker volumes (`vault_token_auth`, `vault_token_backend`, `vault_token_orchestrator`). Each service mounts ONLY its own token volume read-only (`:ro`) at `/run/vault/token`, and each token's policy allows `read` on ONLY its own drawer!

### 8.3 `services/vault/config.hcl` — Every Single Line Explained

```hcl
# services/vault/config.hcl
storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

ui = false
disable_mlock = true
```

Let me explain all four choices — especially the two an evaluator will immediately point at:

- **`storage "file" { path = "/vault/file" }`**: Runs Vault in real Server Mode backed by persistent encrypted disk files (`vault_data:/vault/file`).
- **`listener "tcp" { address = "0.0.0.0:8200"; tls_disable = true }`**: Why is `tls_disable = true` safe here? Because in `docker-compose.yml` (lines 33–35 and 202–217), `syncspace-vault` publishes **zero host ports** and is attached ONLY to the `vault` Docker bridge network marked **`internal: true`** (no host routing, no internet routing, not even Nginx or Neko can reach it). Only `vault`, `vault-init`, `auth`, `backend`, `backend-migrate`, and `orchestrator` sit on that private network.
- **`ui = false`**: Completely disables Vault's built-in web UI so there is zero browser-facing dashboard attack surface.
- **`disable_mlock = true` (42 Rootless Docker Edge Case!)**: Normally, Vault calls Linux's `mlock()` syscall to lock its RAM pages so the kernel can never swap the Master Key out to disk swap space. However, 42 school workstations run **rootless Docker**, where containers cannot acquire `IPC_LOCK` and `RLIMIT_MEMLOCK` is strictly capped — so `mlock()` fails immediately with `ENOMEM` and Vault refuses to start! Setting `disable_mlock = true` (and commenting out `cap_add: [IPC_LOCK]` in `docker-compose.yml` lines 208–209) allows Vault to boot cleanly in rootless Docker while preserving full **AES-256-GCM disk encryption**, seal/unseal semantics, least-privilege policies, and audit logging.

### 8.4 `services/vault/init.sh` — Line-by-Line Walkthrough of the Initializer

In `docker-compose.yml` (lines 227–249), `vault-init` runs `hashicorp/vault:1.21` with `restart: "no"` and `entrypoint: ["/bin/sh", "/vault/init.sh"]`. Notice a critical dependency detail in `docker-compose.yml` (lines 245–247):

```yaml
depends_on:
  vault:
    condition: service_started
```

**Why `service_started` and NOT `service_healthy`?** Look at `vault`'s healthcheck (line 219): `test: ["CMD", "vault", "status"]`. The `vault status` command returns exit code `0` (healthy) **ONLY AFTER Vault is unsealed**! When Vault is still sealed, `vault status` exits with code `2` (unhealthy). If `vault-init` waited for `vault: service_healthy`, Vault would wait forever for `vault-init` to unseal it while `vault-init` waited forever for Vault to become healthy — a classic deadlock! Waiting for `service_started` breaks that deadlock cleanly, and then `auth`, `backend`, `backend-migrate`, and `orchestrator` all wait on `vault-init: condition: service_completed_successfully`.

Now let's walk through `services/vault/init.sh` from line 1 to line 73:

**Step 1 — Safe Shell Header & Waiting for Vault TCP Readiness (lines 1–9):**
```sh
#!/bin/sh
set -eu

export VAULT_ADDR="http://vault:8200"
KEYS_FILE="/vault/init/keys"

until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
  sleep 1
done
```
- `#!/bin/sh` because `hashicorp/vault` is Alpine-based (BusyBox `sh`, not Bash).
- `set -eu`: `-e` exits immediately if any command fails; `-u` exits immediately if an unset variable is referenced (catching typos or missing required env vars like `DATABASE_URL`!).
- Why `until vault status >/dev/null 2>&1 || [ $? -eq 2 ]`? Because `vault status` uses three distinct exit codes:
  - `0` = Vault is listening, initialized, AND unsealed.
  - `2` = Vault is listening, initialized/uninitialized, and **SEALED** — which is completely normal on boot and means Vault is ready for us!
  - `1` = Connection refused (Vault is still booting) or real error.
  So the loop sleeps 1 second while exit code is `1`, and breaks the instant exit code is `0` or `2`!

**Step 2 — Idempotent First-Boot Initialization & Unsealing (lines 11–23):**
```sh
if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
  umask 077
  vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"
  echo "vault-init: initialized Vault"
fi

UNSEAL_KEY=$(grep '^Unseal Key 1:' "$KEYS_FILE" | awk '{print $4}')
ROOT_TOKEN=$(grep '^Initial Root Token:' "$KEYS_FILE" | awk '{print $4}')

if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
  vault operator unseal "$UNSEAL_KEY" >/dev/null
  echo "vault-init: unsealed Vault"
fi
```
- On the **very first boot** (`"initialized": true` is absent): `umask 077` ensures `$KEYS_FILE` (`/vault/init/keys`) is created with `0600` permissions (readable/writable ONLY by owner, zero group/world access), and `vault operator init -key-shares=1 -key-threshold=1` generates the Master Key, encrypts it with 1 Unseal Key share, creates the Initial Root Token, and writes them to `/vault/init/keys`.
- On **every subsequent restart** (`"initialized": true` is already true): it skips init completely and reads the saved `UNSEAL_KEY` and `ROOT_TOKEN` from `/vault/init/keys` using `grep` + `awk '{print $4}'` (`Unseal` `$1`, `Key` `$2`, `1:` `$3`, `<key>` `$4`).
- If Vault is currently sealed (`"sealed": true` — true after every Vault restart!), `vault operator unseal "$UNSEAL_KEY"` unlocks the Master Key back into Vault's RAM! If Vault was already unsealed, it safely skips unsealing.

**Step 3 — Enabling KV v2 & The Security Camera Audit Log (lines 25–28):**
```sh
export VAULT_TOKEN="$ROOT_TOKEN"

vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true
```
- Exports `ROOT_TOKEN` so the Vault CLI authenticates for the remainder of `init.sh`.
- Enables the **KV v2** secrets engine at `secret/` (versioned key-value store) and enables **file audit logging** to `/vault/logs/audit.log` (`vault_logs` volume).
- Notice `|| true`: on the second run of `make up`, both are already enabled, so Vault returns a non-zero "already enabled" error. Because `set -e` is active, `|| true` makes both lines idempotent!
- **Audit Log Privacy Detail**: Vault automatically **HMAC-SHA256 hashes** every token and sensitive secret value before writing JSON lines to `/vault/logs/audit.log` — so the audit log proves *who* accessed *which path* and whether Vault returned `200` or `403`, without ever leaking plaintext secrets into the log file!

**Step 4 — Idempotent Cryptographic Generation of `JWT_SECRET` & `ORCHESTRATOR_API_TOKEN` (lines 30–38):**
```sh
JWT_SECRET=$(vault kv get -field=JWT_SECRET secret/auth 2>/dev/null || true)
if [ -z "$JWT_SECRET" ]; then
  JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

ORCH_TOKEN=$(vault kv get -field=ORCHESTRATOR_API_TOKEN secret/orchestrator 2>/dev/null || true)
if [ -z "$ORCH_TOKEN" ]; then
  ORCH_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi
```
Look at why this edge case matters so much:
- Neither `JWT_SECRET` nor `ORCHESTRATOR_API_TOKEN` needs to be hardcoded in `.env`! Vault generates them automatically from the Linux kernel CSPRNG (`head -c 32 /dev/urandom` = 32 bytes = **256 bits** of entropy, formatted by `od -An -tx1 | tr -d ' \n'` into a clean 64-character hex string — zero spaces, zero newlines!).
- **Restart edge case**: Before generating a new secret, I try to read the existing value from Vault first (`vault kv get ... || true`). If it ALREADY exists in `/vault/file`, I reuse it! Why? Because if `init.sh` generated a brand-new `JWT_SECRET` on every `make up`, every logged-in user's JWT would suddenly break after a restart! Preserving existing values keeps sessions stable across restarts while still picking up updated `.env` values like `GOOGLE_CLIENT_ID`!

**Step 5 — Filling the 3 Least-Privilege Drawers (lines 40–53):**
```sh
vault kv put secret/auth \
  JWT_SECRET="$JWT_SECRET" \
  DATABASE_URL="$DATABASE_URL" \
  ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}" \
  GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}" \
  GOOGLE_CLIENT_SECRET="${GOOGLE_CLIENT_SECRET:-}" \
  GOOGLE_REDIRECT_URI="${GOOGLE_REDIRECT_URI:-}" > /dev/null

vault kv put secret/backend \
  DATABASE_URL="$DATABASE_URL" \
  ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" > /dev/null

vault kv put secret/orchestrator \
  ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" > /dev/null
```
Look closely at the **principle of least privilege** AND the shell variable syntax:
- `secret/auth` gets **6 secrets**: `JWT_SECRET`, `DATABASE_URL`, `ADMIN_BOOTSTRAP_EMAIL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`. Notice it does **NOT** get `ORCHESTRATOR_API_TOKEN` — `auth` has no business spawning Neko browsers!
- `secret/backend` gets **2 secrets**: `DATABASE_URL` and `ORCHESTRATOR_API_TOKEN`. Notice it does **NOT** get `JWT_SECRET` or `GOOGLE_CLIENT_SECRET` — `backend` can NEVER forge JWTs or impersonate our Google OAuth app!
- `secret/orchestrator` gets **1 secret**: ONLY `ORCHESTRATOR_API_TOKEN`. It does **NOT** get `DATABASE_URL` or `JWT_SECRET` — even though it talks to the Docker socket proxy, it cannot touch PostgreSQL or Auth!
- **Why `"$DATABASE_URL"` has no `:-`, while `"${GOOGLE_CLIENT_ID:-}"` DOES have `:-`?** Because `set -u` is active! `DATABASE_URL` is mandatory — if it's missing, the script MUST abort immediately. `ADMIN_BOOTSTRAP_EMAIL` and the Google OAuth variables are optional — `:-` substitutes an empty string `""` when unset so the script never crashes if Google OAuth isn't configured!
- And `> /dev/null` silences Vault CLI's metadata output.

**Step 6 — Writing Read-Only KV v2 Policies & Minting Isolated `0400` Tokens (lines 55–73):**
```sh
for svc in auth backend orchestrator; do
  vault policy write "$svc" - >/dev/null <<EOF
path "secret/data/${svc}" {
  capabilities = ["read"]
}
EOF

  token_file="/vault/tokens/${svc}/token"
  if [ -s "$token_file" ]; then
    vault token revoke "$(cat "$token_file")" >/dev/null 2>&1 || true
  fi

  umask 077
  vault token create -policy="$svc" -orphan -period=768h -display-name="$svc" -field=token > "$token_file"
  chown 1000:1000 "$token_file"
  chmod 0400 "$token_file"
done

echo "vault-init: done!"
```
Every single flag in that loop is intentional:
- **Why `path "secret/data/${svc}"` (with `/data/`) instead of `secret/${svc}`?** Because KV **v2** splits every secret internally into two API prefixes: `secret/data/<name>` (actual secret values) and `secret/metadata/<name>` (versions, delete, destroy). The `vault kv put secret/auth` CLI automatically inserts `/data/` for convenience, **but Vault HCL policies and raw HTTP `fetch()` calls do NOT** — you MUST include `/data/` explicitly!
- **`capabilities = ["read"]` ONLY**: Even if `syncspace-auth` itself were compromised, it CANNOT modify (`update`), create (`create`), or erase (`delete`) its own drawer — Vault rejects any write with `403 permission denied`!
- **Revoking the old token on re-run (`if [ -s "$token_file" ]`)**: If `make up` runs again, `init.sh` revokes the previous service token before minting a fresh one so old orphaned tokens don't accumulate inside Vault!
- **`-orphan`**: Detaches the service token from the Root Token's parent hierarchy so revoking or cycling a root token never accidentally kills live service tokens.
- **`-period=768h`** (32 days): Makes the token a periodic renewable token with a long comfortable lifetime instead of expiring abruptly mid-demo.
- **`-display-name="$svc"`**: Tags every Vault audit log entry with `"auth"`, `"backend"`, or `"orchestrator"` so the security camera clearly shows *which* service made each request!
- **`-field=token`**: Outputs ONLY the raw token string with no pretty table formatting, ready for `load-secrets.mjs` to `readFileSync().trim()`.
- **`chown 1000:1000` + `chmod 0400`**: Matches non-root `USER node` (UID 1000) inside `auth`, `backend`, and `orchestrator` so the app user can read its own token (`0400` = owner read-only, zero write permission, zero access for anyone else), AND `docker-compose.yml` mounts the volume read-only (`vault_token_auth:/run/vault:ro`) for a second layer of protection!
- Finally, `vault-init` prints `vault-init: done!` and **exits `0`** — vanishing completely from the running container list!

### 8.5 `services/vault/load-secrets.mjs` — The 32-Line `minishell` Entrypoint

All four secret-consuming containers (`auth`, `backend`, `backend-migrate`, and `orchestrator`) share this exact same 32-line Node 22 loader mounted read-only at `/vault/load-secrets.mjs`:

```js
// services/vault/load-secrets.mjs
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const addr = process.env.VAULT_ADDR ?? 'http://vault:8200';
const secretPath = process.env.VAULT_SECRET_PATH;
const tokenFile = process.env.VAULT_TOKEN_FILE ?? '/run/vault/token';
const [cmd, ...args] = process.argv.slice(2);

const token = readFileSync(tokenFile, 'utf8').trim();

const response = await fetch(`${addr}/v1/${secretPath}`, {
  headers: { 'X-Vault-Token': token },
});

if (!response.ok) {
  console.error(`[vault] Failed to read ${secretPath}: HTTP ${response.status}`);
  process.exit(1);
}

const body = await response.json();
const secrets = body.data.data;

console.log(`[vault] loaded ${Object.keys(secrets).length} secrets from ${secretPath}`);

const child = spawn(cmd, args, {
  stdio: 'inherit',
  env: { ...process.env, ...secrets },
});

process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
child.on('exit', (code) => process.exit(code ?? 1));
```

Walk through every single detail of how this works:

1. **Why `.mjs` extension and top-level `await`?** `services/vault/` intentionally has NO `package.json` and ZERO npm dependencies. Giving the file the `.mjs` extension tells Node 22 to treat it as an ES Module automatically, which unlocks both `import` syntax and **top-level `await`**! Because `fetch()` is asynchronous, top-level `await` pauses the script cleanly until Vault answers with the decrypted secrets — guaranteeing `spawn()` NEVER runs before `secrets` are in hand!
2. **Reading CLI arguments (`const [cmd, ...args] = process.argv.slice(2)`)**: In `docker-compose.yml` for `auth`, `entrypoint: ["node", "/vault/load-secrets.mjs"]` and `command: ["node", "src/server.js"]`. So `process.argv` is `['node', '/vault/load-secrets.mjs', 'node', 'src/server.js']`. Slicing from index 2 yields `cmd = 'node'` and `args = ['src/server.js']`! For `backend-migrate`, the exact same script runs `cmd = 'npx'`, `args = ['prisma', 'migrate', 'deploy']`!
3. **Why `body.data.data` (nested TWICE)?** In Vault's HTTP KV v2 response, the outer `body.data` holds `{ data: { JWT_SECRET: "...", ... }, metadata: { version: 1, ... } }`. So `body.data.data` extracts the actual key-value secret map!
4. **Zero secret leakage in logs**: `console.log` prints ONLY `[vault] loaded 6 secrets from secret/data/auth` — NEVER a single secret value or even key name into stdout/Logstash!
5. **The `minishell` (`fork` + `execve`) Process-Tree Magic**: Look at `spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...secrets } })`:
   - PID 1 inside `syncspace-auth` is `node /vault/load-secrets.mjs node src/server.js`. Its container base environment (from `docker-compose.yml`) contains ONLY non-sensitive config (`NODE_ENV=production`, `PORT=4000`, `VAULT_SECRET_PATH=secret/data/auth`, `COOKIE_PATH=/api/auth`, `CORS_ORIGIN=...`).
   - `load-secrets.mjs` spawns the child process `node src/server.js` passing `{ ...process.env, ...secrets }` privately into the child's kernel `envp` in RAM!
   - **Result**: If an evaluator runs `docker inspect syncspace-auth` OR `docker compose exec auth env`, **BOTH show ZERO `JWT_SECRET`, ZERO `DATABASE_URL`, and ZERO `GOOGLE_CLIENT_SECRET`!** Those secrets exist ONLY in the running child process's private memory!
   - `stdio: 'inherit'` connects the child's stdout/stderr directly to PID 1 so `docker compose logs auth` and Logstash/GELF see every Fastify log line normally.
6. **Clean signal forwarding & exit code mirroring**: Because `load-secrets.mjs` is PID 1, Docker sends `SIGTERM` to it on `docker compose down`. Forwarding `SIGTERM` and `SIGINT` to `child.kill(...)` lets `server.js` close Fastify and PostgreSQL gracefully. And `child.on('exit', (code) => process.exit(code ?? 1))` ensures if `server.js` crashes (or is killed by a signal where `code` is `null`), PID 1 exits non-zero (`1`) so Docker's `restart: unless-stopped` knows to restart the container!

### 8.6 Every Vault Edge Case & Tough Evaluator Question

1. **What if a hacked `syncspace-backend` tries to steal `JWT_SECRET` from Vault?**
   Inside `backend`, the attacker reads `/run/vault/token` and calls `GET http://vault:8200/v1/secret/data/auth`. Vault evaluates the `backend` policy (which grants `read` ONLY on `secret/data/backend`), immediately returns **`HTTP 403 permission denied`**, and writes an HMAC-hashed `403` entry into `/vault/logs/audit.log` tagged `display_name: "backend"`!
2. **What if a hacked `syncspace-auth` tries to overwrite or delete `secret/data/auth`?**
   Vault checks the `auth` policy (`capabilities = ["read"]` only) and immediately blocks any `POST`, `PUT`, or `DELETE` with **`HTTP 403 permission denied`**!
3. **What happens if `syncspace-vault` restarts?**
   Vault's RAM is wiped, the Master Key evaporates, and Vault automatically wakes up **SEALED** (`vault status` exits `2`, API returns `503`). Running `make up` (or `docker compose up -d vault-init`) re-runs `vault-init`, which detects `"initialized": true` and `"sealed": true`, unseals Vault using `/vault/init/keys`, preserves the exact same `JWT_SECRET` and `ORCHESTRATOR_API_TOKEN`, and exits `0` again!
4. **Honest trade-offs if an evaluator pushes even deeper (no 24/7 unseal loop, no retry loop in `load-secrets.mjs`, direct write to `/vault/init/keys`):**
   - *No 24/7 unseal daemon*: Deliberate security choice! Keeping `vault_init` (Unseal Key + Root Token) out of every long-running container is strictly more secure than a 24/7 auto-unseal sidecar. In a real cloud production cluster, we'd replace `vault-init` unsealing with **Vault Auto-Unseal backed by AWS KMS / GCP Cloud KMS / Azure Key Vault** (which requires external cloud hardware unavailable in local 42 Docker).
   - *No retry loop inside `load-secrets.mjs`*: `docker-compose.yml` enforces `depends_on: vault-init: condition: service_completed_successfully`, so Vault is already unsealed before `load-secrets.mjs` starts; and if Vault is temporarily unavailable during a manual restart, `load-secrets.mjs` fails fast (`exit 1`) and Docker's `restart: unless-stopped` retries cleanly at the container supervisor level instead of hiding errors.
   - *Direct redirect `> "$KEYS_FILE"` on first boot*: On a local Docker volume, if someone `Ctrl+C`s during the exact 100ms of first-ever `vault operator init`, `docker compose down -v` cleanly resets the fresh volume; in production, writing to `"$KEYS_FILE.tmp"` and doing an atomic `mv "$KEYS_FILE.tmp" "$KEYS_FILE"` makes first-boot key creation atomic too.

---

## Chapter 9: The Perimeter Around My Services — Nginx, ModSecurity WAF, Log Scrubbing, and Neko Isolation

My `services/auth/` and `services/vault/` don't live in a vacuum — they sit behind our hardened Nginx edge gateway (`infra/nginx/conf.d/default.conf.template` and `docker-compose.yml` lines 61–114), and knowing exactly how the edge integrates with my auth routes completes the whole story:

1. **HTTPS Everywhere on External Connections**: Nginx binds strictly to `127.0.0.1:8443` (HTTPS) and `127.0.0.1:8080` (which returns `301` permanent redirect to `https://$host:8443$request_uri`). And yes — `localhost` with self-signed TLS is 100% compliant with the `ft_transcendence` subject (the subject requires HTTPS for external connections to the backend and never requires buying a public domain name!).
2. **OWASP ModSecurity WAF in Blocking Mode**: `MODSEC_RULE_ENGINE: "On"` inspects every incoming request on port `8443` against the OWASP Core Rule Set (SQLi, XSS, path traversal), while explicitly allowing `GET HEAD POST OPTIONS PATCH DELETE` so my `PATCH /api/rbac/admin/users/:userId` and `DELETE /api/rbac/admin/users/:userId` endpoints work cleanly!
3. **Selective Brute-Force Rate Limiting (`20r/m`, `burst=10`, `429`)**: Look at `infra/nginx/conf.d/default.conf.template` lines 48–52 & 124–125:
   ```nginx
   map $uri $auth_attempt_key {
       default "";
       "~^/api/auth/(login|register)/?$" $binary_remote_addr;
   }
   limit_req_zone $auth_attempt_key zone=auth_attempts:10m rate=20r/m;
   ```
   How clever is that? Only `POST /api/auth/login` and `POST /api/auth/register` are rate-limited (`20 requests/minute`, `burst=10 nodelay`, returning `429 Too Many Requests`), while `/api/auth/refresh`, `/api/auth/logout`, `/api/auth/me`, and `/api/auth/google` produce an empty key so normal users refreshing pages never get rate-limited!
4. **Strict Route Prefix Firewall**:
   - `location /api/auth/` proxies to `http://syncspace_auth/auth/` (`client_max_body_size 1m`).
   - `location /api/rbac/` proxies to `http://syncspace_auth/rbac/` (`client_max_body_size 1m`).
   - Because Nginx NEVER creates a location pointing to `auth:4000/internal/` or `auth:4000/docs` or `auth:4000/health`, those internal routes are **100% unreachable from the outside world**!
5. **Zero Secret Leakage Into Access Logs or Elasticsearch**:
   - `log_format syncspace_json` logs **`$uri`** (the path WITHOUT the query string!), NEVER `$request_uri`! That means Google OAuth callback query strings (`?code=4/0Af...&state=k9Xp2...`) NEVER get written to Nginx access logs or shipped to Elasticsearch/Kibana!
   - `MODSEC_AUDIT_LOG_PARTS: AHZ` intentionally omits request headers (`B`) and request/response bodies (`I`, `J`, `E`) so passwords, `Authorization: Bearer` JWTs, and `Cookie: refresh_token` headers NEVER touch disk or Elasticsearch!
6. **Neko Browser Network Isolation**: Each shared Firefox container launched by the orchestrator joins ONLY the `syncspace-neko` Docker bridge network. It has zero Docker network overlap with `database`, `vault`, or `redis`, and cannot reach `syncspace-auth`, `syncspace-vault`, or `syncspace-postgres`.

---

## Chapter 10: Rapid-Fire "Evaluator Tries to Stump Me" Cheatsheet

If an evaluator tries to throw a curveball tomorrow, here are my crisp, exact answers straight from my code:

1. **"Show me where you prevent mass assignment (a user sending `globalRole: 'ADMIN'` on register)."**
   → `services/auth/src/app.js` lines 16–20 (`ajv.customOptions.removeAdditional: false`) combined with `additionalProperties: false` in `services/auth/src/routes/auth.js` line 71. Fastify rejects the request with `400 Bad Request` before my handler even executes.

2. **"What happens if I try to brute-force which emails exist in your database by measuring login response times?"**
   → Blocked! In `services/auth/src/security/hashing.js` lines 11–25, I pre-compute `dummyHashPromise` at startup and run a full Argon2id verification whenever `storedHash` is null — covering both nonexistent users AND Google-only users (`password_hash IS NULL`).

3. **"Why did you use Argon2id for passwords but SHA-256 for refresh tokens?"**
   → Human passwords are low-entropy and guessable, so Argon2id (64 MiB RAM, 3 passes, 4 lanes, unique salt) makes GPU cracking brutally slow. Refresh tokens are 64 random bytes (`512 bits` of entropy), so brute force is mathematically impossible; SHA-256 prevents raw token leakage if the DB is dumped while staying microsecond-fast.

4. **"If an admin deletes or demotes a user, can that user keep using their 15-minute JWT?"**
   → **No — 0 seconds of delay!** Both `fastify.requireAdmin` (`src/hooks/auth.js` lines 24–39), `GET /auth/me` (`src/routes/auth.js` lines 322–336), and `POST /internal/verify` (`src/routes/internal.js` lines 33–49) verify the HS256 JWT signature first, then query live `auth.users` and return `401` if deleted or the live DB `global_role` and `username`!

5. **"What if two requests try to use the same refresh cookie at the exact same millisecond?"**
   → Impossible to mint two sessions! `POST /auth/refresh` (`src/routes/auth.js` lines 221–234) runs ONE atomic `UPDATE auth.refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW() RETURNING user_id`. PostgreSQL's row lock guarantees only one wins; the loser gets 0 rows, loses its cookie, and receives `401`.

6. **"Can an admin accidentally lock everyone out of the admin dashboard?"**
   → No! `services/auth/src/routes/rbac.js` enforces two anti-lockout guards on both `PATCH` and `DELETE`: an admin cannot demote or delete their own account (`userId === request.user.sub`), AND cannot demote or delete the last remaining admin (`countAdmins(fastify.db) <= 1`, using `COUNT(*)::int`).

7. **"Why is `oauth_state` `SameSite=Lax` while `refresh_token` is `SameSite=Strict`?"**
   → `oauth_state` MUST arrive on the cross-site top-level `GET` redirect coming back from `accounts.google.com` in Hop 3 — `Strict` would drop it and break OAuth with `403`, while `Lax` attaches it ONLY on visible top-level `GET` navigations (never hidden CSRF `POST`s). `refresh_token` is NEVER sent from Google — in Hop 7 Chrome saves it, loads `/home`, and then React on `localhost:8443` fires a 100% same-site `POST /api/auth/refresh`, so `Strict` works cleanly with maximum CSRF defense!

8. **"Why don't you store `oauth_state` in PostgreSQL? Isn't storing it in a cookie insecure?"**
   → It is 100% secure because the cookie is `HttpOnly`, `Secure`, and bound to our origin (`localhost:8443`). An attacker (`evil.com`) trying Login CSRF can neither read Alice's `oauth_state` cookie nor plant a matching cookie into Alice's browser! And we burn the cookie immediately on Hop 3 arrival and compare it with `crypto.timingSafeEqual()` (`safeStateEqual` in `src/routes/oauth.js` lines 19–29).

9. **"Where does `GOOGLE_CLIENT_SECRET` go? Can Chrome ever see it?"**
   → Chrome NEVER sees it. It lives encrypted in Vault `secret/data/auth`, gets loaded into `syncspace-auth`'s child RAM by `load-secrets.mjs`, and is sent ONCE in Hop 4 (`POST https://oauth2.googleapis.com/token`) privately server-to-server inside Docker!

10. **"What if someone creates a Google account with `alice@yahoo.com` without verifying it and tries to hijack Alice's SyncSpace account?"**
    → Blocked at Hop 5 (`src/routes/oauth.js` lines 70 and 233–237)! I check `profile.email_verified === true` strictly and return `403 Google account email must be verified` before Hop 6 ever runs!

11. **"What happens if a Google-only user changes their email on Google, or double-clicks login?"**
    → Hop 6 Branch 1 looks up `(provider='google', provider_user_id=sub)` FIRST using Google's permanent immutable `sub` ID — so email changes never break their account. And both `INSERT INTO auth.oauth_accounts` queries use `ON CONFLICT (provider, provider_user_id) DO NOTHING`, so double-click races never crash with `23505`!

12. **"Prove to me that secrets are NOT inside `docker inspect` or `docker exec env`."**
    → Run `docker inspect syncspace-auth --format '{{json .Config.Env}}'` and `docker compose exec auth env` — ZERO `JWT_SECRET`, ZERO `DATABASE_URL`, ZERO `GOOGLE_CLIENT_SECRET`! Because `load-secrets.mjs` (PID 1) fetches `secret/data/auth` at boot and injects those secrets ONLY into the spawned child `node src/server.js`'s private RAM via `spawn(..., { env: { ...process.env, ...secrets } })`.

13. **"Prove to me that Vault enforces least privilege — what if `backend` is hacked?"**
    → `backend` mounts only `vault_token_backend`, whose policy allows `read` ONLY on `secret/data/backend` (`DATABASE_URL` + `ORCHESTRATOR_API_TOKEN`). Running a live `fetch("http://vault:8200/v1/secret/data/auth")` with `backend`'s token returns **`HTTP 403 permission denied`** AND logs the failed intrusion attempt in `/vault/logs/audit.log`!

14. **"Why is `disable_mlock = true` in `services/vault/config.hcl`?"**
    → 42 workstations run rootless Docker where `RLIMIT_MEMLOCK` is capped and `IPC_LOCK` is denied, causing `mlock()` to fail with `ENOMEM`. Setting `disable_mlock = true` lets Vault run in full Server Mode with AES-256-GCM disk encryption, seal/unseal protection, read-only per-service policies, and audit logging inside rootless Docker.

15. **"Why did you remove `vault-unseal`? What happens when Vault restarts?"**
    → Because a 24/7 `vault-unseal` container would have to keep the `vault_init` volume (Unseal Key + Root Token) mounted forever! By making `vault-init` a one-shot job (`restart: "no"`) that exits `0`, **zero running containers** ever hold the Unseal Key or Root Token. When Vault restarts, it intentionally auto-seals (RAM Master Key wiped), and running `make up` (or `docker compose up -d vault-init`) unseals it cleanly while preserving the exact same `JWT_SECRET` and `ORCHESTRATOR_API_TOKEN`!
