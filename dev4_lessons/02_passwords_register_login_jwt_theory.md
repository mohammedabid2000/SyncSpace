# Task 2: Passwords, Register, Login & JWT (Theory — Crystal-Clear Edition)

> **What This Lesson Unlocks:** Building **`POST /auth/register`**, **`POST /auth/login`**, **`GET /auth/me`**, and **`POST /internal/verify`** inside `services/auth`.  
> **Promise:** Zero hand-waving, zero unexplained acronyms, and every mechanism traced down to concrete C-level logic so you don't memorize *anything* — you actually **see the gears turning**!

---

## Acronym Pocket Guide (100% of Short Words Spelled Out!)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **Hash** | *(not an acronym)* | A one-way math "meat grinder": password goes in -> unreadable fingerprint comes out; impossible to grind backward. |
| **Salt** | *(not an acronym)* | 16 completely **random** bytes mixed into a password before hashing — NOT secret, saved right inside the hash string! |
| **SHA-256** | **S**ecure **H**ash **A**lgorithm (256-bit) | A fast public hash algorithm (great for files, terrible for passwords). |
| **Argon2id** | Argon2 (**i** + **d** hybrid) | Modern password hashing algorithm that is slow AND forces 64 MB of RAM per guess. |
| **GPU** | **G**raphics **P**rocessing **U**nit | Gaming graphics card — has ~16,000 tiny math cores hackers use to run guess-loops super fast. |
| **RAM / VRAM** | **R**andom **A**ccess **M**emory / **V**ideo **RAM** | Fast working memory (CPU RAM / GPU VRAM). |
| **OWASP** | **O**pen **W**orldwide **A**pplication **S**ecurity **P**roject | Global web security standards organization. |
| **JWT** | **J**SON **W**eb **T**oken | A signed digital wristband stored ONLY in the user's browser — never saved on our server! |
| **TTL** | **T**ime **T**o **L**ive | How long a token stays valid before expiring (for our Access JWT: **15 minutes**). |
| **HMAC** | **H**ash-based **M**essage **A**uthentication **C**ode | A signature created by hashing data TOGETHER with a secret key (`JWT_SECRET`). |
| **HS256** | **H**MAC + **S**HA-**256** | The signing method we use to stamp our JWT wristbands. |
| **Base64URL** | Base-64 (URL-safe alphabet) | Turns bytes into text (`A-Z`, `a-z`, `0-9`, `-`, `_`). **Encoding, NOT encryption** — anyone can decode it! |
| **RBAC** | **R**ole-**B**ased **A**ccess **C**ontrol | Deciding what a user is allowed to do based on their role — e.g. `ADMIN` vs `USER`, or room `HOST` vs `SPECTATOR` *(we build this in Task 4!)*. |
| **CORS** | **C**ross-**O**rigin **R**esource **S**haring | Browser security rule controlling which websites (like `https://localhost:8443`) are allowed to send requests to our API. |
| **XSS** | Cross-**S**ite **S**cripting | Hack where an attacker injects malicious JS into a website to steal tokens from a victim's browser. |
| **DoS** | **D**enial **o**f **S**ervice | Freezing or crashing a server by overloading its CPU or RAM. |

---

## Step 1 — The Big Picture (One Simple Map!)

Think of SyncSpace as a **VIP Cinema Club**. **YOUR `services/auth`** is the **Front Desk**:

```mermaid
flowchart LR
    B["User Browser\n(Yasser's React App)"] -->|"1. Register / Login"| A["services/auth\n(YOU :4000)"]
    A <-->|"Save / Check User"| DB["PostgreSQL\n(auth.users)"]
    B -->|"2. Create Room / Chat\n(sends JWT wristband)"| BE["services/backend\n(aelbouss :3000)"]
    BE -->|"3. POST /internal/verify\n(Is this JWT real?)"| A
```

