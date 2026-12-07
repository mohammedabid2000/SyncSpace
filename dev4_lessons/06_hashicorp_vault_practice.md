# Task 6: HashiCorp Vault — All-in-One Master Guide (Zero-Fog Theory + Build `services/vault/` + Live Labs)

> **STOP! THIS IS THE ONLY FILE YOU NEED FOR TASK 6!**  
> Ignore `06_hashicorp_vault_theory.md` — **100% of Task 6 lives right here in one place**, from the simplest bank-safe story all the way to building your own standalone **`services/vault/`** microservice (~100 lines total!) and hacking it live in your terminal!
>
> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> `Task 5: Google OAuth 2.0 (DONE)` -> **`[YOU ARE HERE] Task 6: HashiCorp Vault (2 Bonus Pts with WAF!)`** -> `Task 7: HTTPS Nginx & Defense`

---

## ACT 0 — The 60-Second Swiss Bank Story (Kill 100% of the Fog First!)

Forget every scary DevOps buzzword! Picture a **real Swiss Bank Vault** — every single HashiCorp Vault term is just ONE real object in that bank:

| Real Swiss Bank Object | SyncSpace HashiCorp Vault Equivalent | Plain-English Role |
| :--- | :--- | :--- |
| **The Armored Bank Building** | **`syncspace-vault`** container (`hashicorp/vault:1.21`) | Encrypted HTTP server on port `8200` (inside a private `vault` Docker network — **ZERO host ports**, NO browser can touch it!). |
| **The Locked Steel Vault Room** | **`/vault/file`** (`vault_data` volume) | Stores every secret **encrypted with AES-256-GCM** on disk. Stealing the hard drive gives hackers unreadable garbage! |
| **The Bank Manager's Memory** | **RAM** (pinned by Linux **`IPC_LOCK`** / `mlock()`) | The **Master Encryption Key** lives **ONLY in RAM**, NEVER on disk! If power goes off (container restarts), RAM wipes -> Vault wakes up **SEALED (LOCKED)**! |
| **The Morning Opening Guard** | **`vault-init`** container (`services/vault/init.sh`) | Wakes up once per `make up`, unlocks the safe (**Unseal**), puts each service's secrets into separate drawers, hands out 3 read-only keycards, and **goes home (`Exited 0`)**! |
| **3 Separate Safety Deposit Drawers** | **`secret/auth`**, **`secret/backend`**, **`secret/orchestrator`** | **KV v2** (Key-Value Version 2) drawers. Each service ONLY gets keys to **its own drawer** (**Least Privilege**)! |
| **3 Read-Only Plastic Keycards** | **`/run/vault/token`** (`chmod 0400`, 3 separate volumes!) | `auth`'s keycard opens ONLY `secret/data/auth` (read-only!). `backend`'s keycard opens ONLY `secret/data/backend`! |
| **The Armored Courier** | **`services/vault/load-secrets.mjs`** (35 lines!) | Runs as PID 1 inside `auth`/`backend`/`orchestrator`: flashes the keycard to Vault, receives secrets into **RAM**, and launches your real app via **`fork()` + `execve()`**! |
| **The 24/7 Security Camera** | **`/vault/logs/audit.log`** (`vault_logs` volume) | Permanently logs **every single read or `403` hack attempt** (who, which drawer, when — with secret values HMAC-hashed!). |

### Acronym Pocket Guide (100% Spelled Out)

| Term | Stands For | 1-Line Meaning |
| :--- | :--- | :--- |
| **HCL** | **H**ashiCorp **C**onfiguration **L**anguage | Simple `{ key = value }` format for Vault configs & policies. |
| **KV v2** | **K**ey-**V**alue Secrets Engine (Version 2) | Vault's encrypted `KEY = VALUE` filing cabinet with version history. |
| **IPC_LOCK** | **I**nter-**P**rocess **C**ommunication Lock | Linux capability allowing C's `mlock()` so the kernel **never** swaps Vault's RAM key onto disk swap space! |
| **mTLS** | **M**utual **T**ransport **L**ayer **S**ecurity | Two-way HTTPS where BOTH client and server verify certificates. |

