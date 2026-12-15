# My SyncSpace Story: Everything I Built for Auth & Vault (Simple, Complete, Code-By-Code)

> **How to read this:** I wrote this in my own voice (`"I..."`), organized as **7 real-life stories** instead of boring file-by-file dumps. For every single idea, I first explain **what happens and why** using a simple everyday example — and **immediately underneath**, I show the exact few lines of code where I built it. By the time I finish reading this, I can explain every single feature, attack, and edge case in my own words and point directly to the code.

---

## Story 1: Waking Up the Whole System Securely (`make up` → Vault → Auth Boots)

Before any user can even open SyncSpace, my system has to wake up cleanly without putting passwords or keys in plain sight.

### 1.1 Why I Kept Auth and Vault Separate From Everything Else

In many apps, developers dump passwords, JWT keys, and business logic into one big server and paste secrets straight into `docker-compose.yml`. I refused to do that.

Think of SyncSpace like a bank building with locked rooms:
- **My `syncspace-auth` container** is the **ID office** (port `4000` inside Docker, never exposed to the outside world). It is the ONLY service that touches passwords, hashes, JWT signing, and Google OAuth.
- **Dev 3's `syncspace-backend`** handles rooms, chats, friends, and WebSockets. Because it has a huge surface area, **it never even receives `JWT_SECRET`**. If a hacker ever broke into `backend`, they still could not forge a single admin JWT!
- **My `syncspace-vault` container** is the **steel safe** (port `8200` on a private `internal: true` Docker network called `vault` — zero host port, zero internet, not even Nginx can touch it).
- **PostgreSQL** lives on its own `internal: true` network called `database`, and **my auth tables live inside a separate `auth` schema** so Dev 3's Prisma migrations in the `public` schema can never collide with my user credentials.

Here is how `docker-compose.yml` locks the `database` and `vault` networks away from the outside world (`docker-compose.yml`, lines 16–35):

```yaml
networks:
  database:
    internal: true
    driver: bridge
  vault:
    internal: true
    driver: bridge
```

### 1.2 Step 1 of Boot: Vault Wakes Up Locked (Never `-dev` Mode!)

First, why did I refuse Vault's `-dev` mode? Because `-dev` mode stores everything unencrypted in RAM, starts unlocked, gives out a hardcoded token, and wipes everything on restart. That is fake security.

Instead, I built a real standalone `services/vault/` microservice with just 3 tiny files. To understand Vault forever, picture a real physical bank safe:
1. **`/vault/file` (on disk)** = locked steel boxes full of encrypted secrets (AES-256-GCM ciphertext). Stealing the hard drive gives a hacker pure garbage.
2. **Master Key (in RAM only)** = the key held in Vault's memory that unlocks those steel boxes. The exact millisecond Vault stops or restarts, RAM empties, the Master Key vanishes, and Vault automatically locks (**seals**) itself!
3. **Unseal Key (in `vault_init` volume)** = the key that unlocks the Master Key back into Vault's RAM.
4. **Root Token (in `vault_init` volume)** = the master admin key used ONLY during startup to organize drawers and print employee badges.
5. **Drawers & Employee Badges** = three separate shelves (`secret/data/auth`, `secret/data/backend`, `secret/data/orchestrator`), and each service gets ONE read-only badge that opens ONLY its own shelf!

In `services/vault/config.hcl` (lines 1–8), I tell Vault to store encrypted files on disk at `/vault/file` and listen on port `8200` inside our private `vault` network:

```hcl
storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}
```

Why did I set `tls_disable = true`? Because nobody outside the `internal: true` Docker `vault` network can reach port `8200` — no host port, no internet, not even Nginx.

Next, I disable the browser dashboard (`ui = false`) so there is no web UI to attack, AND I set `disable_mlock = true`. **Why `disable_mlock = true`?** Normally, Vault calls Linux's `mlock()` to pin RAM so the Master Key can never touch disk swap. On 42 school computers, Docker runs in **rootless mode**, which blocks `IPC_LOCK` and caps locked memory (`RLIMIT_MEMLOCK`) — so `mlock()` immediately crashes with `ENOMEM`! Setting `disable_mlock = true` lets Vault boot cleanly in 42 rootless Docker while keeping full AES-256-GCM disk encryption, sealing, policies, and audit logs (`services/vault/config.hcl`, lines 10–11):

```hcl
ui = false
disable_mlock = true
```

### 1.3 Step 2 of Boot: The One-Shot Locksmith (`vault-init`) Unlocks Vault and Leaves!

Originally, there was a 24/7 `vault-unseal` container running forever. **I deleted it!** Why? Because a 24/7 unseal container has to keep the `vault_init` volume (containing BOTH the Unseal Key and the Root Token) mounted forever! Leaving the master keys inside a running container defeats security.

Instead, my `vault-init` container runs **once** (`restart: "no"`), unlocks the safe, hands out scoped read-only badges, and **exits `0`**. Once SyncSpace is running, **zero live containers hold the Unseal Key or Root Token!**

There is a clever startup edge case right here: `vault`'s Docker healthcheck runs `vault status`, which ONLY returns healthy (`exit 0`) *after* Vault is unsealed! If `vault-init` waited for `vault` to be `service_healthy`, Vault would wait for `vault-init` to unseal it while `vault-init` waited for Vault to become healthy — an infinite deadlock! So in `docker-compose.yml` (lines 245–247), I make `vault-init` wait for `service_started` instead:

```yaml
depends_on:
  vault:
    condition: service_started
```

Now watch what `services/vault/init.sh` does step by step:

First, I use `#!/bin/sh` (Alpine uses BusyBox `sh`, not Bash) and `set -eu` so the script immediately stops if any command fails (`-e`) or if any required variable is missing (`-u`). Then I wait until Vault's port `8200` starts answering. Notice the magic `[ $? -eq 2 ]`: Vault returns exit code `1` while still booting, exit code `2` when it is awake and **sealed** (which is what we want!), and exit code `0` if already unsealed (`services/vault/init.sh`, lines 1–9):

```sh
#!/bin/sh
set -eu

export VAULT_ADDR="http://vault:8200"
KEYS_FILE="/vault/init/keys"

until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
  sleep 1
done
```

Next, **edge case: first-ever boot vs normal restart!** If this is the very first time SyncSpace has ever started (`"initialized": true` is NOT in `vault status`), I set `umask 077` (so the key file is created private `0600`, unreadable by anyone else) and initialize Vault with 1 unseal key saved to `/vault/init/keys`. On a second boot, it skips this completely (`services/vault/init.sh`, lines 11–15):

```sh
if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
  umask 077
  vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"
  echo "vault-init: initialized Vault"
fi
```

Then I read `UNSEAL_KEY` and `ROOT_TOKEN` from that file (column 4 of each line, e.g. `Unseal Key 1: <HERE>`). If Vault is currently sealed (`"sealed": true`), I unlock it so the Master Key loads into Vault's RAM (`services/vault/init.sh`, lines 17–23):

```sh
UNSEAL_KEY=$(grep '^Unseal Key 1:' "$KEYS_FILE" | awk '{print $4}')
ROOT_TOKEN=$(grep '^Initial Root Token:' "$KEYS_FILE" | awk '{print $4}')

if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
  vault operator unseal "$UNSEAL_KEY" >/dev/null
  echo "vault-init: unsealed Vault"
fi
```

Now that Vault is unlocked, I log in as root (only inside this short-lived init script!), turn on the **KV v2** secrets engine at `secret/`, and turn on the **security camera** (`/vault/logs/audit.log`), which records every single read and every single `403` hack attempt while automatically HMAC-SHA256 hashing sensitive tokens! Adding `|| true` makes it safe to re-run without crashing if already enabled (`services/vault/init.sh`, lines 25–28):

