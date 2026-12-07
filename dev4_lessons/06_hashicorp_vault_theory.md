# Task 6: HashiCorp Vault — Secrets Management (Theory — Slow-Motion Edition)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> `Task 5: Google OAuth 2.0 (DONE)` -> **`[YOU ARE HERE] Task 6: HashiCorp Vault`** -> `Task 7: HTTPS Nginx & Defense`
>
> **Awesome Surprise Before We Start!**  
> Dev 5 **already built and merged** SyncSpace's real production HashiCorp Vault setup on `origin/develop`:
> - `infra/vault/config.hcl` (Vault server configuration)
> - `infra/vault/init.sh` (auto-init, auto-unseal, secret seeding, per-service policies & tokens)
> - `infra/vault/load-secrets.mjs` (startup secret injector for `auth`, `backend`, `orchestrator`)
> - `docker-compose.yml` (`vault`, `vault-init`, isolated `vault` network & volumes!)
>
> **Why This Lesson Matters So Much for YOU (Dev 4 — Identity, Access & Secrets):**  
> HashiCorp Vault + ModSecurity WAF together earn **2 Bonus Points** (one combined Major module toward our **19/19**!).  
> In the 42 evaluation, evaluators WILL inspect those 3 Vault files and grill **YOU** on how your `syncspace-auth` receives `JWT_SECRET`, `DATABASE_URL`, and `GOOGLE_CLIENT_SECRET` without leaking them!
>
> By the end of this lesson, you will understand **every single gear** of SyncSpace's exact Vault setup like you built it from scratch — using your **42 `minishell` (`fork` + `execve` + `envp`)** brain!

---

## Acronym Pocket Guide (100% Spelled Out)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **Vault** | HashiCorp Vault | An **encrypted digital bank safe** running as an HTTP server on port `8200`. |
| **HCL** | **H**ashiCorp **C**onfiguration **L**anguage | Simple `{ key = value }` text format used for Vault config files (`config.hcl`) and permission policies. |
| **KV v2** | **K**ey-**V**alue Secrets Engine (Version 2) | Vault's "filing cabinet" storing `KEY = VALUE` secrets encrypted with AES-256-GCM (with version history!). |
| **Sealed / Unsealed** | Vault Lock State | **Sealed** = locked safe (encryption key NOT in RAM, refuses ALL reads!). **Unsealed** = unlocked safe (encryption key reconstructed in RAM). |
| **Shamir's Secret Sharing** | Cryptographic Key Splitting | Math that splits 1 master unseal key into *N* pieces where you need *K* pieces to unlock Vault (e.g. 3 of 5 engineers!). |
| **IPC_LOCK** | **I**nter-**P**rocess **C**ommunication Lock (Linux Capability) | Gives Vault permission to call C's `mlock()`, pinning RAM pages so Linux **never** writes RAM secrets to disk swap! |
| **Least Privilege** | Security Principle | Give every container the **minimum** secrets it needs and NOTHING else (`auth` reads ONLY `secret/data/auth`!). |
| **Audit Log** | Security Access Ledger | Append-only log (`/vault/logs/audit.log`) recording **every single secret request** (who asked, which path, when, allowed or denied — with secret values hashed!). |
| **mTLS** | **M**utual **T**ransport **L**ayer **S**ecurity | Two-way HTTPS where BOTH the server and the client prove their identity with certificates. |

---

## Why `.env` Files Are Dangerous (The 3 Real Problems Vault Solves!)

Before Vault (in Tasks 1–5), you put `JWT_SECRET=...` and `GOOGLE_CLIENT_SECRET=...` in `.env` and passed them into `docker-compose.yml`'s `environment:`. Look at the **3 real leaks** that creates:

1. **Leak #1 — `docker inspect` Dumps Every Secret in Plaintext!**
   Anyone (or any monitoring tool) running `docker inspect syncspace-auth` sees `JWT_SECRET=...` and `GOOGLE_CLIENT_SECRET=...` printed right on screen!
2. **Leak #2 — Zero Isolation ("All-You-Can-Eat `.env` Buffet")!**
   Without strict per-service policies, one giant `.env` file has EVERY password in one place. If one container or developer gets compromised, every service falls at once.
3. **Leak #3 — Zero Encryption at Rest & Zero Audit Trail!**
   A `.env` file sits on disk in plaintext (easy to accidentally `git commit` or steal in a backup), and if someone reads `JWT_SECRET`, you have **zero record** of who read it or when!