### The Entire Architecture on ONE Clean Diagram (Only 3 Tiny Files = ~100 Lines Total!)

```mermaid
flowchart TB
    subgraph FILES["YOUR Standalone Microservice: services/vault/ (~100 lines total!)"]
        F1["1. config.hcl (10 lines)\nTells Vault: encrypted file storage + port 8200"]
        F2["2. init.sh (~55 lines)\nUnseals Vault + fills 3 drawers + creates 3 tokens"]
        F3["3. load-secrets.mjs (35 lines)\nReads token -> fetch() -> spawn(app, secrets)"]
    end

    subgraph VNET["Private Docker Network: 'vault' (internal: true — NO host port, NO internet!)"]
        V["syncspace-vault (:8200)\nAES-256-GCM Encrypted Safe"]
        VI["vault-init (runs once, then EXITS!)"]
        A["syncspace-auth\nMounts ONLY vault_token_auth (:ro)"]
        B["syncspace-backend\nMounts ONLY vault_token_backend (:ro)"]
        O["syncspace-orchestrator\nMounts ONLY vault_token_orchestrator (:ro)"]
    end

    F1 -->|"configures"| V
    F2 -->|"runs inside"| VI
    F3 -->|"entrypoint of"| A
    VI -- "Init, unseal, write 3 drawers,\nwrite 3 policies & 3 tokens" --> V
    A -- "GET /v1/secret/data/auth" --> V
    B -- "GET /v1/secret/data/backend" --> V
    O -- "GET /v1/secret/data/orchestrator" --> V
```

---

## ACT 1 — Wipe the Old `infra/vault/` & Create Your Own `services/vault/`

Start 100% fresh so **every single line of Vault code in SyncSpace is written by YOUR hands**:

```bash
rm -rf infra/vault
mkdir -p services/vault
```

---

## ACT 2 — Build File #1: `services/vault/config.hcl` (ONLY 10 Lines!)

```mermaid
flowchart LR
    START["Docker starts syncspace-vault\ncommand: ['server']\ncap_add: [IPC_LOCK]"] --> HCL["Reads /vault/config/config.hcl"]
    HCL --> FILE["storage 'file' -> /vault/file\n(Encrypted AES-256-GCM on disk!)"]
    HCL --> TCP["listener 'tcp' -> 0.0.0.0:8200\n(Private vault network ONLY!)"]
    FILE --> LOCKED["Vault wakes up SEALED (LOCKED)\nReturns HTTP 503 until unsealed!"]
```

Create **`services/vault/config.hcl`** and type these **10 lines**:

```hcl
storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

ui = false
```

### Line-by-Line Explanation:
- **`storage "file" { path = "/vault/file" }`**: Runs Vault in **Server Mode** (NEVER `-dev` mode!). Every secret is encrypted with AES-256-GCM inside `/vault/file` (persisted in Docker volume `vault_data`).
- **`listener "tcp" { address = "0.0.0.0:8200" }`**: Opens Vault's HTTP API on port `8200` inside the container (safe because Docker puts it ONLY on the `internal: true` `vault` network with ZERO host port!).
- **`tls_disable = true`**: Plain HTTP inside our single-host isolated Docker bridge. *(In multi-host cloud production, you flip this to `false` + mTLS.)*
- **`ui = false`**: Turns off the web dashboard to minimize attack surface.

> ### FOG-BUSTER #1 — Why Does Vault ALWAYS Wake Up SEALED (Locked) After a Restart?
> Think of the **Bank Manager's Memory**:
> 1. All secrets in `/vault/file` are locked with a **Master Encryption Key**.
> 2. Vault **NEVER** writes that Master Encryption Key onto the hard drive — it keeps it **ONLY in RAM** (pinned with `IPC_LOCK` / `mlock()` so Linux never swaps it to disk!).
> 3. Whenever the container stops or restarts, **RAM wipes to zero**!
> 4. When Vault wakes back up, it sees encrypted gibberish in `/vault/file` and has **no Master Key in RAM** → so it starts **SEALED (LOCKED)** and refuses all requests with `HTTP 503` until `vault operator unseal <UNSEAL_KEY>` rebuilds the Master Key in RAM!