Your **4 routes in Task 2**:
1. **`POST /auth/register`**: Validate form -> hash password with Argon2id -> save user in `auth.users` -> return `201 Created`.
2. **`POST /auth/login`**: Find user by **username OR email** -> check password -> print a **15-minute JWT wristband** -> return `200 OK { accessToken, user }`.
3. **`GET /auth/me`**: Check the JWT wristband -> return who is logged in (powers Yasser's `Home.jsx`).
4. **`POST /internal/verify`**: Private Docker-network route (NEVER exposed by Nginx!) where **aelbouss's Backend** sends `{ "token": "..." }` and gets back `{ "valid": true, "userId": "...", "username": "...", "role": "USER" }`.

---

## Step 2 — HOW Do Hackers Actually "Crack" a One-Way Hash?! (No Mystery Left!)

First, fix the #1 confusion almost every programmer has:

> **"Wait — if SHA-256 is ONE-WAY (impossible to reverse), what the heck is a hacker brute-forcing?!"**

**THE ANSWER:** The hacker does **NOT** reverse the hash, and there is **NO secret key** in SHA-256!  
SHA-256 is a **100% public algorithm** (you literally have `sha256sum` installed on Linux right now!).

Suppose a hacker steals a copy of your database table (`alice | ef92b778bafe...`) and takes that file home to **their OWN offline computer**. Here is the literal **C `for` loop** the hacker runs on their GPU:

```c
// What the hacker's GPU runs OFFLINE on their own PC:
char *stolen_hash = "ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f";

for (each word in rockyou_dictionary: "123456", "qwerty", "password", "Password123", ...) {
    char *attempt = sha256(word);                 // Run the PUBLIC hash function forward!
    if (strcmp(attempt, stolen_hash) == 0) {      // Does it match Alice's stolen hash?
        printf("JACKPOT! Alice's password is: %s\n", word);
        break;
    }
}
```

**BOOM!! NOW EVERYTHING MAKES 100% SENSE!**
The hacker never goes "backward" — they run the hash function **FORWARD** over billions of guessed passwords until `strcmp() == 0`!

### Now Watch Why Each Password Level Succeeds or Fails Against That `for` Loop:

```mermaid
flowchart TD
    L0["Level 0: Plaintext ('Password123')\nNo loop needed! Hacker reads it instantly. (RockYou 2009: 32M leaked!)"]
    L1["Level 1: Unsalted SHA-256\n1) Pre-computed lookup file ('Rainbow Table'): Ctrl+F hash -> instant!\n2) GPU runs the for-loop at 10 BILLION guesses/sec! (LinkedIn 2012!)"]
    L2["Level 2: SHA-256 + Random Salt\nRainbow Table is DEAD! Same password = different hashes.\nBUT GPU STILL runs the for-loop at 10 BILLION guesses/sec on 1 user!"]
    L3["Level 3: Argon2id (OUR CHOICE!)\n1) Auto-generates random salt (kills Rainbow Tables!)\n2) Each loop iteration MUST malloc(64 MB) RAM -> GPU collapses to ~300 guesses/sec!"]

    L0 --> L1 --> L2 --> L3
```

### Why `malloc(64 MB)` Inside Argon2id Destroys Gaming GPUs (C-Brain Explanation!)
- A gaming GPU (like an RTX 4090) has **~16,000 tiny cores** and **24 GB of VRAM**.
- **SHA-256** needs almost **0 KB of RAM** -> all 16,000 cores run in parallel -> **10,000,000,000 guesses/second!**
- **Argon2id** forces **EVERY SINGLE GUESS** in the hacker's `for` loop to allocate **64 MB of RAM** (`m=65536` KiB) and jump around reading/writing it 3 times (`t=3`):
  - `24 GB VRAM / 64 MB` = at most **~375 cores** can run at once (the other 15,625 GPU cores sit completely idle!), AND memory bandwidth slows them down!
  - Result: **10 billion guesses/sec collapses down to a few hundred guesses/sec!**
  - For Alice logging in **once**, 1 guess takes ~50 ms (she doesn't even notice!).
  - For a hacker trying **1 billion guesses**, 1 billion guesses takes **MONTHS or YEARS!**

### How Does Random Salt Work If Login Needs to Check It Tomorrow?!
**CRITICAL FACT:** The salt is **NOT** made from `username` or `user_id`! It is **16 completely RANDOM bytes** (like rolling 16 dice).

*"Wait — if the salt is random, how does `POST /auth/login` know which salt Alice got 6 months ago?!"*

**Because the salt is NOT a secret!** Argon2id literally **glues the random salt right inside the hash string** saved in `auth.users.password_hash`! Look at ONE actual row in PostgreSQL:

```text
$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0$RdescudvJCsgt3ub+b+dWRWJTmaaJObG
 └──┬───┘ └─┬─┘ └──────┬──────┘ └──────┬───────┘ └──────────────┬───────────────┘
  algo     ver    cost settings     ALICE'S SALT!          ALICE'S HASH!
               (64MB RAM, 3 loops)  (random bytes,         (result of grinding
                                     saved right here!)     SALT + PASSWORD)
```

**Trace what `argon2.verify(storedString, typedPassword)` does at Login (like `ft_split(str, '$')` in C!):**
1. Fastify fetches Alice's `storedString` from PostgreSQL `auth.users`.
2. `argon2.verify()` splits `storedString` on `$` and extracts **Alice's exact salt (`c2FsdHNhbHRzYWx0`)** + cost settings (`m=65536,t=3,p=4`).
3. It runs `argon2id(typedPassword + "c2FsdHNhbHRzYWx0")` -> gets `computedHash`.
4. It checks `computedHash === "RdescudvJCsgt3ub..."` -> Match = **Login OK!** Mismatch = **`401`!**

> *"Wait — if the hacker ALSO sees Alice's salt right inside the leaked string, why does salt help?"*  
> Because **(1)** the hacker's pre-computed Rainbow Table phonebook is 100% useless (they didn't precompute hashes with `c2FsdHNhbHRzYWx0`), AND **(2)** if Alice and Bob BOTH chose `"MySecret123"`, Alice gets salt `AAAA` and Bob gets salt `ZZZZ` — their hashes look completely different, so the hacker must run their slow `for` loop **from scratch separately for every single user** instead of cracking 100,000 users at once!

*(And remember Task 1's Event Loop: `argon2` runs its 50ms math on Node's background worker thread pool so `await argon2.hash()` NEVER freezes your main Fastify thread!)*

---

## Step 3 — Why We Validate on Backend Too (and Why Max 128 Chars!)

Yasser's React form checks `password.length >= 8`, **but hackers never open Chrome** — they fire raw HTTP directly at your server with `curl`:
- We validate `username` (3–32 chars, letters/digits/`_`), `email` (valid email, lowercased before saving so `Alice@X.com` == `alice@x.com`), `password` (**min 8, max 128 chars**), and `additionalProperties: false` (blocks sneaky `"global_role": "ADMIN"`!).
- **Why max 128 chars?** Without a cap, a hacker sends a **10 MB "password"** 50 times in a row -> Argon2 burns huge CPU/RAM hashing megabytes of garbage -> **DoS crash!**

---

## Step 4 — Login Traps: User Enumeration & The Stopwatch Attack

If login says `"Email not found"` vs `"Wrong password"`, hackers feed 500,000 emails to discover who uses SyncSpace (**User Enumeration**).  
**Fix #1:** Always return **`401 Unauthorized` `{"error": "Invalid credentials"}`** for BOTH cases.

**Fix #2 — The Stopwatch (Timing) Attack:**
```text
WITHOUT Dummy Hash:
  Fake email -> DB says "not found" -> skips Argon2 -> replies in  2 ms!  (Hacker knows: FAKE!)
  Real email -> DB finds Alice      -> runs Argon2  -> replies in 57 ms!  (Hacker knows: REAL!)

WITH Dummy Hash (3 lines of code!):
  Fake email -> DB says "not found" -> runs argon2.verify(DUMMY_HASH, pwd) -> replies in 57 ms!
  Real email -> DB finds Alice      -> runs argon2.verify(alice.hash, pwd) -> replies in 57 ms!
```
Now both take ~57 ms — the hacker's stopwatch learns **ZERO!**

---

## Step 5 — JWT Explained Down to the Bare Metal (ZERO Mystery!)

**STOP AND LOCK IN THESE TWO FACTS FIRST — THEY SOLVE 100% OF JWT CONFUSION:**

1. **WHERE is Alice's JWT stored?**  
   - **ONLY on Alice's browser** (inside Yasser's Frontend React JavaScript memory)!
   - **Your Fastify server DOES NOT SAVE ALICE'S JWT ANYWHERE!** Not in Fastify's RAM, NOT in PostgreSQL! The moment Fastify creates Alice's JWT and sends it in the `POST /auth/login` response, **Fastify forgets Alice's token completely!**