**How Vault fixes all 3 at once:**
- Secrets live **AES-256-GCM encrypted** inside `vault_data` on disk (useless without the unseal key).
- Each service gets its **own isolated drawer** (`secret/auth`, `secret/backend`, `secret/orchestrator`) and its **own read-only token**.
- Secrets are injected **straight into process RAM** via `load-secrets.mjs` — so **`docker inspect syncspace-auth` shows ZERO secrets!**
- Every read is logged permanently to **`/vault/logs/audit.log`**!

---

## The Big Picture: SyncSpace's Exact Real Vault Architecture

Look at the **exact containers, networks, and volumes** running in SyncSpace (`origin/develop`):

```mermaid
flowchart TB
    subgraph VNET["Private Docker Network: 'vault' (internal: true — NO host port, NO internet!)"]
        V["1. syncspace-vault (hashicorp/vault:1.21)\nReads infra/vault/config.hcl\nPort 8200 (internal ONLY)"]
        VI["2. vault-init (one-shot, exits when done!)\nRuns infra/vault/init.sh\nUnseals Vault + writes secrets + creates 3 tokens"]
        A["3. syncspace-auth\nEntrypoint: load-secrets.mjs\nMounts ONLY vault_token_auth (:ro)"]
        B["4. syncspace-backend\nEntrypoint: load-secrets.mjs\nMounts ONLY vault_token_backend (:ro)"]
        O["5. syncspace-orchestrator\nEntrypoint: load-secrets.mjs\nMounts ONLY vault_token_orchestrator (:ro)"]
    end

    VD[("vault_data volume\nEncrypted AES-256-GCM files")]
    VL[("vault_logs volume\n/vault/logs/audit.log")]
    VINIT[("vault_init volume\nUnseal Key + Root Token\n(Mounted ONLY by vault-init!)")]

    V <--> VD
    V --> VL
    VI <--> VINIT
    VI -- "Init, unseal, write 3 drawers,\nwrite 3 policies & 3 tokens" --> V
    A -- "GET /v1/secret/data/auth\n(X-Vault-Token: auth_token)" --> V
    B -- "GET /v1/secret/data/backend\n(X-Vault-Token: backend_token)" --> V
    O -- "GET /v1/secret/data/orchestrator\n(X-Vault-Token: orch_token)" --> V
```

> **Notice ONE huge security win on that diagram right away:**  
> Look at the **`vault` network**: `internal: true`, and **`syncspace-vault` has NO `ports:` mapping!**  
> That means **NO browser, NO internet hacker, and NOT EVEN `curl http://localhost:8200` on your host laptop** can touch Vault! ONLY `vault-init`, `auth`, `backend`, and `orchestrator` can reach `http://vault:8200`!

---

## PART 1 — Slow-Motion Boot Trace: What Happens Step-by-Step When You Run `make up`!

Let's walk slowly through **every single step** from the millisecond Docker boots `vault` until your `node src/server.js` is running with `JWT_SECRET` inside RAM!

---

### BOOT STEP 1 — `syncspace-vault` Starts LOCKED (Sealed!)

```mermaid
flowchart LR
    DC["Docker Compose starts syncspace-vault\ncommand: ['server']\ncap_add: [IPC_LOCK]"] --> HCL["Reads infra/vault/config.hcl\nstorage 'file' -> /vault/file\nlistener tcp 0.0.0.0:8200"]
    HCL --> SEALED["Vault is now UP on :8200\nSTATE: SEALED (LOCKED!)\nReturns HTTP 503 to any secret read!"]
```

Look at the real **`infra/vault/config.hcl`** (only 12 lines!):
```hcl
storage "file" {
  path = "/vault/file"
}

listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true
}

api_addr = "http://vault:8200"
ui       = false
```

**3 awesome facts you MUST know for 42 defense:**
1. **Why Server Mode (`command: ["server"]`) instead of Dev Mode (`vault server -dev`)?**
   - **Dev mode (`-dev`) is a HUGE 42 defense trap!** In `-dev` mode, Vault stores secrets in plaintext RAM (lost on every restart!), starts auto-unsealed with a hardcoded root token, and prints secrets in logs — evaluators reject `-dev` mode immediately!
   - SyncSpace runs **real Server Mode** with `storage "file"` backed by Docker volume `vault_data` — every secret is **encrypted on disk with AES-256-GCM** and survives container restarts!