---

## ACT 3 — Build File #2: `services/vault/init.sh` (~55 Lines — 7 Simple Steps!)

> **How to read `init.sh`:** No clever bash tricks, no nested functions — just **7 straight numbered steps** from top to bottom inside the one-shot `vault-init` container!

Create **`services/vault/init.sh`** and build it step by step:

### Steps 0 & 1 — Strict Mode + Wait Until Vault Wakes Up

```mermaid
flowchart LR
    LOOP["Run: vault status"] --> RC{"Exit Code?"}
    RC -- "1 (Still booting)" --> SLEEP["sleep 1 & retry"]
    SLEEP --> LOOP
    RC -- "0 (Unsealed) or 2 (Sealed)" --> NEXT["Vault is awake! Go to Step 2!"]
```

```sh
#!/bin/sh
set -eu

export VAULT_ADDR="http://vault:8200"
KEYS_FILE="/vault/init/keys"

# 1. Wait until Vault starts answering (exit 0 = unsealed, exit 2 = sealed, exit 1 = not ready)
until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
    sleep 1
done
```
- `set -eu`: Crash immediately on any failed command (`-e`) or undefined variable (`-u`) — never silently store empty passwords!
- `until vault status ... || [ $? -eq 2 ]`: Exit `0` = awake & unsealed; exit `2` = awake & sealed (normal after boot!); exit `1` = still starting up → sleep 1s and retry.

---

### Steps 2 & 3 — Initialize (1st Run Only) & Unseal (Every Run!)

```mermaid
flowchart LR
    Q1{"Initialized yet?"} -- "NO (1st run ever!)" --> INIT["vault operator init\n-key-shares=1 -key-threshold=1\nSave to /vault/init/keys (umask 077)"]
    Q1 -- "YES" --> READ["grep + awk word $4\n-> UNSEAL_KEY & ROOT_TOKEN"]
    INIT --> READ
    READ --> Q2{"Sealed == true?"}
    Q2 -- "YES" --> UNSEAL["vault operator unseal UNSEAL_KEY\n(Rebuilds Master Key in RAM!)"]
    Q2 -- "NO" --> EXP
    UNSEAL --> EXP["export VAULT_TOKEN=ROOT_TOKEN"]
```

```sh
# 2. First run ever: initialize Vault and save Unseal Key + Root Token
if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
    umask 077
    vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"
    echo "vault-init: initialized Vault"
fi

UNSEAL_KEY=$(grep '^Unseal Key 1:' "$KEYS_FILE" | awk '{print $4}')
ROOT_TOKEN=$(grep '^Initial Root Token:' "$KEYS_FILE" | awk '{print $4}')

# 3. Every run: unseal Vault (it always locks itself after every restart!)
if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
    vault operator unseal "$UNSEAL_KEY" >/dev/null
    echo "vault-init: unsealed Vault"
fi

export VAULT_TOKEN="$ROOT_TOKEN"
```
- `umask 077`: Forces `/vault/init/keys` to permissions `0600` (owner-only). And volume `vault_init` is mounted **ONLY** by `vault-init`, NEVER by `auth`, `backend`, or `orchestrator`!
- `awk '{print $4}'`: `Unseal Key 1: ABC...` has 4 words — word `$4` is the key! Same for `Initial Root Token: hvs...`!

---

### Steps 4, 5 & 6 — Enable KV v2 + Audit Camera + Fill the 3 Safety Deposit Drawers!