2. **THEN WHAT DOES FASTIFY KEEP?**  
   - Fastify keeps **ONE single secret password** in memory: **`JWT_SECRET`** (a 64-character random string like `"9f8a7b6c..."`, shared for ALL users, NEVER sent to any browser!).

### Watch How Fastify Creates & Verifies a JWT WITHOUT Ever Saving It!

```mermaid
flowchart LR
    subgraph CREATE["AT LOGIN (Fastify Creates JWT & FORGETS IT!)"]
        P["Header + Payload\n{ sub: alice-id, role: USER, exp: +15m }"] -->|"Sign with SERVER JWT_SECRET"| SIG["HMAC-SHA256 -> REAL_SIG"]
        SIG --> SEND["Send Header.Payload.REAL_SIG\nto Alice's Browser\n(Fastify saves NOTHING!)"]
    end

    subgraph VERIFY["5 MINS LATER (Alice Sends JWT Back to GET /auth/me)"]
        REC["Receive Header.Payload.SIG\nfrom Alice's Browser"] -->|"Re-run SAME math using\nSERVER JWT_SECRET"| CALC["Compute EXPECTED_SIG"]
        CALC --> CMP{"Does SIG ===\nEXPECTED_SIG?"}
        CMP -->|"YES + not expired"| OK["200 OK!\nAuthentic!"]
        CMP -->|"NO! (Alice edited\nUSER -> ADMIN!)"| NO["401 Unauthorized!\nFORGERY CAUGHT!"]
    end
```

