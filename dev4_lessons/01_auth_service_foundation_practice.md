# Task 1: Auth Service Foundation (Practice)

> **What You Will Build Today:** Your brand-new, standalone **`services/auth`** microservice running on **Node.js 22 + Fastify** inside Docker (as non-root `USER node`), connected to PostgreSQL via a **Connection Pool**, owning its own isolated **`auth` schema**, with a real **`GET /health`** check and interactive **Swagger UI** at `http://localhost:4000/docs`.  
> **Live Hack Labs Included:**
> - **Lab A:** You will write a **vulnerable SQL query on purpose**, **hack your own server** with `' OR '1'='1`, see all rows leak live, and then **fix it with `$1`**!
> - **Lab B:** You will **kill PostgreSQL while `auth` is running** and watch your `GET /health` catch the outage honestly (`503`) — then recover automatically!
>
> **How to Use This Tutorial:** Create each folder and file by hand, copy/type the code carefully, read the **Line-by-Line Breakdown** under every file so every single symbol makes sense, then run the verification commands at the end!

---

## Before We Code: The Folder Map You Are Creating

Run this single command from the root of your repository (`/home/aabouriz/Desktop/lessons/SyncSpace`) to create the clean directory structure:

```bash
mkdir -p services/auth/src/routes services/auth/src/migrations
```

After Task 1, your new service folder will look like this:

```text
services/auth/
├── Dockerfile                        # Builds your lean, non-root Node 22 container
├── .dockerignore                     # Keeps node_modules & junk out of Docker builds
├── package.json                      # Recipe of dependencies & scripts (like Makefile!)
└── src/
    ├── config.js                     # Reads settings (PORT, DATABASE_URL) safely
    ├── db.js                         # PostgreSQL Connection Pool (pg.Pool) + auto-creates 'auth' schema
    ├── migrations/
    │   └── 001_init_auth_schema.sql  # SQL that creates your isolated 'auth' schema & base table
    ├── routes/
    │   └── health.js                 # GET /health (runs real SELECT 1 ping!)
    ├── app.js                        # Fastify factory (Swagger + routes)
    └── server.js                     # Entry point: starts DB -> starts Fastify -> graceful shutdown
```

---

## Step 1 — `services/auth/package.json` (Your Project Recipe)

Create **`services/auth/package.json`**:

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
    "@fastify/swagger": "^9.4.2",
    "@fastify/swagger-ui": "^5.2.2",
    "fastify": "^5.2.1",
    "pg": "^8.13.3"
  }
}
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **`"type": "module"`**: Tells Node.js we are using **ESM** (**E**CMA**S**cript **M**odules) — meaning `import ... from '...'` and `export ...` (clean modern JS, just like `#include` in C/C++!).
- **`"scripts"`**: Shortcuts you can run with `npm start` or `npm run dev` (just like targets in a `Makefile`!).
  - `node --watch src/server.js` automatically restarts the server whenever you save a file during development.
- **`"dependencies"`**: The 4 minimal, pure-JavaScript packages we need for Task 1:
  - **`fastify`**: Your HTTP server, router, JSON Schema validator, and structured JSON logger (replaces 2,000 lines of C++98 `webserv`!).
  - **`@fastify/swagger` + `@fastify/swagger-ui`**: Reads your Fastify route schemas and builds the clickable **OpenAPI / Swagger** test dashboard at `/docs`.
  - **`pg`**: The official PostgreSQL driver with **Connection Pooling** (`pg.Pool`) and parameterized `$1` queries.
  - `^5.2.1`: The `^` ("caret") means *"version 5.2.1 or any compatible 5.x bugfix/minor update, never a breaking 6.0"*.

---

## Step 2 — `services/auth/src/config.js` (Centralized Settings)

Create **`services/auth/src/config.js`**:

```js
export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port,
    host: '0.0.0.0',
    databaseUrl,
  };
}
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **`export function loadConfig()`**: `export` makes this function usable by other files via `import { loadConfig } from './config.js'` (like declaring a function in a `.hpp` header in C++!).
- **`process.env.PORT`**: Remember `char **envp` / `getenv("PORT")` from your C **Minishell**? `process.env` is Node.js's exact equivalent!
- **`?? 4000`** *(Nullish Coalescing Operator)*: Means *"if `process.env.PORT` is missing (`undefined` or `null`), use `4000` instead."*
- **`Number(...)`**: Environment variables are ALWAYS strings (`"4000"`). `Number()` converts `"4000"` -> integer `4000` (like `atoi()` in C!).
- **`if (!databaseUrl) throw new Error(...)`**: **Fail Fast!** If someone forgets `DATABASE_URL`, crash immediately with a loud, clear message instead of failing mysteriously later. *(On Day 5, `loadConfig()` is the exact single place where we'll plug in **HashiCorp Vault**!)*
- **`host: '0.0.0.0'`**: Remember **Inception** & **Webserv**! Inside Docker, binding to `127.0.0.1` means ONLY the container itself can reach the server. Binding to `0.0.0.0` listens on ALL container network interfaces so Docker port mapping & Nginx can reach port `4000`!

---

## Step 3 — `services/auth/src/migrations/001_init_auth_schema.sql` (Your Isolated `auth` Schema!)

Create **`services/auth/src/migrations/001_init_auth_schema.sql`**:

```sql
-- Dedicated schema owned 100% by services/auth (zero Prisma migration drift!)
CREATE SCHEMA IF NOT EXISTS auth;

-- Global roles enum (Layer 1 of our Dual-Layer RBAC)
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

-- Core identity table inside YOUR isolated 'auth' schema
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
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **`CREATE SCHEMA IF NOT EXISTS auth;`**: Creates your private "locked room" inside PostgreSQL! Dev 3's Prisma only looks at `public`, so his migrations will NEVER clash with yours (**Theory Step 1**!). `IF NOT EXISTS` makes this script **idempotent** — meaning you can safely restart `auth` 100 times and it will never crash saying *"already exists"*.
- **`DO $$ ... END $$;`**: PostgreSQL doesn't support `CREATE TYPE IF NOT EXISTS`, so this tiny block checks PostgreSQL's internal catalog (`pg_type` + `pg_namespace`) and creates `auth.global_role` (`'USER'` or `'ADMIN'`) only if it doesn't exist yet!
- **`id UUID PRIMARY KEY DEFAULT gen_random_uuid()`**: Every user gets an unguessable 128-bit **UUID** generated automatically by PostgreSQL (impossible for hackers to enumerate `/users/1`, `/users/2`, `/users/3`!).
- **`NOT NULL UNIQUE`** on `username` and `email`: Enforced directly by PostgreSQL even if two users hit register at the exact same millisecond (**concurrency safety** required by `ft_transcendence.pdf`!).
- **`password_hash TEXT`** *(notice NO `NOT NULL`!)*: Left nullable on purpose so **Day 4 OAuth users** (who log in with Google/42 without setting a local password) fit cleanly!
- **`TIMESTAMPTZ`**: Timestamp *with Time Zone* (always UTC-safe!).

---

## Step 4 — `services/auth/src/db.js` (Your Connection Pool + Startup Schema Runner)

Create **`services/auth/src/db.js`**:

```js
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

// Find the directory where THIS file (db.js) lives — ESM equivalent of __dirname
const currentDir = path.dirname(fileURLToPath(import.meta.url));

export function createDatabase(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,                    // Keep at most 10 open connections (never hit Postgres max_connections!)
    idleTimeoutMillis: 30_000,  // Close unused idle connections after 30s
    connectionTimeoutMillis: 5_000, // Fail fast if Postgres is unreachable for 5s
  });

  // Prevent unhandled pool errors from crashing Node unexpectedly
  pool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err.message);
  });

  async function initSchema() {
    const sqlPath = path.join(currentDir, 'migrations', '001_init_auth_schema.sql');
    const sql = await fs.readFile(sqlPath, 'utf8');
    await pool.query(sql);
  }

  async function ping() {
    await pool.query('SELECT 1');
  }

  async function close() {
    await pool.end();
  }

  return {
    pool,
    query: (text, params) => pool.query(text, params),
    initSchema,
    ping,
    close,
  };
}
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **`import fs from 'node:fs/promises';`**: Built-in Node.js file reader that works with `async`/`await` (non-blocking — never freezes the Event Loop!). Notice the `node:` prefix explicitly means *"built into Node.js, not from npm"*.
- **`const { Pool } = pg;`** *(Destructuring)*: Pulls `Pool` out of the `pg` object (shorthand for `const Pool = pg.Pool;`).
- **`max: 10`**: Remember **Quiz Q6**! This caps our service at 10 reusable connections so 1,000 simultaneous requests wait in a tiny queue instead of crashing PostgreSQL with `FATAL: too many clients already`!
- **`30_000`**: In modern JS, underscores inside numbers are just visual separators (`30_000` == `30000`) to make milliseconds easier to read!
- **`async function initSchema()`**: Reads our `.sql` file asynchronously (`await fs.readFile(...)`) and runs it against PostgreSQL (`await pool.query(sql)`).
- **`async function ping()`**: Runs `SELECT 1` — the simplest possible real database query — used by `GET /health` (**Quiz Q7**!).
- **`query: (text, params) => pool.query(text, params)`** *(Arrow Function)*: Clean helper so the rest of our app calls `db.query('SELECT ... WHERE id = $1', [id])` directly.

---

## Step 5 — `services/auth/src/routes/health.js` (Your Honest Health Check Route)

Create **`services/auth/src/routes/health.js`**:

```js
export async function healthRoutes(fastify) {
  fastify.get(
    '/health',
    {
      schema: {
        tags: ['System'],
        summary: 'Check Auth service and PostgreSQL health',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              database: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              database: { type: 'string' },
            },
          },
        },
      },
    },
    async (_request, reply) => {
      try {
        await fastify.db.ping();
        return reply.code(200).send({
          status: 'ok',
          service: 'syncspace-auth',
          database: 'connected',
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        fastify.log.error({ err }, 'Database health check failed');
        return reply.code(503).send({
          status: 'error',
          service: 'syncspace-auth',
          database: 'disconnected',
        });
      }
    },
  );
}
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **`export async function healthRoutes(fastify)`**: In Fastify, every group of routes is a **plugin function** that receives the `fastify` server instance and registers routes on it.
- **`fastify.get('/health', { schema: ... }, handler)`**:
  - Registers `GET /health`.
  - **`schema.response`**: Does **TWO** awesome jobs at once:
    1. Automatically documents the `200` and `503` responses in **Swagger (`/docs`)**!
    2. **Security serializer (Stage 4 of Fastify's pipeline!):** Fastify ONLY sends the exact fields listed under `properties` — so even if you accidentally included a secret field in the object, Fastify strips it out!
- **`async (_request, reply) => { ... }`**:
  - `_request` (underscore prefix is a JS convention meaning *"this parameter exists, but I don't need to use it here"*).
  - `reply` is how you set the HTTP status code (`reply.code(200)`) and send JSON (`send({...})`).
- **`try { await fastify.db.ping(); } catch (err) { ... }`**:
  - Just like C++ `try / catch`! If PostgreSQL is alive, `ping()` succeeds -> **`200 OK`**.
  - If PostgreSQL crashed or disconnected, `ping()` throws -> `catch` catches it, logs the error cleanly (in JSON!), and honestly replies **`503 Service Unavailable`** (**Quiz Q7**!).

---

## Step 6 — `services/auth/src/app.js` (Your Fastify App Factory)

Create **`services/auth/src/app.js`**:

```js
import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { healthRoutes } from './routes/health.js';

export async function buildApp({ db, logger = true }) {
  const fastify = Fastify({
    logger,
    // Strict validation: reject unknown extra JSON fields (stops Mass Assignment!)
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  // Attach our database helper onto the Fastify instance so all routes can use fastify.db
  fastify.decorate('db', db);

  // Register OpenAPI specification generator
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'SyncSpace Auth Service API',
        description: 'Identity, Authentication, Dual-Layer RBAC & OAuth 2.0 Microservice',
        version: '1.0.0',
      },
    },
  });

  // Register clickable Swagger UI at http://localhost:4000/docs
  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
  });

  // Register routes
  await fastify.register(healthRoutes);

  return fastify;
}
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **Why split `app.js` (factory) from `server.js` (listening on a port)?**
  Because in Day 2 automated tests, our test files can call `const app = await buildApp({ db })` and test every route in memory using `app.inject(...)` **without even opening port 4000**! Super clean engineering habit!
- **`Fastify({ logger, ajv: { customOptions: { removeAdditional: false } } })`**:
  - `logger: true`: Fastify's built-in **Pino** logger prints fast structured JSON logs to stdout — ready for Dev 5's ELK stack!
  - `ajv` (**A**nother **J**SON Schema **V**alidator) is the engine behind **Stage 1 (JSON Schema Validator)** from **Theory Step 3 / Quiz Q4**! Setting `removeAdditional: false` ensures that when a route schema specifies `additionalProperties: false`, Fastify **rejects** tampered extra fields (like `"global_role": "ADMIN"`) loudly with `400 Bad Request` instead of silently ignoring them!
- **`fastify.decorate('db', db)`**: Cleanly attaches `db` to `fastify.db` so every route plugin can access it without ugly global variables.
- **`await fastify.register(...)`**: Loads plugins cleanly in order (Swagger spec -> Swagger UI at `/docs` -> Health routes).

---

## Step 7 — `services/auth/src/server.js` (The Entry Point & Graceful Shutdown)

Create **`services/auth/src/server.js`**:

```js
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { buildApp } from './app.js';

async function start() {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);

  // 1. Verify PostgreSQL connection & ensure isolated 'auth' schema exists
  await db.initSchema();

  // 2. Build the Fastify application
  const fastify = await buildApp({ db });

  // 3. Graceful shutdown on Docker stop (SIGTERM) or Ctrl+C (SIGINT)
  const shutdown = async (signal) => {
    fastify.log.info(`Received ${signal}, shutting down cleanly...`);
    await fastify.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // 4. Start listening on 0.0.0.0:4000
  await fastify.listen({ port: config.port, host: config.host });
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **Look at step 3 (`SIGTERM` / `SIGINT`):** Remember signal handling in **Minishell** and **Inception**?! When you run `docker compose down`, Docker sends `SIGTERM` to PID 1. Without handling `SIGTERM`, Node gets hard-killed after 10 seconds mid-query! With this 6-line handler, Fastify finishes active HTTP requests, closes all PostgreSQL pool connections cleanly (`db.close()`), and exits with code `0` in <100ms!
- **`start().catch(...)`**: If anything fails during boot (missing env var, broken SQL, DB unreachable), print the exact error and exit with code `1` so Docker knows startup failed.

---

## Step 8 — `services/auth/.dockerignore` & `services/auth/Dockerfile`

Create **`services/auth/.dockerignore`**:

```text
node_modules
npm-debug.log
.env
.git
```

Create **`services/auth/Dockerfile`**:

```dockerfile
# Stage 1: Install production dependencies cleanly
FROM node:22-alpine AS deps
WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

# Stage 2: Minimal non-root runtime image
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

COPY --chown=node:node package*.json ./
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node src ./src

# Security hardening (Theory Step 5 / Quiz Q7): NEVER run as root!
USER node

EXPOSE 4000

CMD ["node", "src/server.js"]
```

### Line-by-Line Syntax Breakdown (Linked to Theory!)
- **Multi-stage build (`deps` -> `runner`):** Keeps the final image lean and clean (matches Dev 3's `services/backend/Dockerfile` style!).
- **`--chown=node:node`**: Gives file ownership to the built-in non-root `node` user (UID `1000`).
- **`USER node`**: Remember **Quiz Q7**! Even if an attacker ever gets Remote Code Execution (**RCE**), they are stuck as unprivileged user `node`, NOT `root`!
- **`CMD ["node", "src/server.js"]`**: Runs `node` directly as PID 1 (exec JSON form, NOT shell form `CMD node ...`) so Docker's `SIGTERM` reaches Node directly for clean shutdown (just like your **Inception** PID 1 rule!).

---

## Step 9 — Add `auth` to `docker-compose.yml`

Open **`docker-compose.yml`** and add this service block right below the `backend:` service (around line 240, before `frontend:`):

```yaml
  # ---------- AUTH MICROSERVICE (Dev 4) ----------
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

### Why This `healthcheck` Is Extra Clever!
Look at the `test:` line: `node:22-alpine` does **not** ship with `curl` or `wget` — and installing `curl` gives hackers an extra download tool if they ever compromise the container! Instead, we use **Node 22's built-in `fetch()`** in a one-liner: if `/health` returns `200`, exit `0` (healthy); if it returns `503` or refuses connection, exit `1` (unhealthy)!

---

## Step 10 — Boot It Up & Verify!

Run these commands from the repository root:

```bash
# 1. Validate docker-compose syntax (same check CI runs!)
docker compose config --quiet

# 2. Build and start ONLY postgres and your new auth microservice
docker compose up -d --build postgres auth

# 3. Watch logs to see Fastify boot & connect cleanly (Ctrl+C to exit logs)
docker compose logs -f auth
```

Now run your **4 Core Verification Checks**:

```bash
# Check 1: Hit your live health endpoint
curl -i http://localhost:4000/health
# Expected: HTTP/1.1 200 OK -> {"status":"ok","service":"syncspace-auth","database":"connected",...}

# Check 2: Verify Docker marks syncspace-auth as (healthy) (wait ~15s after boot)
docker compose ps postgres auth

# Check 3: Verify container is NOT running as root!
docker compose exec auth id
# Expected: uid=1000(node) gid=1000(node) ...

# Check 4: Verify YOUR isolated 'auth' schema & 'auth.users' table exist in PostgreSQL!
docker compose exec postgres psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-syncspace}" -c "\dn" -c "\dt auth.*"
# Expected: 'auth' schema listed + 'auth.users' table listed (and Dev 3's 'public' untouched!)
```

*(Note: If Check 4 says `role "postgres" does not exist`, pass your actual `.env` user — e.g., `docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "\dn" -c "\dt auth.*"'`!)*

And open **`http://localhost:4000/docs`** in your browser — click **`GET /health`** -> **`Try it out`** -> **`Execute`**!

---

## HANDS-ON HACK LABS (Break It -> Watch It Fail -> Secure It!)

Do these **two 3-minute experiments** right now — experiencing a real attack and a real outage live burns the concept into your brain permanently!

### Lab A — Hack Yourself with SQL Injection (`' OR '1'='1`), Then Fix It!

1. **Insert 2 test users directly into `auth.users`:**
   ```bash
   docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
     INSERT INTO auth.users (username, email, display_name, global_role)
     VALUES
       ('\''alice'\'', '\''alice@syncspace.local'\'', '\''Alice'\'', '\''USER'\''),
       ('\''superadmin'\'', '\''admin@syncspace.local'\'', '\''Boss Admin'\'', '\''ADMIN'\'')
     ON CONFLICT DO NOTHING;
   "'
   ```

2. **Temporarily add an INTENTIONALLY VULNERABLE route** at the bottom of `services/auth/src/routes/health.js` (inside `healthRoutes`, right before the last `}`):
   ```js
   // TEMPORARY HACK LAB — DO NOT KEEP THIS!
   fastify.get('/lab/unsafe-lookup', async (request) => {
     const name = request.query.name ?? '';
     // DANGER: String concatenation! Never do this in real code!
     const dangerousSql = `SELECT id, username, email, global_role FROM auth.users WHERE username = '${name}'`;
     const result = await fastify.db.query(dangerousSql);
     return { sqlExecuted: dangerousSql, rows: result.rows };
   });
   ```

3. **Rebuild & attack your own server:**
   ```bash
   docker compose up -d --build auth

   # Normal user lookup (only returns alice):
   curl -s "http://localhost:4000/lab/unsafe-lookup?name=alice" ; echo ""

   # HACKER ATTACK! Watch what happens when we pass ' OR '1'='1 (URL-encoded):
   curl -sG --data-urlencode "name=' OR '1'='1" "http://localhost:4000/lab/unsafe-lookup" ; echo ""
   ```
   **LOOK AT THE OUTPUT:** Even though the hacker NEVER knew `superadmin`'s name, your database happily dumped **`alice` AND `superadmin` (and his `ADMIN` role!)** because PostgreSQL executed `WHERE username = '' OR '1'='1'`!

4. **Now FIX IT using parameterized `$1` in the exact same route:**
   Replace the query inside `/lab/unsafe-lookup` with:
   ```js
   const safeSql = 'SELECT id, username, email, global_role FROM auth.users WHERE username = $1';
   const result = await fastify.db.query(safeSql, [name]);
   return { sqlExecuted: safeSql, rows: result.rows };
   ```
   Rebuild (`docker compose up -d --build auth`) and run the **exact same hacker `curl`** again:
   ```bash
   curl -sG --data-urlencode "name=' OR '1'='1" "http://localhost:4000/lab/unsafe-lookup" ; echo ""
   ```
   **BOOM!! `rows: []`!!** The attack is 100% dead!

5. **Clean up the temporary lab route AND the 2 dummy rows:**
   - Delete the `/lab/unsafe-lookup` route from `services/auth/src/routes/health.js` and rebuild (`docker compose up -d --build auth`).
   - Delete the 2 dummy users:
     ```bash
     docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DELETE FROM auth.users WHERE email LIKE '\''%@syncspace.local'\'';"'
     ```

---

### Lab B — Watch Your Healthcheck Catch a Live Database Outage!

```bash
# 1. Confirm healthy right now (200 OK):
curl -i http://localhost:4000/health

# 2. Simulate PostgreSQL crashing mid-day!
docker compose stop postgres

# 3. Hit /health again -> WATCH IT HONESTLY RETURN 503 Service Unavailable!
curl -i http://localhost:4000/health

# 4. Bring PostgreSQL back online:
docker compose start postgres

# 5. Wait 3 seconds and hit /health -> pg.Pool auto-recovers back to 200 OK!
sleep 3 && curl -i http://localhost:4000/health
```

---

## Task 1 Completion Checklist

Before moving to **Task 2: Passwords, Register & Login (Theory)**, confirm ALL 6 boxes:

- [ ] `docker compose up -d --build postgres auth` starts cleanly with zero errors.
- [ ] `curl http://localhost:4000/health` returns `200 OK` (`database: "connected"`).
- [ ] `http://localhost:4000/docs` opens Swagger UI in your browser.
- [ ] `docker compose exec auth id` shows `uid=1000(node)` (NOT `root`).
- [ ] You ran **Lab A** (hacked yourself with `' OR '1'='1`, fixed it with `$1`, and cleaned up `/lab/unsafe-lookup`).
- [ ] You ran **Lab B** (saw `503` when Postgres stopped, then `200` auto-recovery when Postgres restarted).

When you're done (or if you hit any error while building!), tell me right in chat — I'll inspect your files to make sure everything is clean and bug-free, and then we'll unlock **Task 2: Passwords, Register, Login & JWT (Theory)**!

---

## High-Level Architecture Map — What You Built & What Calls What

> **Keep this map handy!** If a teammate or 42 evaluator asks *"Show me what you built in Task 1 and how it works"*, this is your complete X-ray view of `services/auth`.

### 1. File-by-File Inventory (Every File, Function, & Who Uses It)

| File | What Lives Inside It | Who Calls / Uses It | Reused Later In... |
| :--- | :--- | :--- | :--- |
| **`docker-compose.yml`** (`auth:` block) | Runs your container on `database` (internal) + `backend` networks, passes `PORT=4000` & `DATABASE_URL`, waits for `postgres` healthy, and checks `/health` every 10s with Node's `fetch()`. | Docker Compose | **Tasks 2–7** (every single task runs inside this container!) |
| **`services/auth/Dockerfile`** | Builds the lean 2-stage `node:22-alpine` image, installs prod packages, switches to non-root **`USER node`**, and runs `node src/server.js`. | Docker Build | **Tasks 2–7** |
| **`services/auth/package.json`** | Lists your npm libraries (`fastify`, `@fastify/swagger`, `@fastify/swagger-ui`, `pg`) and sets `"type": "module"` (ESM `import`/`export`). | `npm install` & Node | **Tasks 2–6** (we add `argon2`, `@fastify/jwt`, `@fastify/cookie`, `@fastify/cors` here!) |
| **`services/auth/src/config.js`** | **`loadConfig()`** — reads `PORT`, `NODE_ENV`, `DATABASE_URL` from `process.env` (crashes fast if `DATABASE_URL` is missing!). | Called by `server.js` | **Tasks 2–6** (Task 6 plugs **HashiCorp Vault** right into `loadConfig()`!) |
| **`services/auth/src/migrations/001_init_auth_schema.sql`** | Pure SQL that creates your isolated **`auth` schema**, `auth.global_role` enum (`USER`/`ADMIN`), and **`auth.users`** table (with `UUID`, unique `username`/`email`, nullable `password_hash`). | Read & executed by `db.js -> initSchema()` | **Tasks 2–5** (Task 2 stores users in `auth.users`; Tasks 3–5 add `refresh_tokens`, `room_permissions`, `oauth_accounts` inside `auth`!) |
| **`services/auth/src/db.js`** | **`createDatabase(databaseUrl)`** — creates a `pg.Pool` (max 10 connections) and returns `{ pool, query, initSchema, ping, close }`. | Created by `server.js`; attached to Fastify as **`fastify.db`** in `app.js` | **Tasks 2–5** — **EVERY route** calls `fastify.db.query(sql, [params])`! |
| **`services/auth/src/routes/health.js`** | **`healthRoutes(fastify)`** — registers `GET /health`, calls `fastify.db.ping()` (`SELECT 1`), returns `200 OK` or `503 Service Unavailable`. | Registered by `app.js`; called by Docker healthcheck, `curl`, Swagger UI | **Tasks 6–7** (Task 6 adds Vault status here too!) |
| **`services/auth/src/app.js`** | **`buildApp({ db, logger })`** — creates the Fastify server, enables strict `ajv` (`removeAdditional: false`), attaches `fastify.db`, registers Swagger (`/docs`) and all route plugins. | Called by `server.js` | **Tasks 2–6** — Every new plugin (`jwt`, `cookie`, `cors`) and route file (`auth.js`, `rbac.js`, `oauth.js`, `internal.js`) gets registered right here! |
| **`services/auth/src/server.js`** | **`start()`** — the **main() function** of your microservice! Boots config -> DB -> SQL schema -> Fastify app -> registers `SIGTERM`/`SIGINT` graceful shutdown -> listens on `0.0.0.0:4000`. | Executed directly by `node src/server.js` | **Task 6** (adds 1 line to fetch Vault secrets before booting!) |

---

### 2. Startup Call Chain (What Runs When `docker compose up auth` Starts)

```mermaid
flowchart TD
    CMD["Docker starts container:\nnode src/server.js"] --> START["server.js :: start()"]
    START -->|"1. Read env vars"| CFG["config.js :: loadConfig()\nreturns { port: 4000, host: '0.0.0.0', databaseUrl }"]
    START -->|"2. Create pg.Pool (max 10)"| DB["db.js :: createDatabase(databaseUrl)\nreturns { query, initSchema, ping, close }"]
    START -->|"3. Ensure auth schema exists"| INIT["db.js :: initSchema()"]
    INIT -->|"Reads & runs SQL"| SQL["001_init_auth_schema.sql\nCREATE SCHEMA auth + auth.users"]
    START -->|"4. Build Fastify server"| APP["app.js :: buildApp({ db })"]
    APP -->|"Attaches fastify.db"| DEC["fastify.decorate('db', db)"]
    APP -->|"Registers plugins"| SWAG["@fastify/swagger + /docs UI"]
    APP -->|"Registers routes"| HEALTH["routes/health.js :: healthRoutes()"]
    START -->|"5. Hook SIGTERM / SIGINT"| SIG["Graceful shutdown:\nfastify.close() + db.close()"]
    START -->|"6. Open TCP socket"| LISTEN["fastify.listen({ port: 4000, host: '0.0.0.0' })\nREADY FOR TRAFFIC!"]
```

---

### 3. Live Request Call Chain (What Runs When Someone Hits `GET /health`)

```mermaid
flowchart LR
    CLIENT["Browser / curl /\nDocker healthcheck"] -->|"GET http://localhost:4000/health"| FAST["Fastify Server\n(app.js)"]
    FAST -->|"Matches '/health'"| ROUTE["routes/health.js\nhandler(_request, reply)"]
    ROUTE -->|"await fastify.db.ping()"| POOL["db.js :: pg.Pool\n(borrows 1 of 10 connections)"]
    POOL -->|"TCP postgres:5432\nSELECT 1"| PG["syncspace-postgres"]
    PG -->|"OK"| R200["reply.code(200)\n{ status: 'ok', database: 'connected' }"]
    PG -. "Error / Down" .-> R503["catch (err)\nreply.code(503)\n{ status: 'error', database: 'disconnected' }"]
```

---

### 4. Your 60-Second Teammate Walkthrough Script

If Yasser, `aelbouss`, Hamza, or Mohammed asks *"What have you built so far?"*, say this:

> *"I built `services/auth` as a standalone Node.js 22 + Fastify microservice running in Docker on port `4000` as non-root `USER node`, bridged across both the internal `database` network and the `backend` network.*
> *`server.js` is my entry point: it loads config from `config.js`, opens a PostgreSQL connection pool (max 10 connections) in `db.js`, and automatically initializes my own isolated `auth` PostgreSQL schema (`auth.users`) so I never clash with Dev 3's Prisma tables in `public`.*
> *Then `app.js` wires up Fastify with strict JSON Schema validation, auto-generated Swagger docs at `/docs`, and `routes/health.js` which runs a live `SELECT 1` ping against PostgreSQL (`200` when healthy, `503` if the DB drops). Now that the foundation is live, next I'm plugging in Argon2id registration, login, and JWT tokens so Frontend and Backend can start authenticating!"*

*(Remember to fix the tiny typo `timestsmp` -> `timestamp` on lines 15 and 36 of `services/auth/src/routes/health.js` before your next commit!)*

---

### 5. Quick Post-Practice Wiring Check (4 Fast Questions — Answer Here!)

*(Answer right below each question when you want me to verify you own the Task 1 map!)*

1. **Where is `main()`?** Which file runs first when the Docker container starts, and what are the exact 4 things it sets up in order before calling `fastify.listen()`?

answer:
the file is server.js
it loads the config
it creates the database
it inits the schema
it build the app (I do not know what is really in build app)

2. **How does `health.js` talk to PostgreSQL?** `health.js` never imports `db.js` directly! How does `health.js` get access to `fastify.db.ping()`? *(Hint: look at `app.js`!)*

answer
it is through decorating db. I understand the decoration is like pluging another feature or utility into our fastify.

3. **Future Reuse:** Next in Task 2, we will add `src/routes/auth.js` (`POST /auth/register`, `POST /auth/login`). Which **2 existing files** from Task 1 will we reuse/touch so Fastify actually knows those new routes exist and can query PostgreSQL?

answer:
we will use db.js to querry and ping the database
and package.json to add our npm plugins and libraries and packages

4. **Bug Hunt:** Suppose tomorrow `syncspace-auth` crashes on startup with `Error: Missing required environment variable: DATABASE_URL`. Which exact file and function threw that error?

answer:
the function loadConfig() from config.js 


---

### Grading & Corrections — Wiring Check (Re-Graded!)

**Final Score: `3.5 / 4` (88%) — PASSED WITH FLYING COLORS!**

| Q# | Score | Verdict & Key Takeaway |
| :-: | :-: | :--- |
| **1** | **1.0 / 1** | **Spot on!** Exact right entry file (`server.js`) and exact 4 setup steps in order (`loadConfig` -> `createDatabase` -> `initSchema` -> `buildApp`, plus hooking `SIGTERM`/`SIGINT` before `fastify.listen()`). **What lives inside `buildApp()` in 1 sentence:** it creates the Fastify server, attaches `db` via `decorate`, turns on Swagger (`/docs`), and registers all route files (`register`). Think of `buildApp()` as your **server assembly factory**! |
| **2** | **1.0 / 1** | **10/10!** That mental picture (*"plugging a feature or utility into Fastify"*) is literally perfect — in C++ terms, `fastify.decorate('db', db)` is `fastify->db = db;`, so every route file that receives `fastify` automatically gets `fastify.db`! |
| **3** | **0.5 / 1** | Good catches (`db.js` for queries & `package.json` for new libraries), **AND lock in the #1 most important file you missed: `src/app.js`!** Creating `src/routes/auth.js` does NOTHING until `app.js` runs `await fastify.register(authRoutes);` — forget that 1 line and every new route returns `404 Not Found`! |
| **4** | **1.0 / 1** | **100% CORRECT!** `loadConfig()` in `src/config.js` throws that exact error! *(You nailed it — you now know how to trace startup crashes straight to the exact file and function!)* |


---

### Grading & Corrections — Wiring Check (Re-Graded!)

**Final Score: `3.5 / 4` (88%) — PASSED WITH FLYING COLORS!**

| Q# | Score | Verdict & Key Takeaway |
| :-: | :-: | :--- |
| **1** | **1.0 / 1** | **Spot on!** Exact right entry file (`server.js`) and exact 4 setup steps in order (`loadConfig` -> `createDatabase` -> `initSchema` -> `buildApp`, plus hooking `SIGTERM`/`SIGINT` before `fastify.listen()`). **What lives inside `buildApp()` in 1 sentence:** it creates the Fastify server, attaches `db` via `decorate`, turns on Swagger (`/docs`), and registers all route files (`register`). Think of `buildApp()` as your **server assembly factory**! |
| **2** | **1.0 / 1** | **10/10!** That mental picture (*"plugging a feature or utility into Fastify"*) is literally perfect — in C++ terms, `fastify.decorate('db', db)` is `fastify->db = db;`, so every route file that receives `fastify` automatically gets `fastify.db`! |
| **3** | **0.5 / 1** | Good catches (`db.js` for queries & `package.json` for new libraries), **AND lock in the #1 most important file you missed: `src/app.js`!** Creating `src/routes/auth.js` does NOTHING until `app.js` runs `await fastify.register(authRoutes);` — forget that 1 line and every new route returns `404 Not Found`! |
| **4** | **1.0 / 1** | **100% CORRECT!** `loadConfig()` in `src/config.js` throws that exact error! *(You nailed it — you now know how to trace startup crashes straight to the exact file and function!)* |