```mermaid
flowchart TB
    ON["Step 4: Enable KV v2 at 'secret/'\n+ Enable Audit Camera at /vault/logs/audit.log"] --> GEN["Step 5: Generate JWT_SECRET & ORCH_TOKEN ONCE\nusing /dev/urandom (keep them on restarts!)"]
    GEN --> D1["Drawer 1: secret/auth\nJWT_SECRET + DATABASE_URL\n+ ADMIN_BOOTSTRAP_EMAIL\n+ GOOGLE_CLIENT_ID / SECRET / REDIRECT_URI"]
    GEN --> D2["Drawer 2: secret/backend\nDATABASE_URL + ORCHESTRATOR_API_TOKEN\n(NO JWT_SECRET!)"]
    GEN --> D3["Drawer 3: secret/orchestrator\nORCHESTRATOR_API_TOKEN ONLY!\n(NO DATABASE_URL, NO JWT_SECRET!)"]
```

```sh
# 4. Turn on KV v2 secret storage and file audit log (ignore error if already enabled)
vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true

# 5. Keep existing random secrets across restarts, or generate once on first run
JWT_SECRET=$(vault kv get -field=JWT_SECRET secret/auth 2>/dev/null || true)
if [ -z "$JWT_SECRET" ]; then
    JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

ORCH_TOKEN=$(vault kv get -field=ORCHESTRATOR_API_TOKEN secret/orchestrator 2>/dev/null || true)
if [ -z "$ORCH_TOKEN" ]; then
    ORCH_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

# 6. Write ONLY each service's own secrets (Least Privilege!)
vault kv put secret/auth \
    JWT_SECRET="$JWT_SECRET" \
    DATABASE_URL="$DATABASE_URL" \
    ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}" \
    GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}" \
    GOOGLE_CLIENT_SECRET="${GOOGLE_CLIENT_SECRET:-}" \
    GOOGLE_REDIRECT_URI="${GOOGLE_REDIRECT_URI:-}" >/dev/null

vault kv put secret/backend \
    DATABASE_URL="$DATABASE_URL" \
    ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" >/dev/null

vault kv put secret/orchestrator \
    ORCHESTRATOR_API_TOKEN="$ORCH_TOKEN" >/dev/null
```
- `head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'`: Reads 32 random bytes from Linux kernel, prints them as hex (`-An` = no byte offsets, `-tx1` = hex bytes), removes spaces/newlines → **64-char random hex secret (256 bits)**!
- Checking `vault kv get` BEFORE generating means `JWT_SECRET` stays identical across Docker restarts so currently logged-in users don't get kicked out!

---

### Step 7 — Write 3 Read-Only Policies & 3 Private Keycard Files!

```mermaid
flowchart LR
    FOR["Loop: svc = auth, backend, orchestrator"] --> POL["Write 3-line HCL policy:\npath 'secret/data/$svc' {\n  capabilities = ['read']\n}"]
    POL --> REV["Revoke previous run's old token"]
    REV --> NEW["Create fresh read-only orphan token\nWrite to /vault/tokens/$svc/token\nchown 1000:1000 (USER node) + chmod 0400"]
```