2. **Why does Vault ALWAYS start SEALED (Locked) after every restart?**
   - Think of a physical bank safe! On disk (`vault_data`), every secret is locked with a **Master Encryption Key**.
   - Vault **NEVER** writes that Master Encryption Key to disk! It only holds it in **volatile RAM**.
   - So whenever the container stops or restarts, RAM wipes clean → Vault wakes up **SEALED (locked)**! Until someone provides the **Unseal Key**, Vault literally *cannot* decrypt `vault_data` and answers every secret request with **`503 Service Unavailable`**!
3. **What does `cap_add: [IPC_LOCK]` in `docker-compose.yml` do? (C / Linux Gold!)**
   - In Linux, when a machine runs low on RAM, the OS kernel writes inactive RAM pages out to the hard drive (**swap space**).
   - If Linux swapped Vault's RAM to disk, the **unsealed Master Key** would accidentally touch the hard drive in plaintext!
   - Adding **`IPC_LOCK`** lets Vault execute Linux's C syscall **`mlock()`**, telling the kernel: *"Pin Vault's memory in physical RAM forever — NEVER swap it to disk!"*

---

### BOOT STEP 2 — `vault-init` Wakes Up, Initializes (First Run Only), & Unseals Vault!

```mermaid
flowchart LR
    VI["vault-init container starts\n(runs infra/vault/init.sh)"] --> WAIT["Loop: poll 'vault status'\nExit 1 = still booting\nExit 2 = UP & SEALED!\nExit 0 = UP & UNSEALED!"]
    WAIT --> FIRST{"Already initialized?"}
    FIRST -- "NO (1st run ever!)" --> INIT["vault operator init\n-key-shares=1 -key-threshold=1\nSaves Unseal Key + Root Token\nto /vault/init/keys (umask 077)"]
    FIRST -- "YES (later runs)" --> CHECK["Use saved /vault/init/keys"]
    INIT --> UNSEAL
    CHECK --> UNSEAL["If sealed:\nvault operator unseal KEY\n-> Master Key rebuilt in Vault RAM!\n-> Vault is now UNSEALED (Healthy!)"]
```

**Look closely at what happens inside `infra/vault/init.sh`:**
- **First run ever (`make up` on fresh volumes):**
  - `vault operator init -key-shares=1 -key-threshold=1` creates TWO things:
    1. **`Unseal Key 1`**: unlocks the Vault safe.
    2. **`Initial Root Token`**: super-admin token used ONLY by `vault-init` for the next 2 seconds to configure policies & secrets.
  - Saves both into `/vault/init/keys` inside the **`vault_init`** volume with **`umask 077`** (owner read/write only!). **NO other container (`auth`, `backend`, `orchestrator`, `nginx`) mounts `vault_init`!**
- **Every run (`make up` or after a restart):**
  - Vault starts **sealed** → `vault-init` reads `Unseal Key 1` from `/vault/init/keys` and runs `vault operator unseal <KEY>`.
  - Inside Vault's RAM, the Master Key is decrypted → Vault flips to **`sealed: false` (UNSEALED)** → Vault's Docker healthcheck (`vault status`) turns **HEALTHY**!

---

### BOOT STEP 3 — `vault-init` Enables KV v2 + Audit Log & Writes 3 Isolated Secret Drawers!

```mermaid
flowchart TB
    VI["vault-init (authenticated with Root Token)"] --> KV["1. Enable KV v2 at path 'secret/'"]
    VI --> AUD["2. Enable File Audit Log\n-> /vault/logs/audit.log\n(Records EVERY secret read!)"]
    VI --> GEN["3. Generate random 256-bit secrets ONCE:\n- JWT_SECRET (kept across restarts!)\n- ORCHESTRATOR_API_TOKEN (kept across restarts!)"]
    GEN --> D1["Drawer 1: secret/auth\n- JWT_SECRET\n- DATABASE_URL\n- ADMIN_BOOTSTRAP_EMAIL\n(+ soon GOOGLE_CLIENT_ID/SECRET/URI!)"]
    GEN --> D2["Drawer 2: secret/backend\n- DATABASE_URL\n- ORCHESTRATOR_API_TOKEN"]
    GEN --> D3["Drawer 3: secret/orchestrator\n- ORCHESTRATOR_API_TOKEN"]
```

**Look at two SUPER smart details in `infra/vault/init.sh`:**
1. **Why does `init.sh` check `current auth JWT_SECRET` BEFORE generating a new random hex string?**
   - Think! If `init.sh` generated a brand-new `JWT_SECRET` every time you restarted Docker, every currently valid JWT would instantly fail signature verification!
   - By checking `vault kv get -field=JWT_SECRET secret/auth` first, `JWT_SECRET` is generated **cryptographically from `/dev/urandom` ONCE on first boot** (never even written in `.env`!), stored encrypted in `vault_data`, and **preserved across restarts**!
