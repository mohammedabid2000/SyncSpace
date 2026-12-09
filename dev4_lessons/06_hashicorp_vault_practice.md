# Task 6: HashiCorp Vault — Complete Word-by-Word, Line-by-Line Master Guide

> **Promise of This File:**  
> **ZERO skipped lines. ZERO unexplained flags. ZERO mystery symbols. ZERO "where did that variable come from?"**  
> Every single line, word, flag, redirect (`2>&1`), parameter expansion (`${VAR:-}`), and JS operator (`??`, `...`) in all 3 files of **`services/vault/`** is broken down so completely that you could delete the files and rewrite them from a blank screen — or modify any part live in front of a 42 evaluator!
>
> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> `Task 5: Google OAuth 2.0 (DONE)` -> **`[YOU ARE HERE] Task 6: HashiCorp Vault (2 Bonus Pts with WAF!)`** -> `Task 7: HTTPS Nginx & Defense`

---

## ACT 0 — The 60-Second Swiss Bank Picture (Know the Players Before Any Code!)

| Real Swiss Bank Object | SyncSpace HashiCorp Vault Equivalent | Plain-English Role |
| :--- | :--- | :--- |
| **Armored Bank Building** | **`syncspace-vault`** container (`hashicorp/vault:1.21`) | Encrypted HTTP server on port `8200` (private `vault` network ONLY — **NO host port**, NO browser access!). |
| **Locked Steel Vault Room** | **`/vault/file`** (`vault_data` volume) | Stores every secret **encrypted with AES-256-GCM** on disk. |
| **Bank Manager's Memory** | **RAM** (pinned by Linux **`IPC_LOCK`** / `mlock()`) | The **Master Encryption Key** lives **ONLY in RAM**, NEVER on disk! Restart = RAM wipes = Vault wakes up **SEALED (LOCKED)**! |
| **Morning Opening Guard** | **`vault-init`** container running **`services/vault/init.sh`** | Wakes up once per `make up`, unlocks Vault (**Unseal**), fills 3 drawers, prints 3 read-only keycards, then **exits (`Exited 0`)**! |
| **3 Safety Deposit Drawers** | **`secret/auth`**, **`secret/backend`**, **`secret/orchestrator`** | **KV v2** (Key-Value Version 2) encrypted drawers — each service ONLY gets keys to its own drawer (**Least Privilege**)! |
| **3 Read-Only Keycards** | **`/run/vault/token`** (`chmod 0400`, 3 separate volumes!) | `auth`'s keycard opens ONLY `secret/data/auth` (read-only). `backend`'s opens ONLY `secret/data/backend`. |
| **Armored Courier** | **`services/vault/load-secrets.mjs`** | Runs as PID 1 inside `auth`/`backend`/`orchestrator`: reads keycard, fetches secrets into RAM, launches real app via `fork()` + `execve()`! |
| **24/7 Security Camera** | **`/vault/logs/audit.log`** (`vault_logs` volume) | Permanently logs every read or `403` hack attempt (with secret values HMAC-SHA256 hashed!). |

---

## ACT 1 — MASTER VARIABLE MAP: Where EVERY Variable Comes From & Where It Goes!

Never wonder *"wait, where did `$DATABASE_URL` come from and where is it going?!"* again. Trace the complete journey first:

```mermaid
flowchart LR
    ENV[".env file on host\n(POSTGRES_USER, POSTGRES_PASSWORD,\nPOSTGRES_DB, ADMIN_BOOTSTRAP_EMAIL,\nGOOGLE_CLIENT_ID/SECRET/REDIRECT_URI)"]
    DC["docker-compose.yml\nPasses them into ONLY\nvault-init's environment:"]
    INIT["services/vault/init.sh\n- Receives env vars from Docker\n- Generates JWT_SECRET & ORCH_TOKEN\n  from /dev/urandom\n- Writes all secrets into Vault drawers"]
    VAULT[("syncspace-vault (:8200)\nAES-256-GCM encrypted\ninside vault_data volume:\n- secret/auth\n- secret/backend\n- secret/orchestrator")]
    LOADER["services/vault/load-secrets.mjs\n(PID 1 inside auth/backend/orchestrator)\nReads VAULT_SECRET_PATH & VAULT_TOKEN_FILE\nfrom docker-compose.yml -> fetches drawer!"]
    APP["services/auth/src/server.js\n(Child process spawned by load-secrets.mjs)\nconfig.js reads process.env.JWT_SECRET,\nDATABASE_URL, GOOGLE_CLIENT_SECRET!"]

    ENV --> DC --> INIT --> VAULT --> LOADER --> APP
```

| Variable Name | Born / Comes From | Mandatory or Optional? | Where It Goes Next |
| :--- | :--- | :--- | :--- |
| **`VAULT_ADDR`** | Created inside `init.sh` (line 4) & defaulted in `load-secrets.mjs` (line 4) | Built-in (`http://vault:8200`) | Used by `vault` CLI and `fetch()` to know which host:port Vault runs on. |
| **`KEYS_FILE`** | Local shell variable in `init.sh` (line 5) = `"/vault/init/keys"` | Internal path | Points to Docker volume **`vault_init`** mounted at `/vault/init` (ONLY `vault-init` mounts it!). |
| **`UNSEAL_KEY`** | Read from line `Unseal Key 1:` inside `$KEYS_FILE` | Created by `vault operator init` on 1st boot | Passed to `vault operator unseal "$UNSEAL_KEY"` to unlock Vault's Master Key in RAM. |
| **`ROOT_TOKEN` → `VAULT_TOKEN`** | Read from line `Initial Root Token:` inside `$KEYS_FILE` | Created by `vault operator init` on 1st boot | Exported as `VAULT_TOKEN` so `vault` CLI commands in `init.sh` have admin permission. Dies when `vault-init` exits! |
| **`DATABASE_URL`** | `.env` → `docker-compose.yml` (`vault-init.environment:`) → `init.sh` | **MANDATORY** (NO `:-`! Must crash if missing!) | Written into `secret/auth` and `secret/backend` → later injected into `auth` & `backend` RAM! |
| **`ADMIN_BOOTSTRAP_EMAIL`** | `.env` → `docker-compose.yml` (`vault-init.environment:`) → `init.sh` | **OPTIONAL** (HAS `:-`! Empty = no auto-admin!) | Written into `secret/auth` → read by `services/auth/src/config.js`! |
| **`GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_REDIRECT_URI`** | `.env` → `docker-compose.yml` (`vault-init.environment:`) → `init.sh` | **OPTIONAL** (HAVE `:-`! Empty = Google OAuth returns `503` without crashing!) | Written into `secret/auth` → read by `services/auth/src/config.js`! |
| **`JWT_SECRET`** | **NEVER in `.env`!** Generated ONCE by `init.sh` via `/dev/urandom` (or read back from `secret/auth` on restarts) | Auto-generated inside Vault | Written ONLY into `secret/auth` → read ONLY by `syncspace-auth`! |
| **`ORCH_TOKEN`** → stored as **`ORCHESTRATOR_API_TOKEN`** | **NEVER in `.env`!** Generated ONCE by `init.sh` via `/dev/urandom` (or read back from `secret/orchestrator` on restarts) | Auto-generated inside Vault | Written into `secret/backend` AND `secret/orchestrator` (so `backend` can authenticate to Hamza's `orchestrator`!). |
| **`VAULT_SECRET_PATH`** | Set in `docker-compose.yml` (`auth.environment:` = `secret/data/auth`) | Mandatory per container | Read by `load-secrets.mjs` to build URL `http://vault:8200/v1/secret/data/auth`. |
| **`VAULT_TOKEN_FILE`** | Set in `docker-compose.yml` (`auth.environment:` = `/run/vault/token`) | Default `/run/vault/token` | Read by `load-secrets.mjs` to load this container's private read-only token file! |

---

## ACT 2 — FILE #1: `services/vault/config.hcl` (Word-by-Word Dissection — ALL 10 Lines!)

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

### Every Single Line & Word Explained:

- **Line 1: `storage "file" {`**
  - `storage` = HCL keyword choosing **where** Vault saves its encrypted database.
  - `"file"` = save encrypted files onto the local filesystem (instead of RAM-only `-dev` mode, which loses everything on restart!).
- **Line 2: `path = "/vault/file"`**
  - The directory **inside the Vault container** where Vault writes its AES-256-GCM encrypted files.
  - Where does `/vault/file` go? Look at `docker-compose.yml`: `- vault_data:/vault/file` — so it persists inside Docker volume `vault_data` across restarts!
- **Line 3: `}`** — Closes the `storage` block.
- **Line 5: `listener "tcp" {`**
  - `listener` = HCL keyword configuring Vault's network socket (just like `socket()` + `bind()` + `listen()` in `webserv`!).
  - `"tcp"` = listen for TCP/HTTP connections.
- **Line 6: `address = "0.0.0.0:8200"`**
  - `0.0.0.0` = bind to all network interfaces **inside the container** so other containers on the `vault` Docker network can reach `http://vault:8200` (if you wrote `127.0.0.1:8200`, only Vault itself could reach it!).
  - `:8200` = Vault's standard HTTP API port.
  - Why is `0.0.0.0` safe here? Because `docker-compose.yml` has **NO `ports:`** on `vault` and puts it on `networks: [vault]` (`internal: true`)!
- **Line 7: `tls_disable = true`**
  - Tells Vault to speak plain HTTP (`http://`) instead of requiring TLS certificates (`https://`) on port `8200`.
  - Safe inside a single-host `internal: true` Docker bridge; in multi-host cloud production you set `tls_disable = false` + TLS cert/key files.
- **Line 8: `}`** — Closes the `listener` block.
- **Line 10: `ui = false`**
  - Disables Vault's built-in web browser admin panel. Less UI = smaller attack surface!

> **Why Vault ALWAYS Starts SEALED (Locked) on Restart:**  
> Vault encrypts `/vault/file` with a **Master Encryption Key** that lives **ONLY in RAM** (pinned via `IPC_LOCK` / `mlock()` so Linux never swaps it to disk). When the container restarts, RAM wipes to zero → Vault wakes up **SEALED** (`HTTP 503` on every request) until `vault operator unseal` rebuilds the Master Key in RAM!

---

## ACT 3 — FILE #2: `services/vault/init.sh` (EVERY SINGLE LINE, FLAG & SYMBOL DISSECTED!)

Here is the **clean, bug-free** `services/vault/init.sh`, followed by a **TRUE line-by-line, word-by-word, symbol-by-symbol breakdown** of EVERY SINGLE LINE from Line 1 to Line 73!

```sh
#!/bin/sh
set -eu

export VAULT_ADDR="http://vault:8200"
KEYS_FILE="/vault/init/keys"

until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
  sleep 1
done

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

export VAULT_TOKEN="$ROOT_TOKEN"

vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true

JWT_SECRET=$(vault kv get -field=JWT_SECRET secret/auth 2>/dev/null || true)
if [ -z "$JWT_SECRET" ]; then
  JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

ORCH_TOKEN=$(vault kv get -field=ORCHESTRATOR_API_TOKEN secret/orchestrator 2>/dev/null || true)
if [ -z "$ORCH_TOKEN" ]; then
  ORCH_TOKEN=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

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

---

### WORD-BY-WORD DISSECTION OF EVERY SINGLE LINE IN `services/vault/init.sh`

#### Lines 1–5: Shell Setup & Constants
- **Line 1: `#!/bin/sh`**
  - `#!` (shebang) tells Linux which interpreter runs this script.
  - **CRITICAL:** Must be `/bin/sh` (NOT `/bin/bash`!), because `hashicorp/vault:1.21` is Alpine Linux and has BusyBox `/bin/sh`, NOT `/bin/bash`!
- **Line 2: `set -eu`**
  - `set` turns on shell safety options:
  - **`-e`** (*exit on error*): If ANY command returns a non-zero exit code (unless inside an `if`, `until`, or followed by `||`), STOP the whole script immediately!
  - **`-u`** (*unset variable = error*): If you reference `$FOO` and `FOO` doesn't exist (e.g. a typo like `$ORCH_TOOKEN` or missing `DATABASE_URL`), CRASH immediately instead of silently using an empty string `""`!
- **Line 4: `export VAULT_ADDR="http://vault:8200"`**
  - `VAULT_ADDR` is an official environment variable that the `vault` CLI automatically reads to know *which server* to talk to.
  - **`export`** makes `VAULT_ADDR` visible to child processes (every `vault ...` command we run below is a child process!). Without `export`, `vault` wouldn't see it!
  - `http://vault:8200` uses Docker's internal DNS (`vault` = service name in `docker-compose.yml`).
- **Line 5: `KEYS_FILE="/vault/init/keys"`**
  - Plain shell variable (no `export` needed — only used inside this script).
  - `/vault/init` is mounted to Docker volume **`vault_init`** in `docker-compose.yml`, which ONLY `vault-init` mounts.

---

#### Lines 7–9: Wait Until Vault Is Awake
```sh
until vault status >/dev/null 2>&1 || [ $? -eq 2 ]; do
  sleep 1
done
```
- **`until <CONDITION>; do ... done`**: Opposite of `while` — keeps looping **as long as `<CONDITION>` is FALSE**, and **stops** the instant `<CONDITION>` becomes TRUE!
- **`vault status`**: Sends `GET http://vault:8200/v1/sys/seal-status` to Vault and returns **3 possible exit codes**:
  - **`0`** = Vault is UP and **UNSEALED**.
  - **`2`** = Vault is UP and **SEALED** (completely normal right after Vault starts!).
  - **`1`** = Vault is NOT answering yet (connection refused while starting up).
- **`>/dev/null`**: Redirects **file descriptor 1 (`stdout`)** into `/dev/null` (the black hole) so we don't spam the terminal every second.
- **`2>&1`**: Redirects **file descriptor 2 (`stderr`, error messages)** to **wherever file descriptor 1 (`stdout`) is currently pointing** (`/dev/null`)! *(Note the `&`! Without `&`, `2>1` would create a literal file named `"1"`, and `2>$1` crashes on unbound variable `$1`!)*
- **`||`** (logical OR): Runs the right side ONLY if the left side returned a non-zero exit code (`1` or `2`).
- **`[ $? -eq 2 ]`**:
  - **`$?`** = exit code of the command that just ran (`vault status`).
  - **`-eq`** = numeric "equals" in POSIX shell (`==` for numbers).
  - So if `vault status` exited `0` → left side is TRUE → loop STOPS!
  - If `vault status` exited `2` (sealed) → right side `[ 2 -eq 2 ]` is TRUE → loop STOPS!
  - If `vault status` exited `1` (not awake yet) → `[ 1 -eq 2 ]` is FALSE → runs **`sleep 1`** (pause 1 second) and tries again!

---

#### Lines 11–15: Initialize Vault (ONLY on the Very First Boot Ever!)
```sh
if ! vault status -format=json 2>/dev/null | grep -q '"initialized": true'; then
  umask 077
  vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"
  echo "vault-init: initialized Vault"
fi
```
- **`if ! ...; then`**: The `!` means **NOT** — run the block ONLY if the pipeline returns FALSE (meaning Vault is NOT initialized yet!).
- **`vault status -format=json`**: Prints Vault's status as JSON (e.g. `{"initialized": false, "sealed": true, ...}`) instead of a pretty ASCII table, making it reliable to search!
- **`2>/dev/null`**: Hides stderr errors while keeping stdout JSON going into the pipe.
- **`|`**: Pipe — feeds stdout of `vault status` straight into stdin of `grep` (just like `pipex`!).
- **`grep -q '"initialized": true'`**:
  - `-q` = **quiet** (don't print matching lines — just return exit code `0` if found, `1` if not found!).
- **`umask 077`**:
  - Sets the shell's permission mask so any file created next strips ALL group & other permissions (`666 - 077 = 600` → `-rw-------`, owner read/write ONLY!).
- **`vault operator init -key-shares=1 -key-threshold=1 > "$KEYS_FILE"`**:
  - **`operator init`**: Initializes a brand-new Vault database once — generates the Master Encryption Key, encrypts it into Unseal Key share(s), and generates the Initial Root Token!
  - **`-key-shares=1`**: Split the Unseal Key into **1** piece (real banks use `5`).
  - **`-key-threshold=1`**: Require **1** piece to unlock Vault (real banks use `3` of `5`).
  - **`> "$KEYS_FILE"`**: Redirects Vault's stdout (which contains the Unseal Key & Root Token) into `/vault/init/keys` so it NEVER prints to Docker logs!
- **`echo "vault-init: initialized Vault"`**: Prints a safe status message (zero secrets!) to Docker logs.

---

#### Lines 17–18: Extract `UNSEAL_KEY` & `ROOT_TOKEN` From `$KEYS_FILE`
```sh
UNSEAL_KEY=$(grep '^Unseal Key 1:' "$KEYS_FILE" | awk '{print $4}')
ROOT_TOKEN=$(grep '^Initial Root Token:' "$KEYS_FILE" | awk '{print $4}')
```
What does `/vault/init/keys` look like inside?
```text
Unseal Key 1: AbCdEf123456...
Initial Root Token: hvs.XyZ987...
```
- **`$( ... )`** (command substitution): Runs the commands inside and captures their stdout text into the variable!
- **`grep '^Unseal Key 1:' "$KEYS_FILE"`**:
  - `^` = regex anchor meaning **"must be at the very start of the line"**. Finds ONLY the line starting with `Unseal Key 1:`.
- **`| awk '{print $4}'`**:
  - `awk` splits a line by spaces into columns:
    - `$1` = `Unseal`
    - `$2` = `Key`
    - `$3` = `1:`
    - **`$4` = `AbCdEf123456...`** (the actual key!)
  - Same on line 18: `$1`=`Initial`, `$2`=`Root`, `$3`=`Token:`, **`$4`=`hvs.XyZ987...`**!

---

#### Lines 20–25: Unseal Vault (Every Restart!) & Authenticate `vault-init`
```sh
if vault status -format=json 2>/dev/null | grep -q '"sealed": true'; then
  vault operator unseal "$UNSEAL_KEY" >/dev/null
  echo "vault-init: unsealed Vault"
fi

export VAULT_TOKEN="$ROOT_TOKEN"
```
- **Line 20:** Checks if Vault is currently sealed (`"sealed": true`). True on every fresh start or `docker compose restart vault`!
- **Line 21: `vault operator unseal "$UNSEAL_KEY" >/dev/null`**:
  - Sends `UNSEAL_KEY` to Vault → Vault decrypts its Master Key into RAM → flips to `sealed: false`!
  - `>/dev/null` suppresses Vault's status table output.
- **Line 25: `export VAULT_TOKEN="$ROOT_TOKEN"`**:
  - `VAULT_TOKEN` is the official env var the `vault` CLI automatically sends as header `X-Vault-Token:` on every subsequent `vault ...` command!
  - Because `vault-init` is a short-lived script (`restart: "no"`), `VAULT_TOKEN` vanishes from memory the second this script finishes!

---

#### Lines 27–28: Enable KV v2 Storage & Audit Camera
```sh
vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true
vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true
```
- **Line 27: `vault secrets enable -path=secret kv-v2 >/dev/null 2>&1 || true`**
  - **`secrets enable`**: Turns on a Vault secrets engine plugin.
  - **`-path=secret`**: Mounts it at prefix `secret/` (so drawers live at `secret/auth`, `secret/backend`, etc.).
  - **`kv-v2`**: Key-Value Version 2 engine (encrypted key-value pairs with version history).
  - **`>/dev/null 2>&1`**: Hides output (on the 2nd boot, Vault says *"path is already in use"* to stderr).
  - **`|| true`**: If it's already enabled (returns exit code `2`), `|| true` turns that into exit code `0` so `set -e` does NOT abort the script!
- **Line 28: `vault audit enable file file_path=/vault/logs/audit.log >/dev/null 2>&1 || true`**
  - **`audit enable file`**: Turns on Vault's file-based audit logger (security camera!).
  - **`file_path=/vault/logs/audit.log`**: Writes JSON audit entries to `/vault/logs/audit.log` (persisted in Docker volume `vault_logs`!).
  - **`|| true`**: Safe to re-run on every boot if already enabled.

---

#### Lines 30–38: Generate Persistent Random Secrets (`JWT_SECRET` & `ORCH_TOKEN`)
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
- **Line 30: `JWT_SECRET=$(vault kv get -field=JWT_SECRET secret/auth 2>/dev/null || true)`**
  - **`vault kv get secret/auth`**: Tries to read drawer `secret/auth`.
  - **`-field=JWT_SECRET`**: Prints ONLY the raw value of key `JWT_SECRET` (no table borders!).
  - **`2>/dev/null || true`**: On the very 1st run, `secret/auth` doesn't exist yet → returns empty string `""` without crashing `set -e`!
  - **Why do we check first?** So on the 2nd, 3rd, 10th restart, we KEEP the exact same `JWT_SECRET` (otherwise every active user's JWT would suddenly fail verification!).
- **Line 31: `if [ -z "$JWT_SECRET" ]; then`**
  - **`-z`** = *"is string length Zero (empty)?"* True ONLY on the very first run!
- **Line 32: `JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')`**
  - **`/dev/urandom`**: Linux kernel's cryptographically secure random byte generator.
  - **`head -c 32`**: Reads exactly **32 random bytes** (256 bits of entropy!).
  - **`| od -An -tx1`**: `od` (*octal/hex dump*) converts raw binary bytes into readable lowercase hex:
    - **`-A n`** (*Address radix = none*): Don't print byte offset numbers (`0000000`) on the left!
    - **`-t x1`** (*type = hexadecimal, 1 byte at a time*): Print every byte as 2 hex chars (`a3 0f 9c ...`).
  - **`| tr -d ' \n'`**: `tr` (*translate*) with **`-d`** (*delete*) removes all spaces and newlines → one clean **64-character hex string**!
- **Lines 35–38:** Exact same logic for `ORCH_TOKEN` (the shared secret between Dev 3's `backend` and Dev 2's `orchestrator`).

---

#### Lines 40–54: Store Secrets in 3 Isolated Drawers (AND Answering Your `$VAR` vs `${VAR:-}` Question!)
```sh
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

> ### EXACT ANSWER TO YOUR QUESTION: Why `DATABASE_URL="$DATABASE_URL"` vs `ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}"`?!
>
> Look back at **Line 2 (`set -eu`)**! Remember **`-u`** crashes the script if ANY variable is unset!
> - **1. `DATABASE_URL="$DATABASE_URL"` (NO `:-`):**
>   - `DATABASE_URL` comes from `docker-compose.yml` (`vault-init.environment:`).
>   - `auth` and `backend` **CANNOT function without a PostgreSQL URL!**
>   - So we write plain `"$DATABASE_URL"` with **NO fallback**: if `DATABASE_URL` is somehow missing, **`set -u` IMMEDIATELY CRASHES `vault-init`** so you catch the broken config right away instead of storing an empty `DATABASE_URL=""` in Vault!
> - **2. `ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}"` (WITH `:-`):**
>   - Syntax **`${VAR:-DEFAULT}`** is POSIX **Parameter Expansion with Default**:
>     - If `VAR` is set and non-empty → use its value (e.g. `"admin@syncspace.local"`).
>     - If `VAR` is unset OR empty → substitute `DEFAULT` (here `""`, empty string!) **WITHOUT triggering a `set -u` crash!**
>   - Why do `ADMIN_BOOTSTRAP_EMAIL` and `GOOGLE_CLIENT_*` use `:-`? Because they are **OPTIONAL**! On GitHub CI or a teammate's laptop without Google Cloud keys, those env vars might be unset — `${VAR:-}` safely writes `""` into Vault instead of crashing `vault-init`!
> - **3. What does `\` at the end of lines 40–45 mean?**
>   - Backslash `\` immediately followed by Enter = **line continuation** (tells `/bin/sh`: *"keep reading the next line as part of this exact same `vault kv put` command!"*).
>   - **WATCH OUT:** NEVER put a trailing `\` on the **LAST** line of a command! Put `>/dev/null` on the last line with NO `\` after it!
> - **4. What does `KEY="VALUE"` do inside `vault kv put`?**
>   - Left of `=` is the **key name stored inside Vault** (e.g. `ORCHESTRATOR_API_TOKEN`).
>   - Right of `=` is the **shell variable's value** (e.g. `"$ORCH_TOKEN"`).
>   - `>/dev/null` hides Vault's confirmation table (version number/timestamp).

---

#### Lines 55–73: Per-Service Read-Only Policy & Private Token Creation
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
- **Line 55: `for svc in auth backend orchestrator; do`**:
  - Runs the loop body **3 times**: first with `svc="auth"`, then `svc="backend"`, then `svc="orchestrator"`.
- **Line 56: `vault policy write "$svc" - >/dev/null <<EOF`**:
  - **`vault policy write "$svc"`**: Saves an access-control policy named `auth` (then `backend`, then `orchestrator`) inside Vault.
  - **`-`** (dash): Means **"read the policy text from stdin"** instead of from a file on disk!
  - **`<<EOF ... EOF`** (*Here-Document / Heredoc*): Feeds every line between `<<EOF` and the closing `EOF` (which MUST start at column 0 with zero leading spaces!) straight into stdin!
- **Lines 57–59: `path "secret/data/${svc}" { capabilities = ["read"] }`**:
  - `${svc}` expands to `auth` / `backend` / `orchestrator` (braces `{}` cleanly separate the variable name from surrounding text).
  - **Why `/data/` in the middle?** KV v2 splits every drawer into 2 subpaths: `secret/data/<svc>` (the actual secret values) and `secret/metadata/<svc>` (version history/deletion). Policies & HTTP requests MUST include `/data/`!
  - **`capabilities = ["read"]`**: Read-ONLY! Cannot `create`, `update`, `delete`, or `list`!
- **Line 62: `token_file="/vault/tokens/${svc}/token"`**:
  - In `docker-compose.yml`, `vault-init` mounts 3 **separate** Docker volumes:
    - `vault_token_auth` → `/vault/tokens/auth`
    - `vault_token_backend` → `/vault/tokens/backend`
    - `vault_token_orchestrator` → `/vault/tokens/orchestrator`
  - Later, `syncspace-auth` mounts ONLY `vault_token_auth` at `/run/vault:ro` — so `syncspace-auth` sees its token at `/run/vault/token` and literally CANNOT see `backend`'s or `orchestrator`'s tokens!
- **Lines 63–65: `if [ -s "$token_file" ]; then vault token revoke "$(cat "$token_file")" >/dev/null 2>&1 || true; fi`**:
  - **`[ -s "$token_file" ]`**: True if the file **exists AND size > 0 bytes** (meaning a previous `make up` already created a token).
  - **`$(cat "$token_file")`**: Reads the old token string out of the file.
  - **`vault token revoke ...`**: Cancels the old token inside Vault so old tokens never pile up or stay valid forever! (`|| true` ignores errors if the old token already expired.)
- **Line 67: `umask 077`**: Ensures the new token file is created private (`0600`) before `chmod` even runs (zero race-condition window where others could read it!).
- **Line 68: `vault token create -policy="$svc" -orphan -period=768h -display-name="$svc" -field=token > "$token_file"`**:
  - **`vault token create`**: Asks Vault to mint a brand-new authentication token (`hvs.CAES...`).
  - **`-policy="$svc"`**: Attaches ONLY policy `auth` (or `backend` or `orchestrator`) — Least Privilege!
  - **`-orphan`**: Makes this token standalone (NOT a child of `ROOT_TOKEN`), so revoking `ROOT_TOKEN` would never kill running services!
  - **`-period=768h`**: Periodic renewable token lasting 768 hours (32 days).
  - **`-display-name="$svc"`**: Labels this token `"auth"` / `"backend"` / `"orchestrator"` inside **`/vault/logs/audit.log`** so the security camera names *which* service made every request!
  - **`-field=token`** *(NO SPACE between `-` and `field`!)*: Outputs ONLY the raw token string (no ASCII table!).
  - **`> "$token_file"`**: Writes that token directly into the service's private volume file.
- **Line 69: `chown 1000:1000 "$token_file"`**:
  - Changes file owner & group to **UID `1000` / GID `1000`** — because your `services/auth/Dockerfile` runs as non-root **`USER node`** (whose UID inside `node:22-alpine` is `1000`!). Without this, `root`-owned `0400` would give `USER node` `EACCES: permission denied`!
- **Line 70: `chmod 0400 "$token_file"`**:
  - **`0400`** (`-r--------`): Owner (`node`, UID 1000) can ONLY **read (`4`)** — nobody can write, execute, or read as another user! (Plus `docker-compose.yml` also mounts the volume `:ro` read-only!)
- **Line 71: `done`** — Ends the `for` loop.
- **Line 73: `echo "vault-init: done!"`** — Logs success, and `vault-init` exits with code `0` (`restart: "no"`), releasing `depends_on: condition: service_completed_successfully` so `auth`, `backend`, and `orchestrator` now start!

---

## ACT 4 — FILE #3: `services/vault/load-secrets.mjs` (EVERY SINGLE LINE & OPERATOR DISSECTED!)

Here is the **complete, bug-free** 32-line `services/vault/load-secrets.mjs`, followed by **every single line and JavaScript token explained**:

```js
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

### WORD-BY-WORD DISSECTION OF EVERY SINGLE LINE IN `services/vault/load-secrets.mjs`

*(Why `.mjs` extension instead of `.js`? Because `services/vault/` has NO `package.json` with `"type": "module"`, and `.mjs` tells Node 22: **"Treat this file as an ES Module (`import` + top-level `await`) automatically!"**)*

- **Line 1: `import { readFileSync } from 'node:fs';`**
  - Imports Node's built-in synchronous file-reading function (`readFileSync`) from the core filesystem module (`node:fs`). Zero npm packages!
- **Line 2: `import { spawn } from 'node:child_process';`**
  - Imports Node's built-in process spawner (`spawn`) — under the hood on Linux, this calls **`fork()` + `execve()`** just like your 42 `minishell`!
- **Line 4: `const addr = process.env.VAULT_ADDR ?? 'http://vault:8200';`**
  - `process.env.VAULT_ADDR` = reads `VAULT_ADDR` from Docker's container environment.
  - **`??`** (*nullish coalescing operator*): If the left side is `undefined` or `null`, use the default `'http://vault:8200'` on the right!
- **Line 5: `const secretPath = process.env.VAULT_SECRET_PATH;`**
  - Comes from `docker-compose.yml` (`VAULT_SECRET_PATH: secret/data/auth` for `auth`, `secret/data/backend` for `backend`, `secret/data/orchestrator` for `orchestrator`).
- **Line 6: `const tokenFile = process.env.VAULT_TOKEN_FILE ?? '/run/vault/token';`**
  - Path to this container's read-only keycard file (set in `docker-compose.yml` to `/run/vault/token`).
- **Line 7: `const [cmd, ...args] = process.argv.slice(2);`**
  - Look at `docker-compose.yml` for `auth`:
    - `entrypoint: ["node", "/vault/load-secrets.mjs"]`
    - `command: ["node", "src/server.js"]`
  - Docker glues them together into **`process.argv`** (identical to C's `char **argv`!):
    - `argv[0]` = `"/usr/local/bin/node"`
    - `argv[1]` = `"/vault/load-secrets.mjs"`
    - `argv[2]` = `"node"`
    - `argv[3]` = `"src/server.js"`
  - **`.slice(2)`** chops off indices `0` and `1` → leaves `["node", "src/server.js"]`.
  - **`const [cmd, ...args]`** (*array destructuring + rest operator `...`*):
    - `cmd` gets the 1st item → `"node"`.
    - `args` gets ALL remaining items as an array → `["src/server.js"]`!
- **Line 9: `const token = readFileSync(tokenFile, 'utf8').trim();`**
  - Opens `/run/vault/token`, reads the entire file as a `'utf8'` string, and `.trim()` strips the trailing `\n` newline that shell `>` wrote!
- **Lines 11–13: `const response = await fetch(`${addr}/v1/${secretPath}`, { headers: { 'X-Vault-Token': token } });`**
  - Built-in Node 22 `fetch()` sends an HTTP `GET` to **`http://vault:8200/v1/secret/data/auth`**. (Every Vault HTTP API route begins with `/v1/`.)
  - `headers: { 'X-Vault-Token': token }` attaches our keycard so Vault checks policy `auth`.
  - Top-level `await` (legal in `.mjs`!) pauses until Vault replies.
- **Lines 15–18: `if (!response.ok) { console.error(...); process.exit(1); }`**
  - `response.ok` is `true` ONLY for HTTP `200–299`. If Vault returned `403` (denied) or `503` (sealed), prints ONLY the HTTP status code (never the token!) to stderr and exits with code **`1`** (telling Docker the container failed so `restart: unless-stopped` retries!).
- **Lines 20–21: `const body = await response.json(); const secrets = body.data.data;`**
  - Parses Vault's JSON response. Why **`.data.data` twice**? Because KV v2 returns:
    ```json
    {
      "data": {
        "data": { "JWT_SECRET": "...", "DATABASE_URL": "..." },
        "metadata": { "version": 1 }
      }
    }
    ```
    Outer `.data` = Vault response envelope; inner `.data` = your actual key-value secret object!
- **Line 23: `console.log(`[vault] loaded ${Object.keys(secrets).length} secrets from ${secretPath}`);`**
  - `Object.keys(secrets)` returns an array of ONLY the key names (e.g. `['JWT_SECRET', 'DATABASE_URL', ...]`), and `.length` prints **ONLY the count (`6`)** — **NEVER printing secret values to logs!**
- **Lines 25–28: `const child = spawn(cmd, args, { stdio: 'inherit', env: { ...process.env, ...secrets } });`**
  - Launches **`node src/server.js`** as a child process!
  - **`stdio: 'inherit'`**: Connects child's stdin/stdout/stderr directly to PID 1's streams so your Fastify logs appear normally in `docker compose logs auth`!
  - **`env: { ...process.env, ...secrets }`** (*object spread `...`*): Builds a brand-new `envp` object in **RAM ONLY** combining Docker's safe env vars (`PORT`, `NODE_ENV`, `COOKIE_PATH`) + Vault's decrypted secrets (`JWT_SECRET`, `DATABASE_URL`, `GOOGLE_CLIENT_SECRET`)!
  - **Result:** BOTH `docker inspect syncspace-auth` AND `docker compose exec auth env` print **ZERO SECRETS**, while `services/auth/src/config.js` STILL reads `process.env.JWT_SECRET` 100% unchanged!
- **Line 30: `process.on('SIGTERM', () => child.kill('SIGTERM'));`**
  - When you run `docker compose down`, Docker sends `SIGTERM` to PID 1 (`load-secrets.mjs`). This forwards `SIGTERM` down to `child` (`src/server.js`) so your graceful shutdown (`fastify.close()` + `db.close()`) runs cleanly!
- **Line 31: `process.on('SIGINT', () => child.kill('SIGINT'));`**
  - Same for `Ctrl+C` (`SIGINT`)! *(NOT `'I'`! Must be exact POSIX signal name `'SIGINT'`!)*
- **Line 32: `child.on('exit', (code) => process.exit(code ?? 1));`**
  - When `src/server.js` exits (e.g. `0` on clean stop, `1` on fatal crash), PID 1 exits with that exact same `code` (or `1` if killed by a signal where `code` is `null`, handled by `code ?? 1`!).

```mermaid
flowchart TB
    DOCKER["Docker Container Base Env\n(ONLY PORT, NODE_ENV, VAULT_SECRET_PATH, COOKIE_PATH)\n<- docker inspect reads THIS! (ZERO SECRETS!)"]
    DOCKER --> PID1["PID 1: node /vault/load-secrets.mjs\nReads /run/vault/token -> GET /v1/secret/data/auth"]
    DOCKER --> EXEC["docker compose exec auth env\nBranches off Container Base Env — NOT Child PID!\n-> ALSO PRINTS ZERO SECRETS!!"]
    PID1 -- "spawn('node', ['src/server.js'],\n{ env: { ...process.env, ...secrets } })\n(42 minishell fork() + execve()!)" --> CHILD["Child PID: node src/server.js\nONLY THIS PROCESS HAS JWT_SECRET IN RAM!"]
```

---

## ACT 5 — Update Local `docker-compose.yml` & Validate Syntax!

1. **Syntax check BOTH scripts right now:**
   ```bash
   chmod +x services/vault/init.sh
   sh -n services/vault/init.sh
   node --check services/vault/load-secrets.mjs
   ```
   *(Zero output + exit code `0` = 100% valid!)*

2. **In local `docker-compose.yml`** (for testing on your `auth` branch):
   - Replace **`./infra/vault/`** → **`./services/vault/`** on the 6 mount lines (`vault`, `vault-init`, `backend-migrate`, `backend`, `auth`, `orchestrator`).
   - Add your 3 Google OAuth env vars under **`vault-init.environment:`** (right under `ADMIN_BOOTSTRAP_EMAIL`):
     ```yaml
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
      GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET:-}
      GOOGLE_REDIRECT_URI: ${GOOGLE_REDIRECT_URI:-https://localhost:${HTTPS_PORT:-8443}/api/auth/google/callback}
     ```
   - *(Before merging to `develop`, coordinate with Dev 5 about swapping those 6 lines in `docker-compose.yml` and removing `infra/vault/`!)*

---

## ACT 6 — 7 Slow Live Labs (Prove Every Single Line Works!)

### Lab 1 — Boot ONLY Vault + Postgres + Auth + Backend & Check Logs
```bash
docker compose up -d --build --force-recreate vault vault-init postgres auth backend
docker compose logs vault-init
docker compose logs auth
```
**Expected:** `vault-init: done!` and `[vault] loaded 6 secrets from secret/data/auth` + `Server listening at http://0.0.0.0:4000`!

### Lab 2 — Peek Inside Encrypted `/vault/file` & Prove Host Is Blocked
```bash
docker compose exec vault vault status
docker compose exec vault sh -c 'ls -la /vault/file && head -c 160 /vault/file/core/master; echo'
curl -v http://localhost:8200/v1/sys/health
```
**Expected:** `Storage Type: file`, `Sealed: false`, unreadable AES-256-GCM ciphertext on disk, and `Connection refused` from your laptop!

### Lab 3 — Your `minishell` Double Proof (`docker inspect` AND `docker exec env` = ZERO Secrets!)
```bash
docker inspect syncspace-auth --format '{{json .Config.Env}}' | tr ',' '\n'
docker compose exec auth env
docker compose exec auth ps -o pid,ppid,user,args
docker compose exec auth ls -la /run/vault/token
```
**Expected:** ZERO `JWT_SECRET` in BOTH `docker inspect` AND `docker exec env`, PID 1 (`load-secrets.mjs`) -> Child PID (`node src/server.js`), and `-r-------- node node /run/vault/token`!

### Lab 4 — Pull `auth`'s 6 Secret Key Names Live (`HTTP 200`)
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

### Lab 5 — HACK LAB! `backend` Tries to Steal `JWT_SECRET` (`403`!) & `auth` Tries to Overwrite (`403`!)
```bash
# 5a. Hacked backend tries to steal auth's JWT_SECRET -> MUST print HTTP 403!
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

# 5b. Hacked auth tries to overwrite its own secret -> MUST print HTTP 403 (read-only policy!)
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

### Lab 6 — Open Vault's Security Camera (`/vault/logs/audit.log`)
```bash
docker compose exec vault sh -c 'tail -n 4 /vault/logs/audit.log'
```
**Expected:** JSON showing `"display_name":"backend"`, `"path":"secret/data/auth"`, `"permission denied"`, and `"hmac-sha256:..."` hashed sensitive values!

### Lab 7 — Watch Vault Auto-Seal on Restart & Auto-Unseal!
```bash
docker compose restart vault
docker compose exec vault vault status
# -> Sealed: true (exit code 2 is normal!)

docker compose up -d vault-init
docker compose exec vault vault status
# -> Sealed: false (unlocked!)
```

---

## ACT 7 — 4 Honest Defense Trade-Offs (Sound Like a Senior Security Architect!)

| # | Current SyncSpace Trade-Off | Why We Chose It for 42 (`make up`) | Exact Enterprise Production Upgrade |
| :-: | :--- | :--- | :--- |
| **1** | **1 Unseal Key (`-key-shares=1 -key-threshold=1`) in `vault_init` volume** | 42 evaluation runs with 1 `make up` command without 3 humans typing keys manually. `vault_init` is mounted *only* by short-lived `vault-init`. | **Shamir 3-of-5 key shares** held by 3 engineers (or **AWS/GCP Cloud KMS Auto-Unseal**) + **revoke Root Token** right after setup! |
| **2** | **`tls_disable = true` on `vault:8200`** | Safe on a single-host `internal: true` Docker bridge with **zero host ports** and **zero internet routes**. | Enable **`tls_disable = false`** + **mTLS** in multi-host Kubernetes/cloud networks. |
| **3** | **Boot-rotated static service tokens (`-period=768h`)** | Clean, 100 lines total, isolated per-service `chmod 0400` volumes. | **Vault AppRole** (`role_id` + single-use `secret_id`) + **Dynamic Database Secrets Engine** (auto-rotating 1-hour PostgreSQL passwords!). |
| **4** | **`DATABASE_URL` & Google keys seeded from `.env` by `vault-init`** | Postgres needs its initial password on 1st boot; `auth` itself still reads them ONLY from Vault into RAM! | Seed directly into Vault via CI/CD or operator CLI without `.env` on the server. |

---

## ACT 8 — Final Task 6 Defense Check (4 Short Questions — Answer Right Below!)

1. **Why `:-` vs no `:-`:** In `services/vault/init.sh`, why does `DATABASE_URL="$DATABASE_URL"` have NO `:-`, while `ADMIN_BOOTSTRAP_EMAIL="${ADMIN_BOOTSTRAP_EMAIL:-}"` HAS `:-`?

answer:
`:-` is to pass a default to the variable of no value provided we put it in variables we do not care if they are not provided, without it we explicitly want the variable to be sat. all for `set -u` which crashes the sh script if a variable is not sat.

2. **Sealed vs Unsealed:** In **Lab 7**, why did `docker compose restart vault` automatically flip Vault to `Sealed: true` even though `vault_data` was still on disk?

answer:
that is how vault works, if you restart it it seale itself, you must unseale it using the unseale key (the job of init.sh)
that is how vault protects itself

3. **Your `minishell` Double Proof:** In **Lab 3**, why did BOTH `docker inspect syncspace-auth` AND `docker compose exec auth env` show **ZERO** `JWT_SECRET`, yet `node src/server.js` still booted and signed JWTs?

answer:
we spawned `node src/server.js` inside the .mjs , we passed the env variables from the .mjs RAM to it. docker did never intervine. so no env variables will ever apear in inspect! also `docker compose exec auth env` shows the env variables of pid 1. we did not put our secrets in its env, we just used its RAM. there is no way to find the env variables now.

4. **Least Privilege & `/data/`:** In **Lab 5**, what **2 things** did Vault do when `backend` called `GET http://vault:8200/v1/secret/data/auth`, and why does the URL contain **`/data/`**?

answer:
it responsed with 403 pirmission denied. and put the action in the logs. it has /data/ because thats the URL vault expects! though the drawer is /secret/auth

---

## Task 6 Quiz Grading (`3.5 / 4.0` — TASK 6 COMPLETE!)

- **Q1 (`1.0 / 1.0`):** Spot on! You nailed both `${VAR:-}` providing an empty default for optional variables AND omitting `:-` on mandatory variables (`DATABASE_URL`) specifically because `set -u` aborts if an unset variable is used!
- **Q2 (`0.8 / 1.0`):** Good! Add one key sentence for a 10/10 defense answer: Vault seals itself on restart **because the Master Encryption Key lives ONLY in RAM** — restarting wipes RAM to zero, so Vault can't decrypt `/vault/file` until `UNSEAL_KEY` unlocks `/vault/file/core/keyring` back into RAM!
- **Q3 (`0.9 / 1.0`):** Awesome! You nailed `spawn()` passing secrets from `.mjs` RAM into child `node src/server.js`, AND why both `docker inspect` and `docker compose exec auth env` see zero secrets! *(One tiny honesty note so an evaluator can't catch you on "there is no way to find them": an attacker who already owns a shell as UID 1000 inside `syncspace-auth` could still read `/proc/<child_pid>/environ` — what we defeated is leaking secrets to Docker metadata, logs, `.env`, disk, and sibling containers!)*
- **Q4 (`0.8 / 1.0`):** Nailed BOTH Vault reactions (`403 permission denied` + logged in `/vault/logs/audit.log`)! For the `/data/` reason: in **KV v2**, Vault splits every drawer into **`secret/data/<svc>`** (actual secret values) and **`secret/metadata/<svc>`** (version history & delete controls), so policies and HTTP API calls must include `/data/`!

**All 3 files in `services/vault/` (`config.hcl`, `init.sh`, `load-secrets.mjs`) passed syntax checks with zero bugs!**  
**Next & Final Step:** Open [`dev4_lessons/07_https_nginx_and_defense_drill.md`](./07_https_nginx_and_defense_drill.md) for **Task 7: HTTPS Nginx Integration, End-to-End Smoke Tests & Your 42 Defense Drill!**