```sh
# 7. Give each service a read-only policy and its own private token file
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

> ### FOG-BUSTER #2 — Why Does the Policy & URL Have **`/data/`** in the Middle (`secret/data/auth`)?
> Think of a **KV v2 filing cabinet** where EVERY drawer has **2 separate folders**:
> - **`secret/data/auth`** → holds the **actual secret values** (`JWT_SECRET`, `DATABASE_URL`, `GOOGLE_CLIENT_SECRET`).
> - **`secret/metadata/auth`** → holds **version history & delete controls** (version 1, version 2, permanent destroy!).
>
> The CLI shortcut `vault kv put secret/auth` secretly inserts `/data/` for you — **but HCL policies AND raw HTTP API calls (`GET /v1/secret/data/auth`) MUST write `/data/` explicitly!**
> And because we give ONLY `capabilities = ["read"]` on `secret/data/${svc}`:
> - `auth` CANNOT read `secret/data/backend` (`403`)!
> - `backend` CANNOT read `secret/data/auth` (`403`)!
> - Even a hacked `auth` container CANNOT overwrite or delete its own secrets (`403`)!

Make `init.sh` executable and verify 0 syntax errors:
```bash
chmod +x services/vault/init.sh
sh -n services/vault/init.sh
```

---

## ACT 4 — Build File #3: `services/vault/load-secrets.mjs` (ONLY 35 Lines — Your `minishell` Superpower!)

> ### FOG-BUSTER #3 — Answering Your GENIUS Question About `docker inspect` AND `docker exec env`!
> Earlier you asked: *"Okay `docker inspect` can't see `JWT_SECRET`, but could `docker exec syncspace-auth env` see it?"*
> **NO!! NEITHER ONE CAN SEE IT!!** Look at the exact Linux process tree inside `syncspace-auth`:
>
> ```mermaid
> flowchart TB
>     DOCKER["Docker Container Base Env\n(ONLY PORT, NODE_ENV, VAULT_SECRET_PATH, COOKIE_PATH)\n<- docker inspect reads THIS! (ZERO SECRETS!)"]
>     DOCKER --> PID1["PID 1: node /vault/load-secrets.mjs\nReads /run/vault/token -> GET http://vault:8200/v1/secret/data/auth\nHolds { JWT_SECRET, DATABASE_URL, ... } in a JS object in RAM!"]
>     DOCKER --> EXEC["docker exec syncspace-auth env\nSpawns from Container Base Env — NOT from Child PID!\n-> ALSO PRINTS ZERO SECRETS!!"]
>     PID1 -- "spawn('node', ['src/server.js'],\n{ env: { ...process.env, ...secrets } })\n(Literally 42 minishell fork() + execve()!)" --> CHILD["Child PID: node src/server.js\nONLY THIS PROCESS HAS JWT_SECRET IN RAM!"]
> ```
>
> Because `load-secrets.mjs` injects secrets **at runtime ONLY into the child process's `envp`**, **BOTH** `docker inspect syncspace-auth` **AND** `docker exec syncspace-auth env` show **ZERO secrets** — while your `services/auth/src/config.js` STILL just reads `process.env.JWT_SECRET` without importing ANY Vault SDK!

Create **`services/vault/load-secrets.mjs`** and write these **35 lines**:

```js
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const addr = process.env.VAULT_ADDR ?? 'http://vault:8200';
const secretPath = process.env.VAULT_SECRET_PATH;
const tokenFile = process.env.VAULT_TOKEN_FILE ?? '/run/vault/token';
const [cmd, ...args] = process.argv.slice(2);

// 1. Read this service's private read-only Vault keycard from /run/vault/token
const token = readFileSync(tokenFile, 'utf8').trim();

// 2. Ask Vault's HTTP API for ONLY this service's secrets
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

// 3. Start the real app with secrets ONLY in its RAM env (fork + execve!)
const child = spawn(cmd, args, {
  stdio: 'inherit',
  env: { ...process.env, ...secrets },
});

process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
child.on('exit', (code) => process.exit(code ?? 1));
```

### Line-by-Line Explanation:
- **Lines 4–7:** Reads config from Docker env + splits `process.argv.slice(2)` (Docker runs `node /vault/load-secrets.mjs node src/server.js`, so `cmd = "node"`, `args = ["src/server.js"]`).
- **Line 10:** Reads `/run/vault/token` (`chmod 0400`, mounted `:ro`).
- **Lines 13–23:** Calls `GET http://vault:8200/v1/secret/data/auth` with header `X-Vault-Token`. Why **`body.data.data`** (`.data` twice)? Outer `.data` = Vault HTTP response wrapper; inner `.data` = KV v2's actual key-value object!
- **Line 25:** Prints **ONLY the count** (`loaded 6 secrets`), NEVER any secret value!
- **Lines 28–35:** Spawns `node src/server.js` sharing stdout/stderr (`stdio: 'inherit'`), passing `{ ...process.env, ...secrets }` in RAM ONLY, forwarding `SIGTERM`/`SIGINT` so Fastify's graceful shutdown (`fastify.close()` + `db.close()`) still works!