2. **Why does `secret/auth` NOT have `ORCHESTRATOR_API_TOKEN`, and why does `secret/backend` NOT have `JWT_SECRET`?**
   - **Least Privilege!**
     - `auth` signs/verifies JWTs -> needs `JWT_SECRET`. It NEVER talks to Neko orchestrator -> gets **NO** `ORCHESTRATOR_API_TOKEN`!
     - `backend` asks `auth` via `/internal/verify` -> NEVER needs `JWT_SECRET`! It talks to orchestrator -> gets `ORCHESTRATOR_API_TOKEN`!
     - `orchestrator` doesn't even touch PostgreSQL -> gets **ONLY** `ORCHESTRATOR_API_TOKEN` (not even `DATABASE_URL`!)!

---

### BOOT STEP 4 — Least-Privilege Policies & 3 Isolated Token Volumes (Then `vault-init` Dies!)

```mermaid
flowchart LR
    VI["vault-init loops:\nsvc = auth, backend, orchestrator"] --> POL["1. Write 3-line HCL policy:\npath 'secret/data/<svc>' {\n  capabilities = ['read']\n}"]
    POL --> REV["2. Revoke previous run's token\n(old tokens become useless!)"]
    REV --> TOK["3. vault token create\n-policy=<svc> -orphan -period=768h"]
    TOK --> FILE["4. Write token to /vault/tokens/<svc>/token\nchown 1000:1000 (UID of 'node' user!)\nchmod 0400 (read-only for owner!)"]
    FILE --> EXIT["5. vault-init EXITS (restart: 'no')!\nRoot token & Unseal Key are GONE from RAM!"]
```

**STOP AND ADMIRE TWO CRITICAL DETAILS HERE:**

1. **WHY does the HCL policy say `secret/data/auth` (with `/data/` in the middle!), even though `vault kv put` wrote to `secret/auth`?!**
   > **42 EVALUATOR FAVORITE QUESTION!!**
   - In **KV v2** (Version 2), Vault stores **two separate things** for every secret:
     - `secret/data/auth` -> the actual **secret values** (`JWT_SECRET`, `DATABASE_URL`, ...)
     - `secret/metadata/auth` -> version history & delete controls!
   - The `vault kv put secret/auth` CLI automatically inserts `/data/` for you — **but HCL policies AND raw HTTP API calls (`GET /v1/secret/data/auth`) MUST include `/data/` explicitly!**
   - And because `capabilities = ["read"]` ONLY grants **`read`** (NOT `create`, `update`, `delete`, or `list`), even a hacked `syncspace-auth` container can **NEVER** overwrite, delete, or list other services' secrets!

2. **Why `chown 1000:1000` + `chmod 0400` + `restart: "no"`?**
   - Remember your `services/auth/Dockerfile` runs as non-root **`USER node`** (whose Linux UID is `1000`)!
   - `chown 1000:1000` + `chmod 0400` means ONLY UID `1000` can read `/run/vault/token`, and **nobody** can write to it (plus Docker mounts it `:ro` = read-only!).
   - And because `vault-init` exits right after finishing (`restart: "no"`), **zero running containers** ever hold the Root Token or Unseal Key!

---

### BOOT STEP 5 — THE `minishell` MAGIC TRICK: `infra/vault/load-secrets.mjs`!

**THIS IS THE COOLEST PART OF THE ENTIRE MODULE — AND YOU ALREADY KNOW IT FROM 42 `minishell`!!**

Look at `docker-compose.yml` for `syncspace-auth`:
```yaml
  auth:
    entrypoint: ["node", "/vault/load-secrets.mjs"]
    command: ["node", "src/server.js"]
    volumes:
      - ./infra/vault/load-secrets.mjs:/vault/load-secrets.mjs:ro
      - vault_token_auth:/run/vault:ro
    environment:
      NODE_ENV: production
      PORT: 4000
      VAULT_SECRET_PATH: secret/data/auth
      VAULT_TOKEN_FILE: /run/vault/token
      CORS_ORIGIN: https://localhost:8443
      COOKIE_PATH: /api/auth
```

**LOOK AT `environment:` ABOVE!!**
Where is `JWT_SECRET`?! **NOT THERE!**
Where is `DATABASE_URL`?! **NOT THERE!**
Where is `ADMIN_BOOTSTRAP_EMAIL`?! **NOT THERE!**

