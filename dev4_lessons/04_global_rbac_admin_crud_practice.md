# Task 4: Global RBAC & Admin CRUD (Practice)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> **`[YOU ARE HERE] Task 4: Global RBAC & Admin CRUD (Practice)`** -> `Task 5: Google OAuth` -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **Points Unlocked Today:** **Advanced Permissions System — 2 Mandatory Points!**  
> **Zero New npm Packages Needed!** We only create **1 new file** (`src/routes/rbac.js`) and cleanly upgrade 4 existing files!
>
> **3 Live Hack Labs Included:**
> - **Lab A:** Try hacking Admin endpoints as regular `USER` `alice` -> **`403 Forbidden`** + bad-UUID `400` shield!
> - **Lab B:** Bootstrap your first `ADMIN` automatically, test full User CRUD (`GET`, `PATCH`, `DELETE`), test the **Admin Suicide Shield (`400`)**, and watch `ON DELETE CASCADE` wipe deleted users' refresh tokens!
> - **Lab C (LIVE GHOST ADMIN HACK!):** Give `bob` an `ADMIN` JWT, demote him to `USER`, immediately replay his still-valid `ADMIN` JWT -> watch `requireAdmin`'s live DB check slam the door with **`403 Forbidden`**!

---

## High-Level View — Read This Map FIRST Before Touching Any File!

### 1. Your Updated `services/auth/` Folder Tree (`[NEW]` vs `[REUSED]`)

```text
services/auth/
├── Dockerfile                        [REUSED — UNCHANGED!]
├── .dockerignore                     [REUSED — UNCHANGED!]
├── package.json                      [REUSED — UNCHANGED!] (Zero new libraries!)
└── src/
    ├── config.js                     [REUSED & UPDATED]  + adminBootstrapEmail
    ├── db.js                         [REUSED — UNCHANGED!]
    ├── migrations/
    │   └── 001_init_auth_schema.sql  [REUSED — UNCHANGED!] auth.users already has global_role!
    ├── security/
    │   └── hashing.js                [REUSED — UNCHANGED!]
    ├── hooks/
    │   └── auth.js                   [REUSED & UPDATED]  + fastify.requireAdmin (live DB bouncer!)
    ├── routes/
    │   ├── health.js                 [REUSED — UNCHANGED!]
    │   ├── internal.js               [REUSED — UNCHANGED!] Already sends globalRole to Dev 3!
    │   ├── auth.js                   [REUSED & UPDATED]  /register assigns ADMIN if email == adminBootstrapEmail
    │   └── rbac.js                   [NEW!] GET, PATCH, DELETE /rbac/admin/users (Full Admin CRUD!)
    ├── app.js                        [REUSED & UPDATED]  + fastify.register(rbacRoutes)
    └── server.js                     [REUSED — UNCHANGED!]
```

---

### 2. Visual Call Map — What Calls What Across Your Whole Service Now

```mermaid
flowchart TD
    SRV["server.js :: start()\n[REUSED — UNCHANGED]"] --> CFG["config.js :: loadConfig()\n[UPDATED] + adminBootstrapEmail"]
    SRV --> DB["db.js :: createDatabase()\n[REUSED — UNCHANGED]"]
    SRV --> APP["app.js :: buildApp({ db, config })\n[UPDATED] + register(rbacRoutes)"]

    APP --> HOOK["hooks/auth.js :: authPlugin (wrapped in fp!)\n[UPDATED]\n1. fastify.authenticate (401 AuthN)\n2. fastify.requireAdmin (403 AuthZ — LIVE DB check!)"]
    APP --> AUTH["routes/auth.js\n[UPDATED]\n/register checks adminBootstrapEmail"]
    APP --> RBAC["routes/rbac.js\n[NEW!]\nGET /rbac/admin/users\nPATCH /rbac/admin/users/:userId\nDELETE /rbac/admin/users/:userId"]
    APP --> INT["routes/internal.js\n[REUSED]\nPasses globalRole to Dev 3's RoomRoleGuard!"]

    RBAC -->|"Stage 2 preHandler:\n[authenticate, requireAdmin]"| HOOK
    HOOK -->|"SELECT global_role\nFROM auth.users WHERE id=$1"| DB
    RBAC -->|"SELECT / UPDATE / DELETE\nauth.users"| DB
```

---

### 3. Request Flow Map — Watch How Every Admin Route Runs