Verify JS syntax:
```bash
node --check services/vault/load-secrets.mjs
```

---

## ACT 5 — Every Vault Line in `docker-compose.yml` Explained (+ Local Test Wiring)

Here is every single Vault piece in **`docker-compose.yml`** so you can explain it line-by-line too:

| Section in `docker-compose.yml` | What It Does |
| :--- | :--- |
| **`networks.vault: { internal: true }`** | Private Docker network with **NO host port** and **NO internet** — browsers and your laptop CANNOT reach Vault! |
| **`volumes: vault_data, vault_init, vault_logs, vault_token_*`** | Encrypted safe files, init keys (ONLY `vault-init`), audit log, and **3 separate token volumes** so `backend` cannot even see `auth`'s token file! |
| **`vault`: `cap_add: [IPC_LOCK]`** | Lets Vault call Linux `mlock()` to pin RAM pages so the OS kernel **NEVER** swaps Vault's unsealed Master Key to disk! |
| **`vault`: `healthcheck: ["CMD", "vault", "status"]`** | Turns **HEALTHY** (`exit 0`) ONLY after Vault is unsealed! |
| **`vault-init`: `restart: "no"`** | Runs ONCE on `make up`, unlocks Vault, writes secrets/tokens, then **exits** so zero running containers hold the Root Token! |
| **`auth`: `depends_on: vault-init: service_completed_successfully`** | Docker waits until `vault-init` finishes before booting `syncspace-auth`! |
| **`auth`: `entrypoint: ["node", "/vault/load-secrets.mjs"]` + `command: ["node", "src/server.js"]`** | Runs your 35-line courier as PID 1, which pulls `secret/data/auth` and spawns `node src/server.js`! |

### Update Local `docker-compose.yml` to Test Your New `services/vault/` Right Now:
1. Swap **`./infra/vault/`** → **`./services/vault/`** on the 6 volume mount lines (`vault`, `vault-init`, `backend-migrate`, `backend`, `auth`, `orchestrator`).
2. Add your 3 Google OAuth lines under **`vault-init.environment:`** (right under `ADMIN_BOOTSTRAP_EMAIL`):
   ```yaml
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
      GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET:-}
      GOOGLE_REDIRECT_URI: ${GOOGLE_REDIRECT_URI:-https://localhost:${HTTPS_PORT:-8443}/api/auth/google/callback}
   ```
   *(Remember: before merging to `develop`, ask Dev 5 whether he wants those `.yml` swaps inside your PR or if he prefers applying them himself right after you merge `services/vault/`!)*

---

## ACT 6 — 7 Slow Live Labs (Watch EVERY Concept Happen With Your Own Eyes!)

### Lab 1 — Boot ONLY Vault + Postgres + Auth + Backend & Read the Story in Logs!
```bash
docker compose up -d --build --force-recreate vault vault-init postgres auth backend
docker compose logs vault-init
docker compose logs auth
```
**What you will see:**
- `vault-init`: `initialized Vault` (1st run) → `unsealed Vault` → `vault-init: done!`
- `auth`: **`[vault] loaded 6 secrets from secret/data/auth`** → **`Server listening at http://0.0.0.0:4000`**!

---

### Lab 2 — Peek Inside the Encrypted Safe & Prove Your Laptop Is Blocked!
```bash
# 2a. Check Vault live status (Storage Type: file, Initialized: true, Sealed: false)
docker compose exec vault vault status

# 2b. Peek at raw encrypted bytes on disk (unreadable AES-256-GCM ciphertext!)
docker compose exec vault sh -c 'ls -la /vault/file && head -c 160 /vault/file/core/master; echo'

# 2c. Prove your host laptop CANNOT reach Vault directly -> Connection refused!
curl -v http://localhost:8200/v1/sys/health
```

---