```sh
export VAULT_TOKEN="$ROOT_TOKEN"

vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true
```

Now watch this smart **restart edge case**: I don't want hardcoded `JWT_SECRET` or `ORCHESTRATOR_API_TOKEN` sitting in `.env` — Vault should generate strong 256-bit random keys automatically! **Wait — what if we restart Docker tomorrow?** If `init.sh` generated a brand-new `JWT_SECRET` every time, every logged-in user's JWT would suddenly break! So I ask Vault *"Do you already have a `JWT_SECRET`?"* first. Only if it is empty (first boot!) do I pull 32 random bytes (64 hex chars = 256 bits) from `/dev/urandom` (`services/vault/init.sh`, lines 30–38):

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

Next, I fill **three separate least-privilege drawers**. Notice two things:
1. `auth` gets 6 secrets (including `JWT_SECRET` and Google OAuth), `backend` gets ONLY `DATABASE_URL` and `ORCHESTRATOR_API_TOKEN` (**never** `JWT_SECRET`!), and `orchestrator` gets ONLY `ORCHESTRATOR_API_TOKEN` (**never** the database password!).
2. Look at `"$DATABASE_URL"` vs `"${GOOGLE_CLIENT_ID:-}"`: because `set -u` is on, `DATABASE_URL` has NO `:-` so the script MUST fail if the database URL is missing, whereas Google OAuth variables use `:-` (default to empty string `""`) so SyncSpace still boots cleanly even if someone runs it without Google OAuth (`services/vault/init.sh`, lines 40–53):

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

Finally, I loop through `auth`, `backend`, and `orchestrator` and give each service its own **strictly read-only badge** locked to **its own drawer only**.
- Notice the path in the policy is `"secret/data/${svc}"` (with **`/data/`**!): KV v2 splits every secret into `secret/data/<name>` (values) and `secret/metadata/<name>` (versions/delete), so policies and HTTP fetches MUST include `/data/`.
- `capabilities = ["read"]` means even `auth` itself cannot overwrite or delete its own secrets!
- If a previous token file already exists (re-run), I revoke the old token first so stale tokens don't pile up.
- `-orphan` detaches the badge from the root token, `-period=768h` keeps it alive for 32 days, `-display-name="$svc"` puts `"auth"`/`"backend"`/`"orchestrator"` right into the audit log camera, and `-field=token` outputs just the raw token.
- `chown 1000:1000` and `chmod 0400` make the token file readable ONLY by the non-root `USER node` (UID `1000`) inside our containers — nobody can edit it! (`services/vault/init.sh`, lines 55–73):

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

`vault-init` prints `vault-init: done!` and **dies cleanly (`exit 0`)**. Now Docker starts `auth`, `backend`, `backend-migrate`, and `orchestrator` because they all wait on `vault-init: condition: service_completed_successfully`.

### 1.4 Step 3 of Boot: The `minishell` Waiter (`load-secrets.mjs`) Puts Secrets Into RAM Only!

Now here is the coolest trick in my whole Vault setup. If an evaluator runs `docker inspect syncspace-auth` or `docker compose exec auth env`, they will see **ZERO `JWT_SECRET`**, **ZERO `DATABASE_URL`**, and **ZERO `GOOGLE_CLIENT_SECRET`**! How does `syncspace-auth` still know its secrets?

Think of **42's `minishell`** (`fork()` + `execve(cmd, argv, envp)`):
- In `docker-compose.yml` (lines 538–542), `syncspace-auth` runs `node /vault/load-secrets.mjs node src/server.js` as PID 1, with its badge volume mounted **read-only (`:ro`)** at `/run/vault/token`:

```yaml
entrypoint: ["node", "/vault/load-secrets.mjs"]
command: ["node", "src/server.js"]
volumes:
  - ./services/vault/load-secrets.mjs:/vault/load-secrets.mjs:ro
  - vault_token_auth:/run/vault:ro
```

- Why is the file named `.mjs` instead of `.js`? Because `services/vault/` has **no `package.json`** and **zero npm packages** — `.mjs` tells Node 22 *"this is an ES Module, allow `import` and top-level `await`!"* And we NEED `await` because asking Vault over the network takes a few milliseconds, and we MUST finish receiving the secrets BEFORE starting `server.js`!

Watch `services/vault/load-secrets.mjs` do its job in 3 tiny steps:

First, it grabs the command to run (`cmd = 'node'`, `args = ['src/server.js']`), reads the read-only badge from `/run/vault/token`, and sends a private HTTP GET to Vault (`services/vault/load-secrets.mjs`, lines 4–18):

```js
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
```

Second, Vault KV v2 wraps the JSON answer inside `body.data.data` (outer `data` = Vault envelope, inner `data` = actual secrets). Notice I print **ONLY the count** (`[vault] loaded 6 secrets from secret/data/auth`) — I NEVER log secret values into stdout or Logstash (`services/vault/load-secrets.mjs`, lines 20–23):

```js
const body = await response.json();
const secrets = body.data.data;

console.log(`[vault] loaded ${Object.keys(secrets).length} secrets from ${secretPath}`);
```

Third, I spawn the real app (`node src/server.js`) and hand it `{ ...process.env, ...secrets }` **privately inside the child process's RAM (`envp`)**! `docker inspect` and `docker exec env` only see the container's base environment, NEVER this private child memory! I also forward `SIGTERM`/`SIGINT` so `docker compose down` shuts the server down gracefully, and exit with `code ?? 1` if the child crashes (`services/vault/load-secrets.mjs`, lines 25–32):

```js
const child = spawn(cmd, args, {
  stdio: 'inherit',
  env: { ...process.env, ...secrets },
});

process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
child.on('exit', (code) => process.exit(code ?? 1));
```

### 1.5 Step 4 of Boot: `syncspace-auth` Checks Its Config, Prepares Its Isolated DB Schema, and Opens Port 4000