Now trace what happens when Docker boots `syncspace-auth`:

```mermaid
flowchart LR
    D["Docker starts container PID 1:\nnode /vault/load-secrets.mjs node src/server.js\n(Docker env has ZERO secrets!)"] --> READ["1. load-secrets.mjs reads\n/run/vault/token (mounted :ro)"]
    READ --> FETCH["2. HTTP GET http://vault:8200/v1/secret/data/auth\nHeader: X-Vault-Token: <auth_token>\n(Retries up to 30x if Vault still unsealing;\nfails fast immediately on 403!)"]
    FETCH --> RAM["3. Receives JSON into RAM ONLY:\nresponse.json().data.data\n= { JWT_SECRET, DATABASE_URL, ... }\n(Logs ONLY count: 'loaded 3 secrets' — NEVER values!)"]
    RAM --> SPAWN["4. spawn('node', ['src/server.js'], {\n     env: { ...process.env, ...secrets }\n   })\n(Literally C fork() + execve() with private envp!)"]
    SPAWN --> APP["5. YOUR services/auth/src/server.js boots!\nconfig.js reads process.env.JWT_SECRET\n100% unchanged!"]
```

**Look at why this `fork` + `execve` wrapper pattern is GENIUS:**
1. **`docker inspect syncspace-auth` shows ZERO secrets!** Because Docker only remembers the container's initial `environment:` (before `load-secrets.mjs` fetched anything from Vault!).
2. **Your `services/auth/` code stays 100% clean & decoupled!** Your `src/config.js` just reads `process.env.JWT_SECRET` as usual — it works identically both locally with `.env` AND in production with HashiCorp Vault, with ZERO Vault SDK bloat!
3. **Graceful shutdown still works!** Look at lines 51–53 of `load-secrets.mjs`:
   ```js
   for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
     process.on(signal, () => child.kill(signal));
   }
   ```
   When you run `docker compose down`, Docker sends `SIGTERM` to PID 1 (`load-secrets.mjs`), which forwards `SIGTERM` straight to your child `node src/server.js`, triggering your clean `fastify.close()` + `db.close()` handler from Task 1!
4. **Why `response.json().data.data` (`.data` TWICE!)?**
   Because KV v2 wraps your secrets in a metadata envelope:
   ```json
   {
     "data": {
       "data": {
         "JWT_SECRET": "a8f3...",
         "DATABASE_URL": "postgresql://..."
       },
       "metadata": { "version": 1, "created_time": "..." }
     }
   }
   ```
   Outer `.data` = Vault HTTP response wrapper; inner `.data` = your actual KV v2 secret key-value map!

---

## PART 2 — Watch 2 Real Hackers Attack SyncSpace's Vault!

### Hacker Story #1 — Compromised `backend` Tries to Forge Global `ADMIN` JWTs!
Suppose a hacker finds a bug in `services/backend` and gets a shell inside `syncspace-backend`.
- The hacker wants to forge a fake `ADMIN` JWT for your Auth service — to do that, they need **`JWT_SECRET`**!
- They check `env` inside `syncspace-backend`: NO `JWT_SECRET` (only `DATABASE_URL` and `ORCHESTRATOR_API_TOKEN`).
- They read `syncspace-backend`'s Vault token from `/run/vault/token` and fire:
  ```http
  GET http://vault:8200/v1/secret/data/auth
  X-Vault-Token: <backend_token>
  ```
- **What Vault does:**
  1. Looks up `<backend_token>` -> sees policy **`backend`** (`path "secret/data/backend" { capabilities = ["read"] }`).
  2. Compares `secret/data/auth` against policy `backend` -> **DENIED!**
  3. Immediately returns **`HTTP 403 Forbidden — permission denied`**!
  4. Writes a permanent security alert into **`/vault/logs/audit.log`** recording the unauthorized attempt!
- **Result:** The blast radius is contained — `backend` CANNOT touch `auth`'s `JWT_SECRET` or `GOOGLE_CLIENT_SECRET`, and `orchestrator` CANNOT touch `DATABASE_URL`!