### Lab 3 — THE `minishell` DOUBLE PROOF (`docker inspect` AND `docker exec env` BOTH Show ZERO Secrets!)
```bash
# 3a. Check Docker's container metadata -> ZERO JWT_SECRET, ZERO DATABASE_URL, ZERO GOOGLE_CLIENT_SECRET!
docker inspect syncspace-auth --format '{{json .Config.Env}}' | tr ',' '\n'

# 3b. YOUR GENIUS QUESTION TESTED LIVE: docker exec env -> ALSO ZERO SECRETS!
docker compose exec auth env

# 3c. See BOTH processes (PID 1 load-secrets.mjs -> Child node src/server.js) + 0400 keycard!
docker compose exec auth ps -o pid,ppid,user,args
docker compose exec auth ls -la /run/vault/token
```
**Look at what you just proved:** ONLY the child process `node src/server.js` holds `JWT_SECRET` in its private RAM!

---

### Lab 4 — Flash `auth`'s Keycard Manually & See Your 6 Secret Key Names (`HTTP 200`)!
```bash
docker compose exec auth node -e '
  import("node:fs").then(async ({ readFileSync }) => {
    const token = readFileSync("/run/vault/token", "utf8").trim();
    const res = await fetch("http://vault:8200/v1/secret/data/auth", {
      headers: { "X-Vault-Token": token },
    });
    console.log("HTTP STATUS:", res.status);
    const body = await res.json();
    console.log("SECRET KEYS:", Object.keys(body.data.data));
  });
'
```
**Expected:** `HTTP STATUS: 200` and `SECRET KEYS: [ 'ADMIN_BOOTSTRAP_EMAIL', 'DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'JWT_SECRET' ]`!

---

### Lab 5 — HACK LAB! Watch Vault Crush a Compromised `backend` (`403 Permission Denied`!)
```bash
# 5a. Pretend hacked backend tries to steal auth's JWT_SECRET -> MUST print 403!
docker compose exec backend node -e '
  import("node:fs").then(async ({ readFileSync }) => {
    const token = readFileSync("/run/vault/token", "utf8").trim();
    const res = await fetch("http://vault:8200/v1/secret/data/auth", {
      headers: { "X-Vault-Token": token },
    });
    console.log("BACKEND STEALING AUTH -> HTTP:", res.status);
    console.log(await res.json());
  });
'

# 5b. Pretend hacked auth tries to OVERWRITE its own JWT_SECRET -> MUST ALSO print 403 (read-only policy!)
docker compose exec auth node -e '
  import("node:fs").then(async ({ readFileSync }) => {
    const token = readFileSync("/run/vault/token", "utf8").trim();
    const res = await fetch("http://vault:8200/v1/secret/data/auth", {
      method: "POST",
      headers: { "X-Vault-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ data: { JWT_SECRET: "hacked_by_eve" } }),
    });
    console.log("AUTH TRYING TO WRITE -> HTTP:", res.status);
    console.log(await res.json());
  });
'
```
**Expected for BOTH:** **`HTTP: 403`** → `permission denied`! *(Run Lab 5a live in front of your 42 evaluator — instant jaw-drop!)*

---

### Lab 6 — Open Vault's Security Camera (`/vault/logs/audit.log`) & Catch the Hacker!
```bash
docker compose exec vault sh -c 'tail -n 4 /vault/logs/audit.log'
```
**Look closely at the JSON printed:** You literally see `"display_name":"backend"`, `"path":"secret/data/auth"`, `"permission denied"`, AND every token/secret hashed with `"hmac-sha256:..."` so even the audit log NEVER leaks plaintext secrets!

---

### Lab 7 — Watch Vault Lock Itself (Sealed!) on Restart & Unlock Automatically!
```bash
# Restart ONLY vault -> RAM wipes -> Master Key vanishes -> Sealed: true! (exit code 2 is normal!)
docker compose restart vault
docker compose exec vault vault status

# Run vault-init -> reads Unseal Key -> rebuilds Master Key in RAM -> Sealed: false!
docker compose up -d vault-init
docker compose exec vault vault status
```

---

## ACT 7 — 2 Hacker Stories & 4 Honest Defense Trade-Offs (Sound Like a Senior Architect!)