### Trace It Like C Code (Why Tampering Is Mathematically Impossible!)

1. **At Login (`POST /auth/login`):**
   - `part1` (Header): `Base64URL('{"alg":"HS256","typ":"JWT"}')`
   - `part2` (Payload): `Base64URL('{"sub":"550e-uuid","username":"alice","role":"USER","iat":1700000000,"exp":1700000900}')`
   - `part3` (Signature): `HMAC_SHA256(part1 + "." + part2, SERVER_JWT_SECRET)` -> say `"9aF3kLm..."`
   - Fastify returns `part1 + "." + part2 + "." + part3` to Alice's browser, and **saves NOTHING on the server**.

2. **Alice Tries to Hack Herself Into `ADMIN`:**
   - Because `part2` is only **Base64URL-encoded (NOT encrypted!)**, Alice CAN decode `part2` on her laptop and read every field inside it! *(That's why we **NEVER** put passwords, password hashes, or private secrets inside a JWT!)*
   - Alice edits `"role": "USER"` -> `"role": "ADMIN"` and re-encodes it into `EVIL_part2`.
   - Alice **does NOT know `SERVER_JWT_SECRET`**, so she CANNOT compute the matching signature for `EVIL_part2`! She leaves the old `"9aF3kLm..."` at the end and sends `part1.EVIL_part2.9aF3kLm...` to `GET /auth/me`.

3. **Inside Fastify (`GET /auth/me`):**
   Fastify does **ZERO database lookup** and has **NO saved copy of Alice's JWT**. It runs 4 lines of pure math:
   ```c
   // Inside Fastify's request.jwtVerify():
   split token on '.' -> (part1, part2, received_sig)
   expected_sig = HMAC_SHA256(part1 + "." + part2, SERVER_JWT_SECRET);

   // Because Alice changed even ONE character in part2 ("USER" -> "ADMIN"),
   // expected_sig becomes something 100% different like "Zz88Qx..."!
   if (received_sig != expected_sig)
       return 401;  // FORGERY CAUGHT WITHOUT STORING ANYTHING!
   if (current_time > payload.exp)
       return 401;  // EXPIRED!
   // Valid! Trust payload -> set request.user = payload!
   ```

### NOW "Stateless" & "15-Minute Expiry" Click 100%!
- **Stateless** = Fastify keeps **NO list of active JWTs** in RAM or PostgreSQL — it trusts any token whose HMAC math checks out and whose `exp` time hasn't passed.
- **Why 15 minutes instead of 30 days?** Because Fastify has **NO list of active JWTs**, if a hacker steals Alice's genuine, unmodified token (e.g. via an XSS bug or leaked log), **you CANNOT "delete" or cancel it before `exp`!** Keeping **TTL = 15 minutes** limits the damage to 15 minutes! *(In Task 3, a database-backed **Refresh Cookie** will silently mint fresh 15-min JWTs AND allow instant logout!)*

### Two Classic JWT Hacks (And Why We're Safe)
1. **`"alg": "none"` Hack (2015):** Hackers edited the header to `{"alg": "none"}` and deleted `part3`; buggy old libraries skipped signature verification and granted instant Admin! **Fix:** `@fastify/jwt` strictly enforces `HS256` and rejects `"none"`.
2. **Weak `JWT_SECRET` Brute-Force:** If `JWT_SECRET` is `"secret123"`, hackers run the exact same offline GPU `for` loop trying candidate secrets until `HMAC_SHA256(part1.part2, guess) == part3`! **Fix:** 64-character random secret (`openssl rand -hex 32`), moving into **HashiCorp Vault** in Task 6!

---

## Step 6 — How the JWT Travels, CORS, & Our `authenticate` Bouncer

1. **How Yasser's Frontend sends the JWT:** Inside the standard HTTP header:
   ```http
   GET /auth/me HTTP/1.1
   Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
   ```
   *(Yasser stores it in a React JS variable in memory — NOT `localStorage` — so an XSS script can't grab it across sessions!)*
2. **Why we register `@fastify/cors`:** By default, Chrome blocks JavaScript on `https://localhost:8443` from reading responses from another port like `http://localhost:4000` (**CORS**). `@fastify/cors` adds the safe `Access-Control-Allow-Origin` header so Yasser's Frontend can talk to your Auth API!
3. **Our Reusable Bouncer (`fastify.authenticate` — Stage 2 `preHandler` Hook):**
   ```mermaid
   flowchart LR
       REQ["GET /auth/me\nHeader: Bearer JWT"] --> AUTH["fastify.authenticate\n(Checks HS256 + exp)"]
       AUTH -->|"Invalid / Expired"| R401["401 Unauthorized\nSTOP!"]
       AUTH -->|"Valid! Sets request.user"| HANDLER["Route Handler\nReads request.user.sub\nQueries auth.users"]
       HANDLER --> R200["200 OK\n(Never sends password_hash!)"]
   ```
   We write `fastify.authenticate` **ONCE** (attached via `fastify.decorate`, just like `fastify.db`!), then protect `/auth/me` AND all Task 4 **RBAC** (**R**ole-**B**ased **A**ccess **C**ontrol) routes in 1 line: `preHandler: [fastify.authenticate]`!

---

## High-Level Preview: What Task 2 Will Build & Reuse

| File | Status | What Lives Inside It |
| :--- | :--- | :--- |
| `src/security/hashing.js` | **NEW** | `hashPassword(plain)` + `verifyPassword(hash, plain)` (Argon2id + dummy-hash timing defense) |
| `src/hooks/auth.js` | **NEW** | Registers `@fastify/jwt` (`HS256`, 15m TTL) + attaches `fastify.authenticate` bouncer |
| `src/routes/auth.js` | **NEW** | `POST /auth/register`, `POST /auth/login` (username OR email), `GET /auth/me` |
| `src/routes/internal.js` | **NEW** | `POST /internal/verify` (private Docker-network check for Dev 3's Backend!) |
| `src/config.js` | **[REUSED from Task 1]** | Adds `jwtSecret` (`JWT_SECRET`) with fail-fast check |
| `src/app.js` | **[REUSED from Task 1]** | Registers `@fastify/cors`, `authPlugin`, `authRoutes`, `internalRoutes`! |
| `src/server.js` | **[REUSED from Task 1]** | Passes `config` into `buildApp({ db, config })` |
| `src/db.js` | **[REUSED — UNCHANGED!]** | All new routes call `fastify.db.query(sql, [params])`! |
| `package.json` & `docker-compose.yml` | **[REUSED from Task 1]** | Add `argon2`, `@fastify/jwt`, `@fastify/cors` + pass `JWT_SECRET` |

---

## Your Quiz Attempt #1 — Graded & Honest Answers to Every Question You Asked!

Thank you for being **100% honest** when something didn't click — that's literally how real engineers learn fast!

### Your Original Answers (Preserved):
1. **Q1 (4 Password Levels):**
   - `a:` if passwords are leaked from my database, they are in a golden dish! for hackers and non hackers! they have plain text ready to be used.
   - `b:` hackers can crack billions in one second (I did not really understand cracking what, a hash is one way, what will the hacker brute force to create or discover? the hashing key? or just finding a way back? How and what I am still confused), I understand also that two users having the same password will have the same hash without salt.
   - `c:` I really need to understand I do not want to tell what I memorize. saying words like slow and 60ms without understand is not how I work.
2. **Q2 (Same Password, Random Salt):**
   - They will match only if we do not have salt on them.
   - salt is made of the username and user id I think that is how still my rout knows, it recreates the salt everytime.
3. **Q3 (Login Security):**
   - we simply say wrong credintials always, and we always send a request to argon2id to verify the password even if the email is not correct. this way the hacker cannot know if an email exist or not even through time!
4. **Q4 (Forged JWT Wristband):**
   - `a:` She can read it. (But where is it stored? Is the JWT stored in her browser or what? you said in js memory! you mean frontend js memory or my fastify memory?)
   - `b:` I have the valid JWT I compare it with hers and say that it is wrong. (But where is mine and where is hers?)
   - `c:` This question made me certain that I understand nothing at all.
5. **Q5 (15-Minute Expiry):**
   - if a hacker found a valid JWT he will be using it to access our system the whole month. at least with 15min we minimize the window. stateless means that something is not to be stored forever statefully in a database.
6. **Q6 (Double Validation & DoS):**
   - because a hacker would bypass the frontend using curl and write what he wants. a hacker would send me dozens of 1mb long passwords or longer, and make my argon2id run over them for decades. my server falls with DoS.

### Grading & Clear Breakdown of Attempt #1 (`3.5 / 6` — Good Instincts, 3 Exact Concepts to Re-Verify!)

| Q# | Score | Verdict |
| :-: | :-: | :--- |
| **1** | **0.5 / 1** | **(a) Perfect!** **(b) & (c) My fault for being vague!** Read the rewritten **Step 2** above: the hacker runs a public `for` loop *forward* (`sha256(guess) == stolen_hash`), and Argon2id forces `malloc(64 MB)` per guess which starves the GPU's 16,000 cores! |
| **2** | **0.5 / 1** | First part **right**! Second part is a classic guess, **now fixed:** salt is **16 completely RANDOM bytes**, NOT `username`/`user_id` — and login finds it because Argon2id **stores the salt right inside the `$argon2id$...$SALT$HASH` string** in PostgreSQL! |
| **3** | **1.0 / 1** | **10/10 — NAILED IT!** Generic `"Invalid credentials"` (`401`) + dummy Argon2id check kills both user enumeration AND the stopwatch timing attack! |
| **4** | **0.0 / 1** | **My fault for not making Step 5 concrete!** Look at the rewritten **Step 5**: **(1)** JWT is stored **ONLY in Alice's browser (Frontend JS memory)** — Fastify NEVER saves it! **(2)** Fastify catches tampering by **re-computing `HMAC-SHA256(part1.part2, SERVER_JWT_SECRET)`** and comparing that signature to `part3`! **(3)** Because anyone can Base64-decode `part2`, **never put secrets/passwords inside a JWT!** |
| **5** | **0.5 / 1** | Right about the 15-minute damage window! Now tighten the exact link to **stateless**: because Fastify stores **ZERO list of active JWTs** in DB or RAM, **you CANNOT revoke/cancel a stolen JWT before it expires** — so keeping it short (15m) is your main safety net! |
| **6** | **1.0 / 1** | **10/10 — NAILED IT!** Both the `curl` frontend bypass AND the giant-password Argon2 DoS attack are spot on! |

---

## Quick 3-Question "Did It Click?" Re-Check (Unlocks Task 2 Practice!)

Read the upgraded **Step 2** and **Step 5** above (takes ~5 minutes!), then answer ONLY these **3 short questions** right below to prove those 3 gaps are 100% locked in — then we go straight into **Task 2 Practice**!

1. **Cracking Loop & Argon2id:** Since SHA-256 is one-way, explain in 2 sentences **how** a hacker's GPU cracks a stolen SHA-256 hash — and **why** Argon2id's `malloc(64 MB)` stops that GPU!

answer:
he will just loop over a dictionary of passwords hash them one by one with SHA-256 and compare them tothe stolen hash.
malloc(64MB) will make the gpu wastes 60ms on one guess! mkaing it hard and very long to test millions of guesses.

2. **Where Does the Random Salt Live?** If Argon2id generates 16 completely random bytes for Alice's salt when she registers, how does `POST /auth/login` know Alice's exact salt 6 months later?

answer:
Alice's hashed passwered is hashed and stored with 6 months ago salt, argon2id will just use the stored salt and password Alice came with and just recreate the hash and compare it to the stored one.

3. **Stateless JWT Verification:** **(a)** Where is Alice's JWT stored (browser or Fastify server)? **(b)** If Fastify NEVER saves a copy of Alice's JWT, how does Fastify catch Alice when she changes `"role": "USER"` to `"role": "ADMIN"`? **(c)** Why should we NEVER put a password or secret inside a JWT payload?

answer:
a: browser.
b: fastify will regenerate the JWT again using our data, and compare it with the JWT Alice came with.
c: because JWT is not a secret it self it is shown to the client and easy to take. hackers will make us suffer if we put secrets in it! 


---

## Grading — "Did It Click?" Re-Check (`2.8 / 3` — CLICKED! PASSED!)

**Task 2 Theory is VALIDATED!** Unlocked: **`02_passwords_register_login_jwt_practice.md`**

| Q# | Score | Verdict & Final Polish |
| :-: | :-: | :--- |
| **1** | **0.9 / 1** | **Clicked!** You nailed the offline forward dictionary loop (`hash each word with SHA-256 and compare to stolen hash`). **One key precision on `malloc(64 MB)`:** it doesn't just make 1 guess take ~50–60ms — it **starves the GPU's VRAM** (`24 GB / 64 MB ≈ 375`), forcing over **15,600 of the GPU's 16,000 cores to sit idle** because they literally run out of memory! |
| **2** | **1.0 / 1** | **10/10 — PERFECT!** The random salt is stored right inside Alice's `$argon2id$...` hash string in PostgreSQL, so `argon2.verify()` reads that exact salt, re-hashes Alice's typed password, and compares! |
| **3** | **0.9 / 1** | **Clicked!** **(a)** Browser — exact! **(c)** Readable by anyone (Base64URL is NOT encryption), so never put secrets in it — exact! **(b) Tiny sharp polish:** Fastify does NOT rebuild the JWT from database data — it takes **`part1 + "." + part2` from the token Alice just sent**, recomputes **ONLY Part 3 (the HMAC-SHA256 signature)** using `SERVER_JWT_SECRET`, and compares that expected signature to `part3`. Because Alice edited `part2` without knowing `SERVER_JWT_SECRET`, the two signatures don't match -> `401 Unauthorized`! |


---

## Grading — "Did It Click?" Re-Check (`2.8 / 3` — CLICKED! PASSED!)

**Task 2 Theory is VALIDATED!** Unlocked: **`02_passwords_register_login_jwt_practice.md`**

| Q# | Score | Verdict & Final Polish |
| :-: | :-: | :--- |
| **1** | **0.9 / 1** | **Clicked!** You nailed the offline forward dictionary loop (`hash each word with SHA-256 and compare to stolen hash`). **One key precision on `malloc(64 MB)`:** it doesn't just make 1 guess take ~50–60ms — it **starves the GPU's VRAM** (`24 GB / 64 MB ≈ 375`), forcing over **15,600 of the GPU's 16,000 cores to sit idle** because they literally run out of memory! |
| **2** | **1.0 / 1** | **10/10 — PERFECT!** The random salt is stored right inside Alice's `$argon2id$...` hash string in PostgreSQL, so `argon2.verify()` reads that exact salt, re-hashes Alice's typed password, and compares! |
| **3** | **0.9 / 1** | **Clicked!** **(a)** Browser — exact! **(c)** Readable by anyone (Base64URL is NOT encryption), so never put secrets in it — exact! **(b) Tiny sharp polish:** Fastify does NOT rebuild the JWT from database data — it takes **`part1 + "." + part2` from the token Alice just sent**, recomputes **ONLY Part 3 (the HMAC-SHA256 signature)** using `SERVER_JWT_SECRET`, and compares that expected signature to `part3`. Because Alice edited `part2` without knowing `SERVER_JWT_SECRET`, the two signatures don't match -> `401 Unauthorized`! |