```mermaid
flowchart LR
    REQ["Admin Request:\nGET / PATCH / DELETE\n/rbac/admin/users..."] --> S1["Stage 1: JSON Schema\nValidates UUID param &\nbody (no extra junk!)"]
    S1 -->|"Bad UUID or\nbad role"| E400["400 Bad Request"]
    S1 --> S2A["Stage 2a: fastify.authenticate\nVerifies HS256 JWT + exp"]
    S2A -->|"Missing / Fake /\nExpired JWT"| E401["401 Unauthorized"]
    S2A --> S2B["Stage 2b: fastify.requireAdmin\nQueries auth.users LIVE!"]
    S2B -->|"global_role !== 'ADMIN'\n(kills Ghost Admin!)"| E403["403 Forbidden"]
    S2B --> S3["Stage 3: Route Handler\nRuns Guardrails (no self-demote,\nno last-admin delete) -> SQL!"]
    S3 --> R200["200 OK (Never leaks password_hash!)"]
```

---

### 4. Master Function & Reuse Inventory (Task 4 Changes)

| File | Function / Addition | Input -> Output | Called By | Why It Exists |
| :--- | :--- | :--- | :--- | :--- |
| `src/config.js` | `adminBootstrapEmail` | Lowercased email string (or `null`) | `routes/auth.js` (`/register`) | Solves the Chicken-and-Egg first-admin problem cleanly without hardcoding passwords! |
| `src/hooks/auth.js` | `fastify.requireAdmin` *(decorated inside `fp`!)* | Checks `request.user.sub` live in `auth.users` -> allows `'ADMIN'`, blocks `'USER'` with `403`, blocks deleted user with `401` | `routes/rbac.js` via `preHandler: [fastify.authenticate, fastify.requireAdmin]` | Stops OWASP #1 Broken Access Control AND kills the 15-minute Ghost Admin attack! |
| `src/routes/auth.js` | Bootstrap check in `POST /auth/register` | If `email === fastify.config.adminBootstrapEmail`, inserts `global_role = 'ADMIN'` | Browser / `curl` | Auto-creates your first Admin cleanly on a fresh database! |
| `src/routes/rbac.js` | `GET /rbac/admin/users` | Returns `{ users: [...] }` (newest first, zero `password_hash`) | Admin UI / `curl` | Satisfies "View users" in `Advanced Permissions` (2 pts). |
| `src/routes/rbac.js` | `PATCH /rbac/admin/users/:userId` | Edits `username`, `displayName`, `globalRole` (`USER`/`ADMIN`) + self-demote & last-admin guardrails | Admin UI / `curl` | Satisfies "Edit users & Roles management" in `Advanced Permissions` (2 pts). |
| `src/routes/rbac.js` | `DELETE /rbac/admin/users/:userId` | Deletes user from `auth.users` (cascades to `auth.refresh_tokens`!) + self-delete & last-admin guardrails | Admin UI / `curl` | Satisfies "Delete users" in `Advanced Permissions` (2 pts). |

---

## Step 1 — Update `services/auth/src/config.js` `[REUSED from Tasks 1–3]`

> **Why:** Adds one optional setting `adminBootstrapEmail` (lowercased so `Admin@SyncSpace.Local` matches `admin@syncspace.local`!). If the env variable isn't set, it becomes `null` (so nobody gets auto-promoted by mistake).

Add `adminBootstrapEmail` inside the returned object of **`services/auth/src/config.js`**:

```js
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

  // [NEW in Task 4]: Email that automatically becomes 'ADMIN' when it registers (null if unset)
  const adminBootstrapEmail =
    process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || null;

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin: process.env.CORS_ORIGIN ?? 'https://localhost:8443',
    cookieSecure,
    cookiePath: process.env.COOKIE_PATH ?? '/',
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
    adminBootstrapEmail,
  };
}
```

---

## Step 2 — Update `services/auth/src/hooks/auth.js` `[REUSED from Task 2]`

> **Why:** Adds **Bouncer #2 (`fastify.requireAdmin`)** right next to **Bouncer #1 (`fastify.authenticate`)**!
> - Because `authPlugin` is ALREADY wrapped in **`fp(authPlugin)`** (remember Task 2 Wiring Q1!), decorating `fastify.requireAdmin` here automatically makes it visible inside `routes/rbac.js`!
> - Notice it queries **`auth.users` LIVE** using `fastify.db.query(...)` (reused from Task 1!) instead of trusting the stale `request.user.role` inside the JWT — **killing the 15-minute Ghost Admin attack!**

Update **`services/auth/src/hooks/auth.js`**:

```js
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';

async function authPlugin(fastify, { jwtSecret }) {
  // [REUSED from Task 2]: Register @fastify/jwt (HS256, 15m TTL, blocks "alg: none")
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

  // [REUSED from Task 2] — BOUNCER #1 (AuthN — 401): "Who are you?"
  fastify.decorate('authenticate', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  });

  // [NEW in Task 4] — BOUNCER #2 (AuthZ — 403): "Are you CURRENTLY an ADMIN?"
  // Always runs AFTER fastify.authenticate, so request.user.sub is guaranteed to exist!
  fastify.decorate('requireAdmin', async (request, reply) => {
    // Query PostgreSQL LIVE instead of trusting the stale JWT claim (kills Ghost Admin!)
    const result = await fastify.db.query(
      'SELECT global_role FROM auth.users WHERE id = $1',
      [request.user.sub],
    );

    const user = result.rows[0];

    // Edge case: user's account was deleted while their 15-min JWT was still alive!
    if (!user) {
      return reply.code(401).send({ error: 'User account no longer exists' });
    }

    // Authenticated (we know who you are!), but NOT an Admin -> 403 Forbidden!
    if (user.global_role !== 'ADMIN') {
      return reply.code(403).send({ error: 'Admin privileges required' });
    }
  });
}

// fp() exposes fastify.jwt, fastify.authenticate, AND fastify.requireAdmin to ALL route files!
export default fp(authPlugin);
```

---

## Step 3 — Small 4-Line Upgrade in `services/auth/src/routes/auth.js` `[REUSED from Tasks 2 & 3]`

> **Why:** Inside `POST /auth/register`, check whether the registering user's lowercased email matches `fastify.config.adminBootstrapEmail`. If it matches, assign `'ADMIN'`; everyone else gets `'USER'` (**Principle of Least Privilege**!).

In **`services/auth/src/routes/auth.js`**, update ONLY the `INSERT` block inside `POST /auth/register` (around lines 90–104):

```js
      const username = request.body.username.trim();
      const email = request.body.email.trim().toLowerCase();
      const displayName = request.body.displayName?.trim() || username;

      // [NEW in Task 4]: Auto-promote ONLY if email matches ADMIN_BOOTSTRAP_EMAIL (otherwise 'USER')
      const globalRole =
        fastify.config.adminBootstrapEmail && email === fastify.config.adminBootstrapEmail
          ? 'ADMIN'
          : 'USER';

      const passwordHash = await hashPassword(request.body.password);

      try {
        const result = await fastify.db.query(
          `INSERT INTO auth.users (username, email, password_hash, display_name, global_role)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, username, email, display_name, global_role, created_at`,
          [username, email, passwordHash, displayName, globalRole],
        );
        return reply.code(201).send({ user: toPublicUser(result.rows[0]) });
      } catch (err) {
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username or email already exists' });
        }
        throw err;
      }
```

---

## Step 4 — Create `services/auth/src/routes/rbac.js` `[NEW!]`

> **Why:** Your complete **Global RBAC & Admin User CRUD** module (`GET`, `PATCH`, `DELETE /rbac/admin/users`)!
> - **Every single route** has `preHandler: [fastify.authenticate, fastify.requireAdmin]` (Bouncer #1 -> Bouncer #2!).
> - **Cool SQL Trick Used in `PATCH` (`COALESCE($1, username)`):**
>   When an Admin sends `PATCH /rbac/admin/users/:userId` with ONLY `{ "globalRole": "ADMIN" }` (not changing `username` or `displayName`), we pass `null` for `$1` (`username`) and `$2` (`displayName`). PostgreSQL's built-in `COALESCE($1, username)` means: *"if `$1` is `NULL`, keep the existing `username` untouched!"* Clean, safe, 100% parameterized, zero ugly dynamic SQL!
> - **Guardrails built in:**
>   1. Stage-1 `format: 'uuid'` on `:userId` blocks bad-UUID `500` crashes (`400 Bad Request`).
>   2. `minProperties: 1` on `PATCH` body rejects empty `{}` updates (`400 Bad Request`).
>   3. Blocks **self-demotion** & **self-deletion** (`400 Bad Request`).
>   4. Blocks demoting or deleting the **last remaining `ADMIN`** (`400 Bad Request`).

Create **`services/auth/src/routes/rbac.js`**:

```js
// Reusable safe user shape for Swagger & Stage-4 response filtering (NEVER exposes password_hash!)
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

// Reusable params schema: rejects invalid UUIDs (like /users/abc) at Stage 1 with 400!
const userIdParamsSchema = {
  type: 'object',
  required: ['userId'],
  properties: {
    userId: { type: 'string', format: 'uuid' },
  },
};

// Convert PostgreSQL snake_case row -> camelCase JSON for Frontend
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

// Helper: count how many ADMIN accounts currently exist (prevents last-admin lockout!)
async function countAdmins(db) {
  const result = await db.query(
    "SELECT COUNT(*)::int AS total FROM auth.users WHERE global_role = 'ADMIN'",
  );
  return result.rows[0].total;
}

export async function rbacRoutes(fastify) {
  // ---------------- 1. LIST ALL USERS (ADMIN ONLY) ----------------
  fastify.get(
    '/rbac/admin/users',
    {
      // 2-Bouncer Gate: first verify JWT (401), then verify live ADMIN role in DB (403)!
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (Admin)'],
        summary: 'List all users and their global roles (ADMIN only)',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              users: {
                type: 'array',
                items: publicUserSchema,
              },
            },
          },
        },
      },
    },
    async (_request, reply) => {
      // Never select password_hash!
      const result = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at
         FROM auth.users
         ORDER BY created_at DESC`,
      );

      // .map(toPublicUser) converts every SQL row in the array using toPublicUser()
      return reply.code(200).send({
        users: result.rows.map(toPublicUser),
      });
    },
  );

  // ---------------- 2. EDIT USER & MANAGE ROLE (ADMIN ONLY) ----------------
  fastify.patch(
    '/rbac/admin/users/:userId',
    {
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (Admin)'],
        summary: 'Edit a user profile or change their globalRole (ADMIN only)',
        security: [{ bearerAuth: [] }],
        params: userIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false, // Reject unknown extra fields!
          minProperties: 1,            // Reject empty {} body — must update at least 1 field!
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
            globalRole: { type: 'string', enum: ['USER', 'ADMIN'] }, // Strictly ONLY 'USER' or 'ADMIN'!
          },
        },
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
      const { userId } = request.params;
      const newUsername = request.body.username?.trim() ?? null;
      const newDisplayName = request.body.displayName?.trim() ?? null;
      const newRole = request.body.globalRole ?? null;

      // 1. Guardrail #1: Prevent an Admin from demoting themselves!
      if (userId === request.user.sub && newRole === 'USER') {
        return reply.code(400).send({ error: 'Admins cannot demote their own account' });
      }

      // 2. Check that the target user actually exists (404 if not found)
      const existingResult = await fastify.db.query(
        'SELECT id, global_role FROM auth.users WHERE id = $1',
        [userId],
      );
      const targetUser = existingResult.rows[0];
      if (!targetUser) {
        return reply.code(404).send({ error: 'User not found' });
      }

      // 3. Guardrail #2: Prevent demoting the VERY LAST Admin on SyncSpace!
      if (targetUser.global_role === 'ADMIN' && newRole === 'USER') {
        const adminCount = await countAdmins(fastify.db);
        if (adminCount <= 1) {
          return reply.code(400).send({ error: 'Cannot demote the last remaining admin' });
        }
      }

      try {
        // COALESCE($1, username) keeps the existing column whenever the admin passed null!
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
        // PostgreSQL '23505' = duplicate username collision
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username already exists' });
        }
        throw err;
      }
    },
  );

  // ---------------- 3. DELETE USER (ADMIN ONLY — CASCADES TOKENS!) ----------------
  fastify.delete(
    '/rbac/admin/users/:userId',
    {
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (Admin)'],
        summary: 'Delete a user account and cascade-revoke all sessions (ADMIN only)',
        security: [{ bearerAuth: [] }],
        params: userIdParamsSchema,
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              deletedUserId: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId } = request.params;

      // 1. Guardrail #1: Prevent Admin suicide (deleting own account)!
      if (userId === request.user.sub) {
        return reply.code(400).send({ error: 'Admins cannot delete their own account' });
      }

      // 2. Check that the target user exists
      const existingResult = await fastify.db.query(
        'SELECT id, global_role FROM auth.users WHERE id = $1',
        [userId],
      );
      const targetUser = existingResult.rows[0];
      if (!targetUser) {
        return reply.code(404).send({ error: 'User not found' });
      }

      // 3. Guardrail #2: Prevent deleting the VERY LAST Admin!
      if (targetUser.global_role === 'ADMIN') {
        const adminCount = await countAdmins(fastify.db);
        if (adminCount <= 1) {
          return reply.code(400).send({ error: 'Cannot delete the last remaining admin' });
        }
      }

      // 4. Delete from auth.users -> ON DELETE CASCADE automatically wipes auth.refresh_tokens!
      await fastify.db.query('DELETE FROM auth.users WHERE id = $1', [userId]);

      return reply.code(200).send({
        message: 'User deleted',
        deletedUserId: userId,
      });
    },
  );
}
```

---

## Step 5 — Register `rbacRoutes` in `services/auth/src/app.js` `[REUSED from Tasks 1–3]`

> **Why:** Remember Wiring Q3! Without registering `rbacRoutes` inside `app.js` (AFTER `authPlugin`!), every `/rbac/admin/*` route returns `404`!

Add these **2 lines** to **`services/auth/src/app.js`**:
1. At the top with your other route imports:
   ```js
   import { rbacRoutes } from './routes/rbac.js';
   ```
2. Right below `await fastify.register(internalRoutes);`:
   ```js
   await fastify.register(rbacRoutes);
   ```

---

## Step 6 — Add `ADMIN_BOOTSTRAP_EMAIL` in `docker-compose.yml` & Rebuild

In **`docker-compose.yml`**, add 1 line inside `auth:` -> `environment:`:

```yaml
      ADMIN_BOOTSTRAP_EMAIL: ${ADMIN_BOOTSTRAP_EMAIL:-admin@syncspace.local}
```

Rebuild & verify startup cleanly:

```bash
docker compose config --quiet
docker compose up -d --build postgres auth
docker compose logs -f auth
```
*(Wait until you see Fastify listening on `0.0.0.0:4000`, then hit `Ctrl+C`.)*

---

## Step 7 — 3 Live Hands-On Hack Labs! (Break It, Test Guardrails, Prove Mastery!)

### Lab A — OWASP #1 Broken Access Control Test (`403`) & Bad UUID Test (`400`)

```bash
# 1. Login as regular USER 'alice' (from Task 2) and capture her JWT
ALICE_TOKEN=$(curl -s -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"SyncSpace123"}' \
  | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).accessToken)")

# 2. Try listing all users as regular USER alice -> MUST BE 403 Forbidden!
curl -i http://localhost:4000/rbac/admin/users -H "Authorization: Bearer $ALICE_TOKEN"

# 3. Try calling without ANY token -> MUST BE 401 Unauthorized (Bouncer #1)!
curl -i http://localhost:4000/rbac/admin/users

# 4. Try bad UUID -> MUST BE 400 Bad Request (Stage 1 schema, ZERO 500 crash!)
curl -i -X DELETE http://localhost:4000/rbac/admin/users/not-a-uuid \
  -H "Authorization: Bearer $ALICE_TOKEN"
```

---

### Lab B — Bootstrap Admin + Full User CRUD + Admin Suicide Shield + Delete Cascade!

```bash
# 1. Register the bootstrap admin email (admin@syncspace.local) -> WATCH globalRole == "ADMIN"!
curl -i -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"superadmin","email":"admin@syncspace.local","password":"AdminPassword123"}'

# 2. Login as superadmin and capture both ADMIN_TOKEN and ADMIN_ID
ADMIN_JSON=$(curl -s -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"superadmin","password":"AdminPassword123"}')
ADMIN_TOKEN=$(echo "$ADMIN_JSON" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).accessToken)")
ADMIN_ID=$(echo "$ADMIN_JSON" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).user.id)")

# 3. List ALL users as superadmin -> 200 OK (notice ZERO password_hash leaked!)
curl -s http://localhost:4000/rbac/admin/users -H "Authorization: Bearer $ADMIN_TOKEN" ; echo ""

# 4. Test ADMIN SUICIDE SHIELD: try deleting or demoting YOURSELF -> MUST BE 400 Bad Request!
curl -i -X DELETE "http://localhost:4000/rbac/admin/users/$ADMIN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN"

curl -i -X PATCH "http://localhost:4000/rbac/admin/users/$ADMIN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"globalRole":"USER"}'

# 5. Test DELETE CASCADE: register & login a temp user (creates a refresh token!), then DELETE them!
TEMP_ID=$(curl -s -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"tempvictim","email":"temp@syncspace.local","password":"Password123"}' \
  | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).user.id)")

curl -s -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"tempvictim","password":"Password123"}' > /dev/null

# Delete tempvictim as superadmin -> 200 OK {"message":"User deleted","deletedUserId":"..."}
curl -i -X DELETE "http://localhost:4000/rbac/admin/users/$TEMP_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# Prove ON DELETE CASCADE wiped their refresh tokens too (Expect count = 0!):
docker compose exec postgres sh -c "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -c \"SELECT COUNT(*) FROM auth.refresh_tokens WHERE user_id = '$TEMP_ID';\""
```

---

### Lab C — LIVE "GHOST ADMIN" STALE-JWT HACK! (Watch Your Live DB Check Crush It!)

```bash
# 1. Grab Bob's user ID from your user list (if bob doesn't exist, register bob first!)
BOB_ID=$(curl -s http://localhost:4000/rbac/admin/users -H "Authorization: Bearer $ADMIN_TOKEN" \
  | node -e "const u = JSON.parse(require('fs').readFileSync(0,'utf8')).users.find(x => x.username === 'bob'); console.log(u.id);")

# 2. Superadmin PROMOTES Bob to ADMIN!
curl -i -X PATCH "http://localhost:4000/rbac/admin/users/$BOB_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"globalRole":"ADMIN"}'

# 3. Bob logs in -> gets a brand-new 15-minute JWT with "role": "ADMIN"!
BOB_ADMIN_TOKEN=$(curl -s -X POST http://localhost:4000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"bob","password":"SyncSpace123"}' \
  | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).accessToken)")

# 4. Prove Bob CAN access Admin Panel right now -> 200 OK!
curl -i http://localhost:4000/rbac/admin/users -H "Authorization: Bearer $BOB_ADMIN_TOKEN"

# 5. NOW SUPERADMIN FIRES & DEMOTES BOB BACK TO 'USER'!
curl -i -X PATCH "http://localhost:4000/rbac/admin/users/$BOB_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"globalRole":"USER"}'

# 6. GHOST ADMIN ATTACK! Bob IMMEDIATELY replays his STILL-VALID 15-min ADMIN JWT!
curl -i http://localhost:4000/rbac/admin/users -H "Authorization: Bearer $BOB_ADMIN_TOKEN"
```
**BOOM!! `HTTP/1.1 403 Forbidden {"error":"Admin privileges required"}` ON THE VERY NEXT MILLISECOND!!**
Even though `$BOB_ADMIN_TOKEN` STILL has `"role": "ADMIN"` inside it and won't expire for 14 more minutes, your live DB bouncer caught him red-handed!

---

## Quick Post-Practice Wiring Check (3 Fast Questions — Answer Right Below!)

*(Fill these in after running Labs A–C so I can confirm everything clicked before we move to **Task 5: Google OAuth 2.0 — 1 Bonus Point!**)*

1. **Order Inside `preHandler`:** On every admin route in `src/routes/rbac.js`, we wrote `preHandler: [fastify.authenticate, fastify.requireAdmin]`. What would crash if we accidentally reversed the array to `[fastify.requireAdmin, fastify.authenticate]`?

answer:
I see that requireadmin uses user.sub, the request at first comes with just the JWT which has no user.sub, to be honest I wonder
POST http://auth:4000/internal/verify
Returns { sub, username, email, globalRole }
what is the sub, and what does it hold and from where it came
I understand that user.sub will not be defined before JWT virification

2. **Why `COALESCE($1, username)` in `PATCH`?** Suppose `superadmin` sends `PATCH /rbac/admin/users/<bob-id>` with ONLY `{"globalRole": "ADMIN"}` (no `username` or `displayName` in the JSON body). What gets passed for `$1` (`newUsername`), and why doesn't PostgreSQL overwrite Bob's username with `NULL`?

answer:
what gets passed to $1 is "" empty string. `COALESCE($1, username)` is a built in postgres tool that leave things as they are if we tried to replace them with null

3. **Zero `fp()` Change Needed!** Why was `fastify.requireAdmin` immediately visible inside `src/routes/rbac.js` without installing or writing a new `fp()` wrapper?

answer:
I do not really really understand how fp() works. but we decorated requireAdmin inside the same fastify.
what I understood fp stands for fastify plugin, we create our own plugin using a function and put it in fp. then we export fp(plugin) (why default?)


---

## Grading, Deep Explanations & Full `services/auth/` Code Audit

### 1. Task 4 Wiring Check Grading (`2.1 / 3` — Passed! Let's Close Every Question Below)

| Q# | Score | Verdict |
| :-: | :-: | :--- |
| **1** | **0.8 / 1** | Right core logic (`request.user.sub` isn't defined before JWT verification -> crashes!). See **Deep Explanation A** below for the complete trace of what `sub` is and where it comes from! |
| **2** | **0.7 / 1** | Right about how PostgreSQL `COALESCE` works — **1 critical correction:** what gets passed to `$1` is **`null`**, NOT `""` (empty string)! If you passed `""`, PostgreSQL sees `""` as a real non-null value and would **overwrite Bob's username with an empty string `""`!** Because line 105 uses `?? null`, `$1` is `null` -> `COALESCE(NULL, username)` keeps Bob's existing username untouched! |
| **3** | **0.6 / 1** | Right that `requireAdmin` was decorated inside the same `authPlugin`. See **Deep Explanation B** below for crystal-clear visuals of `fp()` AND why we used `export default`! |

---

### 2. Deep Explanation A — What Is `sub`, What Does It Hold, and Where Does It Come From?

`sub` stands for **Subject** — it is the **official RFC 7519 standard JWT field name** meaning *"the unique ID of the user this token represents."* (Google, GitHub, Auth0, Keycloak, and SyncSpace ALL use `sub`!)

In SyncSpace, **`sub` holds the user's PostgreSQL UUID from `auth.users.id`** (for example: `"8d051702-8892-4cd1-8b35-a6d4948f5649"`).

Watch `sub` travel through **YOUR exact files** from birth to use:

```mermaid
flowchart TD
    S1["1. BIRTH — auth.users (POST /auth/register)\nPostgreSQL generates UUID:\nauth.users.id = '8d051702-8892-...'"] --> S2["2. PACKED INTO JWT — src/routes/auth.js (lines 176 & 250)\nYOU write:\nfastify.jwt.sign({ sub: user.id, username, email, role })\nNow Part 2 of the JWT contains sub: '8d051702-...'!"]
    S2 --> S3["3. SENT BY BROWSER\nHeader: Authorization: Bearer header.payload.sig"]
    S3 --> S4["4. UNPACKED BY BOUNCER #1 — src/hooks/auth.js (line 18)\nawait request.jwtVerify() verifies signature & sets:\nrequest.user = { sub: '8d051702-...', username, email, role }"]
    S4 --> S5A["5a. READ BY BOUNCER #2 — src/hooks/auth.js (line 27)\nrequireAdmin queries: WHERE id = request.user.sub\n(If requireAdmin ran BEFORE authenticate,\nrequest.user is null -> 500 CRASH!)"]
    S4 --> S5B["5b. SENT TO DEV 3 — src/routes/internal.js (line 30)\nPOST /internal/verify runs fastify.jwt.verify(token)\nand returns { valid: true, sub: payload.sub, ... }!"]
```

**Summary in 1 sentence:** **YOU** created `sub` when you called `fastify.jwt.sign({ sub: user.id, ... })` in `routes/auth.js`; then `@fastify/jwt` unpacks it back into `request.user.sub` when `fastify.authenticate` runs!

---

### 3. Deep Explanation B — How `fp()` Actually Works & Why `export default`?

#### Part 1 — How `fp(authPlugin)` Works (Think of a C++ `{ ... }` Scope!)
By default, Fastify wraps every `fastify.register(myPlugin)` inside an **isolated child copy** of `fastify` (so Plugin A can't accidentally break Plugin B):

```mermaid
flowchart LR
    subgraph NO_FP["WITHOUT fp(authPlugin)"]
        P1["Main fastify (app.js)"] --> BOX["Private Child Box (authPlugin)\nCreates fastify.authenticate\nCreates fastify.requireAdmin\n(TRAPPED INSIDE BOX!)"]
        P1 --> R1["routes/rbac.js\nLooks for fastify.requireAdmin\n-> UNDEFINED! CRASH!"]
    end

    subgraph WITH_FP["WITH fp(authPlugin)"]
        P2["Main fastify (app.js)\nfp() tells Fastify: NO child box!\nAttaches fastify.jwt, fastify.authenticate,\nAND fastify.requireAdmin directly here!"] --> R2["routes/rbac.js & routes/auth.js\nAll see fastify.authenticate\nAND fastify.requireAdmin!"]
    end
```

Under the hood, `fp(authPlugin)` does literally **one tiny trick**: it attaches a hidden flag `authPlugin[Symbol.for('skip-override')] = true` and returns `authPlugin`. When `app.js` runs `fastify.register(authPlugin)`, Fastify sees that flag and skips creating the private child box! Because `requireAdmin` was added inside that exact same `authPlugin`, it got parent-level visibility automatically!

#### Part 2 — Why `export default fp(authPlugin)` Instead of `export function ...`?
Remember **Pattern 5** from your JS Syntax Bootcamp (`00_js_fastify_syntax_bootcamp.md`):
- **Named Export (`export async function rbacRoutes`)** is for declaring functions/constants by name -> imported WITH curly braces matching the exact name:
  ```js
  import { rbacRoutes } from './routes/rbac.js';
  ```
- **Default Export (`export default fp(authPlugin)`)** is used when a file exports **ONE single result/expression** (here, the return value of calling `fp(authPlugin)`) -> imported WITHOUT curly braces:
  ```js
  import authPlugin from './hooks/auth.js';
  ```
*(Both styles work identically — you could equally write `export const authPlugin = fp(plugin);` and `import { authPlugin } from './hooks/auth.js';`. `export default` is just Fastify's standard convention for single-plugin files!)*

---

### 4. Complete Line-by-Line Code Audit of ALL 12 Files in `services/auth/`

I inspected every single line of `package.json`, `Dockerfile`, `server.js`, `app.js`, `config.js`, `db.js`, `001_init_auth_schema.sql`, `hashing.js`, `hooks/auth.js`, `routes/health.js`, `routes/auth.js`, `routes/internal.js`, `routes/rbac.js`, and `docker-compose.yml`.

**Clean files with ZERO bugs:** `package.json`, `server.js`, `app.js`, `config.js`, `hashing.js`, `health.js`, `001_init_auth_schema.sql`, `docker-compose.yml`.

Here are **ALL 8 tiny bugs / improvements** found across the remaining files — with exact line numbers, what each can cause, and the exact fix:

| # | Priority | File & Line | What's Wrong | What It May Cause | Exact Fix |
| :-: | :--- | :--- | :--- | :--- | :--- |
| **1** | **HIGH (Real Bug)** | `src/routes/rbac.js` **Line 179** | `return reply.code(404).send({ error: 'Admins cannot delete their own account' });` | Sends **`404 Not Found`** instead of **`400 Bad Request`** on self-deletion! Frontend / evaluators will think the user ID wasn't found instead of an invalid request. | Change `reply.code(404)` → **`reply.code(400)`** |
| **2** | **MEDIUM (Swagger Bug)** | `src/routes/rbac.js` **Line 160** | `tags: ['RBAC (ADMIN)'],` *(all caps)* vs lines 45 & 80 `tags: ['RBAC (Admin)'],` | Swagger `/docs` is case-sensitive on tag names, so it splits your 3 Admin endpoints into **2 separate sections** (`RBAC (Admin)` and `RBAC (ADMIN)`). | Change line 160 to **`tags: ['RBAC (Admin)'],`** |
| **3** | **MEDIUM (Edge-Case Bug)** | `src/routes/rbac.js` **Line 106** | `const newDisplayName = request.body.displayName?.trim() ?? null;` | If an Admin sends `{"displayName": "   "}` (spaces only), Stage-1 `minLength: 1` allows it, `.trim()` turns it into `""` (empty string), and `COALESCE('', display_name)` **wipes the user's displayName to `""`!** | Change `?? null` to **`\|\| null`** *(turns `""` into `null` so `COALESCE` safely ignores blank spaces — or return `400` if blank!)* |
| **4** | **MEDIUM (Dev 3 Compat!)** | `src/routes/internal.js` **Line 8** | `body: { type: 'object', ... }` | If `aelbouss`'s `AuthGuard` sends `POST /internal/verify` with ONLY an `Authorization: Bearer ...` header and **NO JSON body**, Fastify's Stage-1 schema sees `body === undefined` and may reject it with **`400 Bad Request`** before your handler even runs! | Remove the `body` schema block on `/internal/verify` *(or accept `type: ['object', 'null']`)* since your handler on line 20 already safely reads `request.body?.token ?? headerToken`! |
| **5** | **LOW (Security Style)** | `src/hooks/auth.js` **Line 36** | `if (user.global_role != 'ADMIN')` *(loose `!=`)* | Loose `!=` performs implicit JS type coercion (Syntax Bootcamp Pattern 1). Always use strict `!==` in security guards! | Change `!=` → **`!==`** |
| **6** | **LOW (Typo)** | `src/routes/rbac.js` **Line 195** | `'Connot delete the last remaining admin'` | Typo visible in API error responses during live evaluation. | Change `'Connot'` → **`'Cannot'`** |
| **7** | **LOW (Docker Debug Trap)** | `services/auth/Dockerfile` **Lines 21–23** | `ENTRYPOINT [ "node" ]` + `CMD [ "src/server.js" ]` | Starts the app fine, **but** if you or an evaluator runs `docker compose run auth sh` to inspect the container, Docker runs `node sh` and crashes! | Replace lines 21–23 with 1 line: **`CMD ["node", "src/server.js"]`** *(still PID 1 for clean `SIGTERM` shutdown!)* |
| **8** | **COSMETIC (PR Polish)** | `src/routes/rbac.js` **Lines 122–125, 136, 145, 191**, `src/db.js` **Line 44**, `src/routes/auth.js` **Lines 39, 163** | Personal study comments (`// I am aware that this check is useless...`), missing space `user:toPublicUser`, extra `};` at end of `db.js`, missing `;` at `auth.js:39`, `Lower($1)` instead of `LOWER($1)`. | Zero runtime bugs — cleaning these just makes your PR look super senior & polished to your teammates and evaluators! | Clean up right before your next PR to `develop`. |