Inside `services/auth/Dockerfile`, I built a clean multi-stage Alpine image using `npm ci --omit=dev` (using our committed `package-lock.json` so CI/CD builds are 100% reproducible and secure) and dropped root privileges with `USER node` (UID `1000`, matching Vault's `chown 1000:1000`!).

When `node src/server.js` starts, the VERY first thing it does is **fail fast if any critical secret is missing or weak** (for example, if someone accidentally configured a 5-character `JWT_SECRET` locally, it refuses to boot!) (`services/auth/src/config.js`, lines 7–13):

```js
if (!databaseUrl) {
  throw new Error('Missing required environment variable: DATABASE_URL');
}

if (!jwtSecret || jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be set and at least 32 characters long');
}
```

Right below that, I compute three smart settings automatically:
- **`cookieSecure`**: In Docker (`NODE_ENV=production`), cookies automatically become `Secure` (HTTPS-only) unless overridden.
- **`cookiePath`**: In Docker (`docker-compose.yml` line 559), set to `/api/auth` so Chrome ONLY sends auth cookies to `/api/auth/*` and NEVER wastes them on `/api/rooms` or static files.
- **`googleEnabled`**: Only `true` if all 3 Google variables are filled — if someone boots SyncSpace without Google keys, the service still starts cleanly and just returns `503` on the Google button (`services/auth/src/config.js`, lines 15–31):

```js
const cookieSecure =
  process.env.COOKIE_SECURE !== undefined
    ? process.env.COOKIE_SECURE === 'true'
    : nodeEnv === 'production';

const adminBootstrapEmail =
  process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || null;

const googleEnabled = Boolean(
  googleClientId && googleClientSecret && googleRedirectUri,
);
const frontendUrl = (process.env.FRONTEND_URL?.trim() || corsOrigin).replace(/\/$/, '');
```

Next, `db.js` opens a **bounded PostgreSQL connection pool** (`max: 10`, 5s connect timeout) AND attaches `pool.on('error', ...)` so if Postgres ever drops an idle TCP socket, Node logs it cleanly instead of crashing with an unhandled event error (`services/auth/src/db.js`, lines 10–21):

```js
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
```

Then — **BEFORE** opening HTTP port `4000` — `server.js` runs `await db.initSchema()`, which executes `001_init_auth_schema.sql`. Everything in that SQL file is **100% idempotent** (safe to run on every restart!). Because PostgreSQL has no `CREATE TYPE IF NOT EXISTS`, I check `pg_type` in a `DO $$` block to create `auth.global_role AS ENUM ('USER', 'ADMIN')`, then create my 3 isolated tables inside the `auth` schema (`services/auth/src/migrations/001_init_auth_schema.sql`, lines 16–45):
- `auth.users`: UUID PK, unique `username`, unique `email`, **nullable `password_hash`** (NULL for Google-only users!), `display_name`, `global_role` ENUM.
- `auth.refresh_tokens`: `user_id` FK with **`ON DELETE CASCADE`**, `token_hash CHAR(64) UNIQUE` (SHA-256), `expires_at`, `revoked_at`.
- `auth.oauth_accounts`: `user_id` FK with **`ON DELETE CASCADE`**, `provider`, `provider_user_id`, **`UNIQUE (provider, provider_user_id)`** so one Google account can NEVER link to two SyncSpace accounts!

And finally, `server.js` hooks up clean graceful shutdown (`SIGTERM`/`SIGINT` closes Fastify first, then the DB pool) and opens port `4000`, while `GET /health` runs `SELECT 1` (`200` if Postgres answers, `503` if down) so Docker knows `syncspace-auth` is healthy (`services/auth/src/server.js`, lines 9–23):

```js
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
```

---

## Story 2: Alice Signs Up (Registration, Argon2id, & Stopping Cheaters)

Now imagine **Alice** opens `https://localhost:8443/signup` and types:
- `username`: `"alice"`
- `email`: `"Alice@SyncSpace.local"`
- `password`: `"MyStrongPass123!"`

At the exact same time, **Hacker Eve** tries to cheat the signup endpoint in every possible way. Watch how my code stops Eve and handles Alice step by step.

### 2.1 Edge Case 1: Hacker Eve Tries Mass Assignment (`"globalRole": "ADMIN"`)

Imagine Eve opens `curl` and sends:
`{ "username": "eve", "email": "eve@evil.com", "password": "Password123!", "globalRole": "ADMIN" }`.

Here is a sneaky Fastify trap: by default, Fastify's AJV validator has `removeAdditional: true`, which silently deletes extra fields and still returns `201 Created`! I turned that off globally in `services/auth/src/app.js` (lines 14–21):

```js
const fastify = Fastify({
  logger,
  ajv: {
    customOptions: {
      removeAdditional: false,
    },
  },
});
```

And on `POST /auth/register`, I locked the request body with `additionalProperties: false`, strict username regex (`^[a-zA-Z0-9_]+$`, 3–32 chars), email format, and password length `8–128` (min 8 against weak passwords; max 128 so Eve cannot send a 10 MB string to DoS Argon2id!). The moment Eve sends `"globalRole": "ADMIN"`, Fastify rejects her with **`400 Bad Request`** BEFORE my code even runs (`services/auth/src/routes/auth.js`, lines 68–78):

```js
body: {
  type: 'object',
  required: ['username', 'email', 'password'],
  additionalProperties: false,
  properties: {
    username: { type: 'string', minLength: 3, maxLength: 32, pattern:'^[a-zA-Z0-9_]+$' },
    email: { type: 'string', format: 'email', maxLength: 255 },
    password: { type: 'string', minLength: 8, maxLength: 128 },
    displayName: { type: 'string', minLength: 1, maxLength: 100 },
  },
},
```

### 2.2 Edge Case 2: Case Trick (`Alice@Gmail.com` vs `alice@gmail.com`) & First Admin Bootstrap

What if Alice registers with `Alice@SyncSpace.local` and later tries to register again with `alice@syncspace.local`? I always `.trim().toLowerCase()` the email before touching the database so both normalize to `alice@syncspace.local`. If she didn't type a `displayName`, I default it to her `username`.

And how do we get our first platform `ADMIN` without hardcoding a default admin password in the codebase? If the normalized email matches `ADMIN_BOOTSTRAP_EMAIL` (loaded from Vault!), I assign `'ADMIN'`; everyone else gets `'USER'` (`services/auth/src/routes/auth.js`, lines 90–97):

```js
const username = request.body.username.trim();
const email = request.body.email.trim().toLowerCase();
const displayName = request.body.displayName?.trim() || username;

const globalRole =
  fastify.config.adminBootstrapEmail && email === fastify.config.adminBootstrapEmail
    ? 'ADMIN'
    : 'USER';
```

### 2.3 Why I Hash Alice's Password With Argon2id (Not SHA-256!)

Suppose a hacker somehow dumps `auth.users`. With a fast hash like SHA-256, a modern GPU can guess **billions** of human passwords per second!

With **Argon2id**, every single password guess is forced to allocate **64 MiB of RAM** (`memoryCost: 65536`), run **3 passes** (`timeCost: 3`), across **4 lanes** (`parallelism: 4`), and Argon2 automatically adds a unique random **salt** per user (so even if Alice and Bob pick the exact same password, their hashes look completely different, killing rainbow tables!) (`services/auth/src/security/hashing.js`, lines 4–18):

```js
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
};

export async function hashPassword(plainPassword) {
  return argon2.hash(plainPassword, ARGON2_OPTIONS);
}
```

### 2.4 Edge Case 3: Duplicate Username/Email Race Condition & Never Leaking `password_hash`

What if two users try to register `"alice"` at the exact same millisecond? Instead of doing a slow, racy `SELECT` before `INSERT`, I let PostgreSQL's `UNIQUE` index act as the single judge and catch PostgreSQL error code `'23505'` (`unique_violation`), returning a clean `409 Conflict` (`services/auth/src/routes/auth.js`, lines 101–114):

```js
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

Notice two extra protections right here:
1. Every SQL query uses `$1, $2, ...` parameterized placeholders — **zero SQL injection** possible.
2. `password_hash` is stripped **twice** — first by `toPublicUser()` (which whitelists only safe fields and converts `snake_case` to `camelCase`) and second by Fastify's `publicUserSchema` response schema, so `password_hash` can NEVER accidentally leak in any API response!

---
## Story 3: Alice Logs In, Refreshes Her Browser (F5), and Logs Out

Now Alice goes to `/signin` and logs in with either her username (`alice`) OR her email (`ALICE@SyncSpace.local`). Watch every single mechanism and hacker defense that triggers during her session.

### 3.1 Flexible Login & Case-Insensitive Email Lookup

Our API lets callers pass `identifier`, `username`, OR `email`. If someone sends none of them (or just spaces `"   "`), I reject it immediately with `400`. Otherwise, I run ONE parameterized query that matches either exact `username` OR lowercase `email` (`services/auth/src/routes/auth.js`, lines 149–166):

```js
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
```

### 3.2 Edge Case: The Timing Attack (3ms vs 80ms) AND Google-Only Users!

Picture Hacker Eve trying to find out if `ceo@company.com` has a SyncSpace account. She tries logging in with `ceo@company.com` and password `"wrong"`.
- If I returned `401` immediately when `!user`, PostgreSQL takes **3 milliseconds** → Eve knows immediately *"This email does NOT exist!"*
- If `ceo@company.com` DOES exist, Argon2id takes **80 milliseconds** → Eve watches her stopwatch and knows *"Aha! This email EXISTS!"*

AND what if **Bob signed up via Google OAuth only**? Bob's `password_hash` column in PostgreSQL is `NULL`! If Eve tries to log in as Bob with a password and I returned early in 3ms, Eve would learn that Bob is a Google-only user!

Here is how I defeated BOTH leaks in one stroke: at module startup, I pre-compute ONE dummy Argon2id hash (`dummyHashPromise`, computed once so we don't waste CPU re-hashing it on every request). Whenever `storedHash` is `null` (user doesn't exist **OR** user is Google-only!), I STILL run `argon2.verify(dummyHash, plainPassword)` so every failed login takes the exact same ~80ms! And the `try/catch` ensures even a corrupted DB hash returns `false` instead of crashing with `500` (`services/auth/src/security/hashing.js`, lines 11–32):

```js
const dummyHashPromise = argon2.hash(
  'syncspace-dummy-timing-shield-never-matched',
  ARGON2_OPTIONS,
);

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
```

And back in `/auth/login`, whether `!user` or `!isValid`, I ALWAYS return the exact same generic `401 Invalid credentials` — never telling Eve *which* part was wrong (`services/auth/src/routes/auth.js`, lines 170–174):

```js
const isValid = await verifyPassword(user?.password_hash ?? null, request.body.password);

if (!user || !isValid) {
  return reply.code(401).send({ error: 'Invalid credentials' });
}
```

### 3.3 Why Alice Gets TWO Tokens Instead of One (15m RAM JWT + 7d HttpOnly Cookie)

Once Alice's password matches, why don't I just give her one 7-day JWT and put it in `localStorage`?
- If you put a 7-day JWT in `localStorage`, ONE tiny XSS bug lets a hacker steal it with `localStorage.getItem('token')` and own Alice's account for an entire week!
- Instead, I use a **Dual-Token System**:
  1. **Short-lived Access JWT (`15 minutes`)** returned in JSON — React stores it ONLY inside JavaScript RAM (never `localStorage`!). Even if stolen, it dies in 15 minutes.
  2. **Long-lived Refresh Token (`7 days`)** hidden inside an `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/api/auth` cookie!

First, look at how I configure `@fastify/jwt` in `services/auth/src/hooks/auth.js` (lines 4–14 & 42). Notice TWO sneaky things I guarded against:
1. I explicitly pin `HS256` on BOTH `sign` AND `verify` — blocking the classic JWT `"alg": "none"` hack where an attacker strips the signature and claims the token needs no algorithm!
2. I wrap `authPlugin` with `fp(authPlugin)` (`fastify-plugin`) because Fastify isolates plugins by default — without `fp`, `fastify.jwt`, `fastify.authenticate`, and `fastify.requireAdmin` would be invisible to my route files!

```js
// services/auth/src/hooks/auth.js (lines 4-14 & 42)
async function authPlugin(fastify, { jwtSecret }) {
  await fastify.register(fastifyJwt, {
    secret: jwtSecret,
    sign: { algorithm: 'HS256', expiresIn: '15m' },
    verify: { algorithms: ['HS256'] },
  });
  ...
}
export default fp(authPlugin);
```

Second, look at how I create Alice's **7-day Refresh Token**:
- I generate 64 random bytes (`512 bits` of pure randomness — $2^{512}$ possibilities!).
- **Why do I hash the refresh token with SHA-256 instead of Argon2id?** Because nobody in the universe can brute-force 512 random bits! Fast SHA-256 makes `/auth/refresh` take microseconds (saving 64 MiB of RAM!) while STILL making a stolen `auth.refresh_tokens` database table 100% useless because you cannot reverse SHA-256 back into the raw cookie! (`services/auth/src/security/hashing.js`, lines 34–40):

```js
export function generateRefreshToken() {
  return crypto.randomBytes(64).toString('base64url');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
```

Then `issueRefreshSession()` saves ONLY `tokenHash` (the SHA-256 hash) in PostgreSQL and sends the raw token to Chrome inside a fortress cookie (`services/auth/src/routes/auth.js`, lines 33–59):
- `httpOnly: true` → JavaScript (`document.cookie`) CANNOT read it (defeats XSS!).
- `secure: true` (in production) → Chrome ONLY sends it over HTTPS (defeats Wi-Fi sniffing!).
- `sameSite: 'strict'` → `evil.com` can NEVER trick Chrome into sending it (defeats CSRF!).
- `path: '/api/auth'` (in Docker) → Chrome ONLY sends it to `/api/auth/*`, never to `/api/rooms` or `/ws/`.

```js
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

### 3.4 Alice Presses F5 (or 15 Minutes Pass): Atomic Refresh Rotation!

When Alice presses F5, React's JS RAM wipes — her 15m Access JWT is gone! Immediately, React calls `POST /api/auth/refresh`. Chrome automatically attaches the hidden `HttpOnly` `refresh_token` cookie.

**Now pause for a killer edge case — The Millisecond Race / Stolen Replay Attack!**
Suppose a hacker somehow grabbed an old refresh token, OR two requests arrive at the **exact same millisecond** with the exact same refresh cookie.
- If I wrote a naive `SELECT` (to check if valid) followed by a second `UPDATE` (to mark it used), BOTH requests could pass the `SELECT` before either ran `UPDATE`, creating TWO live sessions from one token!
- Instead, I burn the old token in **ONE SINGLE ATOMIC SQL `UPDATE`**! PostgreSQL locks that row during the `UPDATE`. Only the FIRST request matches `revoked_at IS NULL AND expires_at > NOW()`, sets `revoked_at = NOW()`, and gets `RETURNING user_id`. Any second request (or any hacker replaying an already-used/expired token!) matches **0 rows**, gets its cookie wiped, and receives **`401`** (`services/auth/src/routes/auth.js`, lines 219–234):

```js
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
```

And what if an admin **deleted Alice** while her 7-day cookie was still sitting in Chrome? Right after burning the old cookie, I query `auth.users WHERE id = $1`. If `!user`, I clear the cookie and return `401 User account no longer exists`! Otherwise, I mint a fresh 15m JWT (carrying her latest live role/username!) AND rotate in a brand-new 7-day `refresh_token` cookie via `issueRefreshSession()` (`services/auth/src/routes/auth.js`, lines 238–264).

### 3.5 Alice Clicks Logout (and a Sneaky Browser Cookie Bug I Avoided!)

When Alice logs out, `POST /auth/logout` hashes her cookie, sets `revoked_at = NOW()` in PostgreSQL, and clears the browser cookie.

**Watch out for this sneaky browser edge case**: browsers identify cookies by `(name, domain, path)`! Because my cookie was saved with `path: '/api/auth'`, calling plain `reply.clearCookie('refresh_token')` would try to delete `path: '/'` and **leave the real `/api/auth` cookie alive in Chrome!** Passing the exact same `getRefreshCookieOption(fastify.config)` guarantees Chrome deletes the exact right cookie! And if Alice clicks Logout twice (no cookie left), `if (rawToken)` skips the SQL query and still cleanly returns `200 Logged out` (`services/auth/src/routes/auth.js`, lines 284–300):

```js
const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];

if (rawToken) {
  const tokenHash = hashToken(rawToken);
  await fastify.db.query(
    `UPDATE auth.refresh_tokens
    SET revoked_at = NOW()
    WHERE token_hash = $1
      AND revoked_at IS NULL`,
    [tokenHash],
  );
}
reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));

return reply.code(200).send({ message: 'Logged out' });
```

Similarly, when the frontend calls `GET /auth/me` with `Authorization: Bearer <jwt>`, `fastify.authenticate` checks the JWT signature (`401` if invalid/expired), and then the route queries **live `auth.users`** (instead of echoing `request.user` from the token) so a deleted account immediately gets `401` (`services/auth/src/routes/auth.js`, lines 322–336).

---

## Story 4: Alice Creates a Room — How Dev 3's Backend Trusts Her Without Ever Knowing `JWT_SECRET` (`/internal/verify`)

Now Alice is logged in and clicks **"Create Room"**. Her browser sends `POST https://localhost:8443/api/rooms` with header `Authorization: Bearer <15m_JWT>`.

Nginx routes `/api/rooms` to **Dev 3's NestJS `syncspace-backend`**.
Remember my golden rule from Story 1: **`syncspace-backend` does NOT have `JWT_SECRET`!** So how does Backend check if Alice's JWT is real?

Backend makes an internal server-to-server call over Docker's private `backend` network:
`POST http://auth:4000/internal/verify`

### 4.1 Why Hackers Can NEVER Call `/internal/verify` From Outside

In `infra/nginx/conf.d/default.conf.template` (lines 121–152), Nginx ONLY proxies `/api/auth/` → `auth:4000/auth/` and `/api/rbac/` → `auth:4000/rbac/`. And `syncspace-auth` publishes **zero host ports**. That means `/internal/verify`, `/health`, and `/docs` are 100% invisible from the internet!

### 4.2 Flexible Header-or-Body Contract (No Empty `{}` Needed!)

During integration, Dev 3's NestJS guard sent the JWT in the `Authorization: Bearer ...` header without a JSON body. Setting `body: { type: ['object', 'null'], additionalProperties: false, ... }` lets callers pass the token EITHER in `{ "token": "..." }` OR in `Authorization: Bearer ...` with zero body (`services/auth/src/routes/internal.js`, lines 8–24):

```js
body: {
  type: ['object', 'null'],
  additionalProperties: false,
  properties: {
    token: { type: 'string', minLength: 1 },
  },
},
...
const authHeader = request.headers.authorization;
const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
const token = request.body?.token ?? headerToken;

if (!token) {
  return reply.code(401).send({ valid: false, error: 'Missing token' });
}
```

### 4.3 Edge Case: How I Killed the 15-Minute Stale-JWT Bug!

Imagine this nightmare scenario:
- At **10:00 AM**, Bob logs in and gets a valid 15-minute JWT (`{ sub: bobId, username: "bob", role: "ADMIN" }`).
- At **10:01 AM**, Admin Hamza **deletes** Bob (or demotes Bob to `USER`, or renames him to `bob_old`).
- At **10:02 AM**, Bob sends a request to Dev 3's backend using his 10:00 AM JWT!

If `/internal/verify` ONLY checked `fastify.jwt.verify(token)` and trusted the token's payload, Bob could keep using the entire app for **13 more minutes** even after being deleted (and Backend's profile sync could even re-create his deleted profile row!), or keep acting as `ADMIN` after being demoted!

So watch the exact two-step check I wrote in `services/auth/src/routes/internal.js` (lines 26–49):
1. **First**, verify the HS256 JWT signature purely in RAM (`401` in microseconds if forged/expired — never touches PostgreSQL for junk tokens!).
2. **Second**, query **live PostgreSQL `auth.users`** by `payload.sub`! If Bob was deleted (`!user`), return **`401`** immediately. If Bob was renamed or demoted, return the **fresh database values (`user.username`, `user.email`, `user.global_role`)** — NOT the stale JWT claims! Zero-second revocation!

```js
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
```

---

## Story 5: The Admin Dashboard — Global RBAC & Stopping Admin Self-Destruction

In SyncSpace, roles work on **two separate layers**:
- **Layer 1 (Global RBAC — MY domain in `services/auth`)**: `USER` vs `ADMIN` across the whole platform (`/api/rbac/admin/users`).
- **Layer 2 (Room RBAC — Dev 3's domain in `services/backend`)**: `OWNER`, `MODERATOR`, `MEMBER` inside each watch room.

Now imagine **Admin Hamza** opens `/admin` to manage users — AND imagine **Regular User Bob** (and even a **demoted ex-Admin**) trying to break into it!

### 5.1 Edge Case 1: Demoted Admin Still Holding an Old `"role": "ADMIN"` JWT!

Every admin route in `services/auth/src/routes/rbac.js` runs TWO guards in order:
`preHandler: [fastify.authenticate, fastify.requireAdmin]`

Look at `requireAdmin` in `services/auth/src/hooks/auth.js` (lines 24–39): I NEVER check `if (request.user.role !== 'ADMIN')`! Just like `/internal/verify`, I query live `auth.users`:
- Deleted admin → **`401 User account no longer exists`**
- Regular `USER` OR a freshly demoted admin whose JWT still says `"ADMIN"` → **`403 Admin privileges required`**!

```js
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
```

### 5.2 Edge Case 2: Bad UUID, Empty `{}` Body, Unknown Fields, or Blank `"   "` Display Name!

When Hamza edits a user via `PATCH /api/rbac/admin/users/:userId`, watch four subtle input edge cases I blocked cleanly before touching PostgreSQL (`services/auth/src/routes/rbac.js`, lines 13–19 & 83–92 & 104–107):
1. **Invalid UUID** (`/users/hello123`): `format: 'uuid'` catches it at AJV (`400`) so Postgres never throws a 500 crash.
2. **Empty `{}` body**: `minProperties: 1` rejects it with `400`.
3. **Unknown field** (`{ "email": "hack@evil.com" }`): `additionalProperties: false` rejects it with `400`.
4. **Spaces-only display name** (`{ "displayName": "   " }`): `.trim() || null` turns `""` into `null`, so `COALESCE` keeps the old display name instead of wiping it blank!

```js
const userIdParamsSchema = {
  type: 'object',
  required: ['userId'],
  properties: { userId: { type: 'string', format: 'uuid' } },
};
// Inside PATCH body schema:
additionalProperties: false,
minProperties: 1,
// Inside handler:
const newUsername = request.body.username?.trim() ?? null;
const newDisplayName = request.body.displayName?.trim() || null;
const newRole = request.body.globalRole ?? null;
```

### 5.3 Edge Case 3: Anti-Lockout Guards (Admin Cannot Demote or Delete Himself, NOR the Last Admin!)

Think about what would happen if SyncSpace only has ONE admin (Hamza) and Hamza accidentally demotes himself to `USER` or deletes himself — **nobody on Earth could ever open `/admin` again!**

I built **two Anti-Lockout Guards** on BOTH `PATCH` and `DELETE`:
- **Guard #1 (Self-Protection)**: Hamza CAN still edit his own `username` or `displayName`, **but** if he tries to set his own `globalRole` to `'USER'` (`PATCH`) or delete himself (`DELETE`), I block it with **`400`**!
- **Guard #2 (Last-Admin Protection)**: If the target user is an `ADMIN` and Hamza tries to demote or delete them, I count total admins in Postgres (`SELECT COUNT(*)::int AS total ...`). **Why `::int`?** Because Postgres `COUNT(*)` returns a `BIGINT`, which Node's `pg` driver turns into a string `"1"` — casting `::int` makes it a real number `1`! If `adminCount <= 1`, I block it with **`400`**! (`services/auth/src/routes/rbac.js`, lines 32–37, 109–127):

```js
async function countAdmins(db) {
  const result = await db.query(
    "SELECT COUNT(*)::int AS total FROM auth.users WHERE global_role = 'ADMIN'",
  );
  return result.rows[0].total;
}

// Inside PATCH /rbac/admin/users/:userId:
if (userId === request.user.sub && newRole === 'USER') {
  return reply.code(400).send({ error: 'Admins cannot demote their own account' });
}
...
if (targetUser.global_role === 'ADMIN' && newRole === 'USER') {
  const adminCount = await countAdmins(fastify.db);
  if (adminCount <= 1) {
    return reply.code(400).send({ error: 'Cannot demote the last remaining admin' });
  }
}
```

### 5.4 Clean Partial Updates (`COALESCE`) & Instant Global Lockout on `DELETE`

If Hamza sends ONLY `{ "globalRole": "ADMIN" }` (leaving username and displayName untouched), PostgreSQL's `COALESCE($1, username)` keeps the old column whenever the parameter is `NULL` — one clean parameterized SQL query, no dynamic string building! And if Hamza tries to rename Bob to a username already taken by Alice, catching `'23505'` returns **`409 Username already exists`** (`services/auth/src/routes/rbac.js`, lines 129–147):

```js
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
```

And when Hamza runs `DELETE /rbac/admin/users/:userId` (`DELETE FROM auth.users WHERE id = $1`, line 194):
1. PostgreSQL's **`ON DELETE CASCADE`** automatically deletes all of Bob's rows in `auth.refresh_tokens` and `auth.oauth_accounts`.
2. My live DB check in `/internal/verify`, `/auth/me`, and `requireAdmin` immediately rejects Bob's active 15m JWT with **`401`** — instant global lockout!

---
## Story 6: Alice Clicks "Continue With Google" — The 7-Hop Story Made Ridiculously Easy

Before following Alice across the 7 hops, remember **two tiny rules** that make Google OAuth 100% crystal clear forever:

**Rule 1 — Know the 3 Google keys (all stored encrypted in Vault `secret/data/auth`):**
- **`GOOGLE_CLIENT_ID`** = SyncSpace's **public shop sign**. Everyone (including Chrome) is allowed to see it in the Hop 1 URL so Google knows *"Oh, it's SyncSpace asking!"*.
- **`GOOGLE_CLIENT_SECRET`** = SyncSpace's **top-secret backdoor password**. Chrome **NEVER** sees it, URLs **NEVER** contain it, React **NEVER** has it — it ONLY travels once in Hop 4 privately from my Docker container to Google!
- **`GOOGLE_REDIRECT_URI`** = `https://localhost:8443/api/auth/google/callback` (the ONLY callback URL whitelisted in my Google Cloud Console — I deleted plain HTTP!). Google refuses to redirect anywhere else!

**Rule 2 — There are TWO different roads:**
- **Road 1 (Public Chrome Street — Hops 1, 2, 3, 7)**: Traffic passes through Alice's browser URL bar. Anything in a URL can appear in Chrome history or screenshots, so we **NEVER** put `GOOGLE_CLIENT_SECRET` or real tokens in the URL!
- **Road 2 (Private Docker Back-Alley — Hops 4, 5, 6)**: Direct HTTPS calls from my `syncspace-auth` container straight to Google's servers, plus SQL queries to PostgreSQL. Alice's Chrome NEVER sees Road 2!

Now let's walk with Alice from click to `/home`!

### Hop 1: Alice Clicks the Google Button (`GET /auth/google`)

Alice clicks **"Continue with Google"**. Chrome navigates to `https://localhost:8443/api/auth/google` (Nginx forwards to `auth:4000/auth/google`).

First, **edge case**: what if SyncSpace was booted without Google OAuth credentials in `.env`? Instead of redirecting Alice to a broken URL with `client_id=null`, I check `googleEnabled` and cleanly return `503` (`services/auth/src/routes/oauth.js`, lines 167–171):

```js
if (!fastify.config.googleEnabled) {
  return reply
    .code(503)
    .send({ error: 'Google OAuth is not configured on this server' });
}
```

Next, I generate a random 32-byte secret ticket called **`state`** (example: `k9Xp2...`) and put **Copy #1** inside Alice's browser cookie (`oauth_state`, valid 5 minutes) and **Copy #2** inside Google's redirect URL!

**STOP — Two Golden Questions Evaluators ALWAYS Ask Right Here:**

1. ***"Isn't saving `state` in Alice's browser cookie instead of PostgreSQL insecure?"***
   Think about it simply: Hacker Eve on `evil.com` wants to trick Alice into logging into Eve's account. Because Alice's `oauth_state` cookie is **`HttpOnly`**, **`Secure`**, and belongs to `localhost:8443`, **Eve can neither read Alice's cookie nor write a cookie into Alice's browser!** So ONLY Alice's browser — if Alice herself clicked the button on SyncSpace — holds the matching copy! Zero database bloat, 100% secure!
2. ***"Why is `oauth_state` `SameSite=Lax`, while `refresh_token` is `SameSite=Strict`?"***
   Think about what Chrome does in Hop 3: Google redirects Alice's address bar from `accounts.google.com` → `localhost:8443/api/auth/google/callback`. That is a **cross-site jump**!
   - With **`Strict`**, Chrome says *"NO cookies on ANY cross-site jump!"* → `request.cookies.oauth_state` becomes `undefined` → Google login **crashes with 403**!
   - With **`Lax`**, Chrome says *"Block hidden cross-site background attacks (`POST` forms, `fetch`, `<iframe>`), BUT allow sending the cookie on a visible top-level `GET` redirect!"* Notice Chrome does NOT have a "Google whitelist" — `Lax` allows any visible top-level `GET` jump, and even if `evil.com` redirects Alice's tab to our callback, `evil.com` STILL cannot read Alice's `HttpOnly` cookie to forge the matching `?state=` in the URL!

Here is the exact code for Hop 1 (`services/auth/src/routes/oauth.js`, lines 10–17 & 173–190):

```js
function getStateCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: config.cookiePath,
  };
}
...
const state = crypto.randomBytes(32).toString('base64url');

reply.setCookie(OAUTH_STATE_COOKIE, state, {
  ...getStateCookieOptions(fastify.config),
  maxAge: OAUTH_STATE_MAX_AGE_SECONDS, // 300s (5 minutes)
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
```

Notice `prompt: 'select_account'` — that forces Google to always show the account chooser (super helpful when testing multiple accounts during evaluation!).

### Hop 2: Alice Logs In On Google (My Server Is Completely Asleep!)

During Hop 2, my `syncspace-auth` container does **nothing**. Alice types her Google password strictly on `accounts.google.com` (SyncSpace never sees her password!).
- Google verifies that `redirect_uri` matches our Cloud Console whitelist (blocking hackers from swapping `redirect_uri=https://evil.com/steal`).
- Google creates a **60-second single-use ticket (`code`)** — NOT a real token, because Hop 2 travels through the public Chrome URL! Without our hidden `GOOGLE_CLIENT_SECRET`, that `code` is worthless to anyone who steals it!
- Google redirects Chrome back to:
  `https://localhost:8443/api/auth/google/callback?code=4/0Af...&state=k9Xp2...`

### Hop 3: Callback Arrives & The Security Gate (`GET /auth/google/callback`)

Chrome arrives at my callback carrying BOTH `?code=4/0Af...&state=k9Xp2...` in the URL AND `Cookie: oauth_state=k9Xp2...` in the header (thanks to `SameSite=Lax`!).

Look at the **four defenses** I run right at the front door in strict order (`services/auth/src/routes/oauth.js`, lines 208–223):

1. **Burn the `oauth_state` cookie IMMEDIATELY**: Even before checking `error` or `state`, I delete the cookie so it can never be reused!
2. **Edge Case — Alice Clicks "Cancel" on Google**: Google sends `?error=access_denied`. Instead of showing ugly raw JSON, I redirect her smoothly back to `/signin?oauth_error=cancelled` so React displays a nice message!
3. **Attack — Eve's Login-CSRF Trap Link**: Imagine Eve starts OAuth on her own computer, catches her own `?code=EVE_CODE&state=EVE_STATE`, and tricks Alice into clicking that link so Alice gets silently logged into **Eve's account**! Because Alice's Chrome does NOT have `Cookie: oauth_state=EVE_STATE`, `safeStateEqual()` fails → **`403 Invalid or missing OAuth state`**!
4. **Edge Case — Missing or Empty `code`**: If `code` is missing or empty, return **`400 Missing OAuth authorization code`** without wasting a call to Google!

```js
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

**Why did I write `safeStateEqual()` instead of `state === cookieState`?**
Think of picking a combination lock: regular `===` stops checking on the very first wrong character (`"X..."` fails instantly at byte 0; `"k9Xp..."` checks 4 bytes before failing and takes a few nanoseconds longer). A timing attack measures those tiny differences to guess secrets byte by byte!
`crypto.timingSafeEqual(bufA, bufB)` ALWAYS checks every single byte in constant time!
**AND watch the crash-prevention edge case**: Node's `timingSafeEqual()` **throws a crash (`RangeError`)** if the two buffers have different lengths (e.g., attacker sends `?state=abc`), or a `TypeError` if attacker sends `?state[]=a&state[]=b` (an array!). Checking `typeof` and `bufA.length !== bufB.length` first guarantees it NEVER crashes (`services/auth/src/routes/oauth.js`, lines 19–29):

```js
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

### Hop 4: Private Back-Alley #1 — Trading `code` + `GOOGLE_CLIENT_SECRET`

Now we jump onto **Road 2 (Private Server-to-Server HTTPS inside Docker)**. Chrome never sees this! My `syncspace-auth` container privately `POST`s the 60-second `code` + `GOOGLE_CLIENT_ID` + **`GOOGLE_CLIENT_SECRET`** (the ONLY time the secret is ever sent!) + `GOOGLE_REDIRECT_URI` straight to `https://oauth2.googleapis.com/token`.

Google verifies all 4 values, **destroys the 60-second `code` permanently** (so nobody can replay it), and hands back Google's temporary token (`ya29.a0Af...`).
**Never confuse these two tokens:** `ya29...` is **Google's token** (used once in Hop 5 and thrown away) — it is **NOT** a SyncSpace JWT! (`services/auth/src/routes/oauth.js`, lines 31–55):

```js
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

**Where are those `throw new Error(...)` calls caught?** Right inside the `try { ... } catch (err)` of `/auth/google/callback` (lines 248–251)! If Google is down, or the `code` expired, or `access_token` is missing, `request.log.error({ err }, 'Google OAuth callback failed')` logs the full technical error internally for debugging while returning ONLY a safe generic **`502 Bad Gateway`** to Alice's browser so zero internal details leak:

```js
} catch (err) {
  request.log.error({ err }, 'Google OAuth callback failed');
  return reply.code(502).send({ error: 'Google authentication failed' });
}
```

### Hop 5: Private Back-Alley #2 — Asking Google Who Alice Is & Blocking Unverified Emails!

Still privately inside Docker, I call Google's `https://openidconnect.googleapis.com/v1/userinfo` sending `Authorization: Bearer ya29...`. Google replies with Alice's permanent Google ID (`sub`), `email`, `email_verified`, and `name`. Right after this call, `ya29...` is discarded forever (`services/auth/src/routes/oauth.js`, lines 57–73):

```js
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

**HUGE Attack Edge Case — Why Can Google Ever Say `email_verified: false`?**
Because anyone can create a Google account using a **non-Gmail** address like `alice@yahoo.com` and NEVER click the verification link! Now picture what Hacker Eve could do without this check:
1. **Account Takeover**: Real Alice registered on SyncSpace with `alice@yahoo.com` + a password. Eve makes an unverified Google account claiming `alice@yahoo.com` and clicks "Continue with Google". Without this gate, Hop 6 would link Eve's Google ID straight onto real Alice's SyncSpace account — **instant account takeover!**
2. **Pre-Hijacking**: Even if Alice hasn't signed up yet, Eve could squat on `alice@yahoo.com` first!

So in Hop 5, I strictly require `profile.emailVerified === true` (exact boolean `true`) and slam the door with **`403`** if not (`services/auth/src/routes/oauth.js`, lines 233–237):

```js
if (!profile.googleSub || !profile.email || !profile.emailVerified) {
  return reply
    .code(403)
    .send({ error: 'Google account email must be verified' });
}
```

### Hop 6: The 3 PostgreSQL Branches (Returning User → Link Existing → Create Brand-New)

Now I have a 100% verified Google user. In `findOrCreateGoogleUser()`, I check PostgreSQL in **three strict branches in order**:

**Branch 1 — Returning Google User (Checked by permanent `sub` FIRST!):**
Why do I look up Google's numeric `sub` (`provider_user_id`) **BEFORE** checking `email`? Because an email address can change later (e.g. a Google Workspace rename), whereas Google's `sub` is permanent like a passport number (`services/auth/src/routes/oauth.js`, lines 102–111):

```js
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

**Branch 2 — First-Time Google Login for an Existing Password User (Safe Account Linking!):**
Suppose Alice already registered last week with `alice@gmail.com` + password, and today she clicks "Continue with Google" for the first time. Because Hop 5 already proved `email_verified === true`, I find her existing row by email and link Google to it!
- **Double-Click Race Edge Case**: What if Alice double-clicks and two callbacks run `INSERT INTO auth.oauth_accounts` at the exact same millisecond? Adding **`ON CONFLICT (provider, provider_user_id) DO NOTHING`** tells Postgres *"if that exact `(google, sub)` link already got inserted 1ms ago, silently skip it instead of crashing with error 23505!"* (`services/auth/src/routes/oauth.js`, lines 113–129):

```js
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

**Branch 3 — Brand-New SyncSpace User (`password_hash = NULL`):**
Google doesn't give us a SyncSpace username, so `pickUniqueUsername()` builds a clean, unique one from the email prefix!
Walk through a concrete example:
- Email = `"Alice.Smith+work@gmail.com"` → `split('@')[0]` gives `"Alice.Smith+work"` → `.toLowerCase()` gives `"alice.smith+work"` → `.replace(/[^a-z0-9_]/g, '_')` turns `.` and `+` into `_` (`"alice_smith_work"`) → `.replace(/^_+|_+$/g, '')` strips leading/trailing `_` → `.slice(0, 24)` caps at 24 chars (leaving room for `_9999` inside our 32-char limit!).
- Tiny email like `"a@gmail.com"` (`length < 3`) → falls back to `"user_a"` (or `"user_sync"` if empty!).
- Taken username (`"alice"` already exists) → retries up to 5 times appending random 4 digits (`"alice_4821"`), and if all 5 collide, falls back to `"user_<12 random hex chars>"`! (`services/auth/src/routes/oauth.js`, lines 75–99):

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

Then I slice `displayName` to 100 chars (never overflowing `VARCHAR(100)`), check `ADMIN_BOOTSTRAP_EMAIL`, insert the new user with **`password_hash = NULL`**, and link `auth.oauth_accounts` (`services/auth/src/routes/oauth.js`, lines 131–154):

```js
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
```

### Hop 7: Handing Over the Session & Landing on `/home` (Zero Tokens in URL!)

Now I call the **exact same `issueRefreshSession()` helper** from Story 3 (putting `refresh_token` in Alice's `HttpOnly; Secure; SameSite=Strict; Path=/api/auth` cookie and saving its SHA-256 hash in PostgreSQL), and redirect Chrome to `https://localhost:8443/home` with **ZERO tokens in the URL** (`services/auth/src/routes/oauth.js`, lines 245–247):

```js
await issueRefreshSession(fastify, reply, userId);

return reply.redirect(`${fastify.config.frontendUrl}/home`);
```

**Wait — why does `SameSite=Strict` on `refresh_token` STILL work cleanly right after Google OAuth?**
1. `SameSite` ONLY restricts **sending** cookies — Chrome ALWAYS **saves** the `Set-Cookie: refresh_token=...` header from `localhost:8443` during Hop 7!
2. Chrome follows the redirect and loads our React SPA at `https://localhost:8443/home`. Now the site in the address bar IS `https://localhost:8443`!
3. React wakes up, sees it has no Access JWT in RAM yet, and fires `POST https://localhost:8443/api/auth/refresh` — a **100% same-site request**!
4. Chrome attaches Alice's `SameSite=Strict` cookie, my `/auth/refresh` route atomically rotates it, and hands Alice a fresh **15-minute SyncSpace Access JWT** right into React RAM!

---

## Story 7: Live Hacks, Disasters, and the Fortress Around My Services

Let's walk through what happens when things go wrong — or when an evaluator tries to break my system live tomorrow!

### 7.1 Disaster #1: A Hacker Breaks Into `syncspace-backend` and Tries to Steal `JWT_SECRET` From Vault!

Suppose an attacker gets a shell inside `syncspace-backend`, reads `/run/vault/token`, and tries `GET http://vault:8200/v1/secret/data/auth`.
- Vault checks the `backend` policy (`path "secret/data/backend" { capabilities = ["read"] }`).
- Vault immediately slaps them down with **`HTTP 403 permission denied`**!
- AND Vault's security camera (`/vault/logs/audit.log`) writes a JSON audit line recording `display_name: "backend"`, `path: "secret/data/auth"`, `error: "permission denied"`, with the token automatically **HMAC-SHA256 hashed** so even the log file leaks zero secrets!

### 7.2 Disaster #2: A Hacker Breaks Into `syncspace-auth` and Tries to Overwrite `JWT_SECRET`!

Even if an attacker got inside `syncspace-auth` itself and sent a `POST` or `DELETE` to `http://vault:8200/v1/secret/data/auth`, Vault blocks it with **`HTTP 403 permission denied`** because the `auth` policy ONLY allows `capabilities = ["read"]`!

### 7.3 Disaster #3: `syncspace-vault` Crashes or Restarts!

Watch what happens when I run `docker compose restart vault`:
1. Vault's RAM clears → the Master Key disappears instantly!
2. Vault boots back up **SEALED** (`vault status` exits with code `2`, every API call returns `503 Vault is sealed`). Nobody can decrypt `/vault/file`!
3. When I run `make up` (or `docker compose up -d vault-init`), my one-shot `vault-init` reads `/vault/init/keys`, unlocks the Master Key back into Vault's RAM, preserves the exact same `JWT_SECRET` and `ORCHESTRATOR_API_TOKEN`, and exits `0` again!

### 7.4 Honest Answers If Someone Pushes Even Deeper on Vault Trade-Offs

If a sharp evaluator asks:
1. ***"Why doesn't Vault auto-unseal itself if I manually run `docker compose restart vault`?"***
   → **Deliberate security choice!** Automatic unsealing without Cloud KMS requires keeping a 24/7 container alive with the `vault_init` volume (Unseal Key + Root Token) mounted forever. I removed `vault-unseal` so **zero running containers** ever hold the Unseal Key or Root Token. In real cloud production, I would pair Vault with **AWS KMS / GCP Cloud KMS Auto-Unseal**.
2. ***"What if `load-secrets.mjs` fails to reach Vault? Why no retry loop inside `load-secrets.mjs`?"***
   → `docker-compose.yml` enforces `depends_on: vault-init: condition: service_completed_successfully`, so Vault is already unsealed before `load-secrets.mjs` runs. If Vault is manually restarted mid-flight, `load-secrets.mjs` fails fast (`exit 1`) and Docker's `restart: unless-stopped` retries cleanly at the supervisor level rather than hiding failures.
3. ***"What if someone hits `Ctrl+C` during the exact 100ms of first-ever `vault operator init > $KEYS_FILE`?"***
   → Locally, `docker compose down -v` resets an interrupted first-boot volume cleanly; in production, I'd write to `"$KEYS_FILE.tmp"` and run an atomic `mv` so a partial file can never exist.

### 7.5 How Nginx, ModSecurity WAF, and Neko Isolation Protect My Back

Finally, look at the fortress wrapping my services in `infra/nginx/conf.d/default.conf.template`:

1. **HTTPS Only (`localhost` is 100% Allowed!)**: Port `8080` redirects permanently (`301`) to `https://localhost:8443` with TLS, and the `ft_transcendence` subject requires HTTPS on external backend connections — it does NOT require buying a public domain name!
2. **Smart Brute-Force Rate Limiting (`20r/m`, `burst=10`, `429`)**: Notice how `map $uri $auth_attempt_key` ONLY rate-limits `/api/auth/login` and `/api/auth/register` — normal `/refresh`, `/logout`, `/me`, and `/google` calls produce an empty key and are NEVER throttled (`infra/nginx/conf.d/default.conf.template`, lines 48–52 & 124–125):
   ```nginx
   map $uri $auth_attempt_key {
       default "";
       "~^/api/auth/(login|register)/?$" $binary_remote_addr;
   }
   limit_req_zone $auth_attempt_key zone=auth_attempts:10m rate=20r/m;
   ```
3. **Route Prefix Wall**: Nginx ONLY exposes `/api/auth/` (`→ auth:4000/auth/`) and `/api/rbac/` (`→ auth:4000/rbac/`). Internal endpoints (`/internal/verify`, `/health`, `/docs`) are completely unreachable from outside (`default.conf.template`, lines 121–152).
4. **Zero Secrets Leaked to Logs or Kibana**:
   - Nginx logs `$uri` (path WITHOUT query string!), so Google OAuth's `?code=...&state=...` NEVER touches access logs or Elasticsearch (`default.conf.template`, line 14)!
   - ModSecurity WAF runs in full blocking mode (`MODSEC_RULE_ENGINE: "On"`) with `MODSEC_AUDIT_LOG_PARTS: AHZ` — skipping headers (`B`) and bodies (`I, J, E`) so passwords, JWTs, and `refresh_token` cookies NEVER touch disk (`docker-compose.yml`, lines 80–90)!
5. **Neko Room Browser Isolation**: Every Firefox room container runs strictly on the `syncspace-neko` Docker network — it has zero network route to `syncspace-auth`, `syncspace-vault`, or `syncspace-postgres`!

---

## Final Memory Anchor: My 60-Second Opening Pitch Tomorrow

> *"In SyncSpace, I built two standalone microservices: **`services/auth`** (Node 22 + Fastify 5) and **`services/vault`** (HashiCorp Vault 1.21 in real Server Mode). Nobody outside Docker can reach Auth, Vault, or Postgres — Nginx enforces HTTPS, ModSecurity WAF, and 20 req/min rate limiting on login/register, and blocks `/internal/verify`. Auth uses Argon2id with a constant-time dummy hash against timing attacks, strict AJV against mass assignment, 15-minute HS256 JWTs stored only in React RAM, 7-day `SameSite=Strict` `HttpOnly` refresh cookies with single-statement atomic rotation, Global RBAC with live DB checks and anti-lockout guards, live DB verification in `/internal/verify` so deleted or demoted users lose access in 0 seconds, and a full 7-hop Google OAuth 2.0 flow with `SameSite=Lax` state cookies, `timingSafeEqual`, `email_verified` enforcement, and 3-branch PostgreSQL linking. Finally, Vault encrypts all secrets at rest with AES-256-GCM, uses a one-shot `vault-init` job that exits `0` so zero live containers hold the unseal key or root token, enforces read-only per-service policies with audit logging, and injects secrets privately into each app's child RAM via `load-secrets.mjs` so `docker inspect` shows zero secrets."*