### Hacker Story #2 — Stolen Disk Volume or Swap File Dump!
Suppose an attacker copies Docker's `vault_data` folder off the host's hard disk (or reads the server's Linux swap partition).
- **On disk (`vault_data`):** Every single file inside `/vault/file` is **AES-256-GCM encrypted ciphertext** — completely unreadable gibberish without the unseal key!
- **In swap space:** Because `syncspace-vault` runs with **`cap_add: [IPC_LOCK]`** (`mlock()`), Linux was forbidden from ever swapping Vault's unsealed Master Key out of RAM onto the hard disk!

---

## PART 3 — Honest Senior-Architect Trade-Offs (Impress Your 42 Evaluator!)

> **Remember our secret defense weapon:** Always know what trade-offs exist in a 42 local Docker Compose project vs a Fortune-500 bank deployment, and know the exact production upgrade!

| # | Current SyncSpace Trade-Off | Why We Chose It for 42 (`make up`) | Exact Enterprise Production Upgrade |
| :-: | :--- | :--- | :--- |
| **1** | **Auto-unseal (`-key-shares=1 -key-threshold=1`) saved in isolated `vault_init` volume** | 42 evaluators test with a single `make up` command — requiring 3 humans to type 3 unseal keys after every restart would fail automated setup! `vault_init` is mounted *only* by short-lived `vault-init`, never by app containers. | Use **5 Shamir key shares (threshold 3)** held by 3 separate engineers (or **AWS/GCP Cloud KMS Auto-Unseal**), and **revoke the Root Token** immediately after provisioning! |
| **2** | **`tls_disable = true` on `vault:8200`** | Vault sits on a single-host `internal: true` Docker bridge (`vault`) with **zero host ports** and **zero external routes** — no browser or LAN host can reach it. | In multi-host Kubernetes/cloud networks, set **`tls_disable = false`** and enable **mTLS** with short-lived internal certificates between every service and Vault. |
| **3** | **Per-service Vault tokens (revoked & replaced on every `make up`)** | Simple, zero extra auth round-trip, each token isolated in its own `chmod 0400` read-only volume (`vault_token_<svc>`). | Use **Vault AppRole** (`role_id` + single-use wrapped `secret_id`) AND Vault's **Dynamic Database Secrets Engine** (auto-rotating 1-hour PostgreSQL credentials)! |
| **4** | **`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` not yet inside `secret/auth`** | Dev 5 built `infra/vault/init.sh` right before you finished Task 5 (`oauth.js`)! | **Task 6 Practice (Next!):** Ask Dev 5 for a 4-line update to `init.sh` + `docker-compose.yml` (`vault-init`) so `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` live encrypted in `secret/auth` too! |

---

## Task 6 Validation Quiz (5 Short Questions — Answer Right Below Each!)

*(Answer in your own simple words right below each question — no need to memorize exact CLI flags! Once you nail these 5, we'll run **Task 6 Practice** live against the real Vault container and verify everything!)*

1. **Server Mode vs Dev Mode & Sealed vs Unsealed:** Why does SyncSpace run Vault in **Server Mode** (`config.hcl`) instead of `vault server -dev`, and why does Vault ALWAYS wake up **SEALED** after a container restart?

answer:
-dev is made for testing, it puts the secrets in plain text (no encryption) and deletes them everytime (no persistence).
fog in the eyes

2. **The `IPC_LOCK` Linux Trick:** Why does `docker-compose.yml` give `syncspace-vault` the **`IPC_LOCK`** capability (think C's `mlock()` + Linux swap space!)?

answer:
to call mlock() and tell the kernel to pin our vault data in RAM forever, and never take it to the swap in case of low memory or in any case!

3. **The `minishell` Entrypoint Trick (`load-secrets.mjs`):** When you run `docker inspect syncspace-auth`, why are `JWT_SECRET` and `DATABASE_URL` **completely invisible** — yet your `services/auth/src/config.js` can STILL read `process.env.JWT_SECRET` without importing any Vault library?

answer:
`load-secrets.mjs` spawn my server.js and gives it all the env variables it needs.
`docker inspect syncspace-auth` cannot see them because we literally injected the env vars in the run time not the build time!
`docker exec syncspace-auth env` mayhap could see them? (fog in the eyes)

4. **Least Privilege & KV v2 Path:** Suppose a hacker breaks into `syncspace-backend`, steals `/run/vault/token`, and tries `GET http://vault:8200/v1/secret/data/auth` to steal `JWT_SECRET`. What **2 things** does Vault do in response — and why does the URL have **`/data/`** in the middle?

answer:
fog in the eyes

5. **Honest Defense Trade-Off (Part 3):** Name **TWO** trade-offs we intentionally made in SyncSpace's Vault setup so `make up` works smoothly for 42 evaluation, and tell me how a real big-company production deployment upgrades each one!

answer:
fog in the eyes