### Hacker Story #1 — Compromised `backend` Tries to Forge Global `ADMIN` JWTs
A hacker exploits a bug inside `syncspace-backend` and wants `JWT_SECRET` to sign a fake `ADMIN` token. They steal `backend`'s `/run/vault/token` and call `GET http://vault:8200/v1/secret/data/auth`.
- **Vault's 2 Responses:**
  1. Returns **`403 Permission Denied`** (because `backend`'s policy ONLY permits `read` on `secret/data/backend`).
  2. Writes a permanent forensic record in **`/vault/logs/audit.log`** catching `"display_name":"backend"` red-handed!

### Hacker Story #2 — Stolen Hard Drive or Linux Swap Dump
An attacker steals a backup of `vault_data` or dumps the host's Linux swap partition.
- **Disk (`vault_data`):** Pure AES-256-GCM ciphertext — useless without the Unseal Key!
- **Swap space:** Completely empty of Vault keys because **`cap_add: [IPC_LOCK]`** pinned Vault's RAM via Linux **`mlock()`**!

### FOG-BUSTER #4 — The 4 Honest Trade-Offs (Why We Built It This Way for 42 + Enterprise Upgrade!)

| # | Current SyncSpace Trade-Off | Why We Chose It for 42 (`make up`) | Exact Enterprise Production Upgrade |
| :-: | :--- | :--- | :--- |
| **1** | **1 Unseal Key (`-key-shares=1 -key-threshold=1`) saved in `vault_init` volume** | A 42 evaluator tests with one `make up` command (can't make 3 humans type 3 keys after every restart!). `vault_init` is mounted *only* by short-lived `vault-init`. | **Shamir 3-of-5 key shares** held by 3 separate engineers (or **AWS/GCP Cloud KMS Auto-Unseal**) + **revoke the Root Token** right after setup! |
| **2** | **`tls_disable = true` on `vault:8200`** | Safe on a single-host `internal: true` Docker bridge with **zero host ports** and **zero internet routes**. | Enable **`tls_disable = false`** + **mTLS** certificates in multi-host Kubernetes/cloud deployments. |
| **3** | **Boot-rotated static service tokens (`-period=768h`)** | Clean, 100 lines total, zero extra auth round-trip, isolated per-service `chmod 0400` volumes. | Use **Vault AppRole** (`role_id` + single-use `secret_id`) + **Dynamic Database Secrets Engine** (auto-rotating 1-hour PostgreSQL passwords!). |
| **4** | **`DATABASE_URL` & `GOOGLE_CLIENT_SECRET` seeded from `.env` by `vault-init`** | Postgres needs its initial password on first boot, and Google keys come from Google Cloud Console. Once `vault-init` copies them into encrypted Vault, `syncspace-auth` reads them ONLY from Vault into RAM! | Seed secrets directly into Vault via CI/CD or operator CLI without ever touching a `.env` file on the server. |

---

## ACT 8 — Final Task 6 Defense Check (4 Short Questions — Answer Right Below After Labs 1–7!)

*(Answer briefly in your own words right below once you built `services/vault/` and ran Labs 1–7!)*

1. **Sealed vs Unsealed:** In **Lab 7**, right after you ran `docker compose restart vault`, why did `vault status` show `Sealed: true` even though `vault_data` was still on disk?

answer:

2. **Your `minishell` Double Proof:** In **Lab 3**, why did BOTH `docker inspect syncspace-auth` AND `docker compose exec auth env` show **ZERO** `JWT_SECRET`, yet your Auth service still booted and verified JWTs?

answer:

3. **Least Privilege & `/data/`:** In **Lab 5**, what happened when `backend` used its token to call `GET http://vault:8200/v1/secret/data/auth` (2 things Vault did!), and why does the URL have **`/data/`** in the middle?

answer:

4. **Honest Defense Trade-Off:** Pick **TWO** trade-offs from Act 7's table and explain in 1 sentence each why we chose them for 42's `make up` and how a real bank upgrades them!

answer:
