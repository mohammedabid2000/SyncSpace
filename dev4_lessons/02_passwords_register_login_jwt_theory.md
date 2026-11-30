# Task 2: Passwords, Register, Login & JWT (Theory)

> **What This Lesson Unlocks:** The core engine of your Auth microservice — **`POST /auth/register`**, **`POST /auth/login`**, **`GET /auth/me`**, and **`POST /internal/verify`**.  
> **Why Your Teammates Are Waiting on This:** The moment Task 2 works, **Yasser (Frontend)** can wire real Sign Up & Sign In forms, and **aelbouss (Backend)** can verify real logged-in users!  
> **Reading Time:** ~15–20 minutes (6 short visual steps + real hacker stories + **6-question quiz** at the bottom — answer right inside this file!).

---

## Acronym Pocket Guide (Every Short Word Spelled Out)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **Hash** | *(not an acronym)* | A one-way cryptographic "blender": password goes in -> unreadable fingerprint comes out; **impossible** to reverse back into the password. |
| **Salt** | *(not an acronym)* | A unique random secret spice mixed into each user's password *before* blending, so two users with the same password get totally different hashes. |
| **SHA-256** | **S**ecure **H**ash **A**lgorithm (256-bit) | A super-fast hash great for files & tokens — **terrible** for passwords (hackers guess billions/sec!). |
| **Argon2id** | Argon2 (**i** + **d** hybrid) | Modern, intentionally slow & RAM-hungry password hash. **OWASP's #1 choice.** |
| **GPU** | **G**raphics **P**rocessing **U**nit | Gaming graphics card — hackers rent racks of them to crack billions of weak hashes per second. |
| **OWASP** | **O**pen **W**orldwide **A**pplication **S**ecurity **P**roject | The global security standards body (the same people who made Dev 5's ModSecurity WAF rules!). |
| **JWT** | **J**SON **W**eb **T**oken | A signed digital VIP wristband proving who you are on every HTTP request. |
| **HMAC** | **H**ash-based **M**essage **A**uthentication **C**ode | A cryptographic seal made by hashing data + a secret key (`JWT_SECRET`). Impossible to forge without the key! |
| **HS256** | **H**MAC + **S**HA-**256** | The exact signing algorithm we use for our JWT wristbands. |
| **Base64URL** | Base-64 (URL-safe alphabet) | Turns bytes into plain letters/digits (`A-Z`, `a-z`, `0-9`, `-`, `_`). **Encoding, NOT encryption** — anyone can decode it! |
| **XSS** | Cross-**S**ite **S**cripting | A hack where an attacker injects evil JavaScript into a website to steal tokens from a victim's browser. |
| **CORS** | **C**ross-**O**rigin **R**esource **S**haring | Browser security rule controlling which frontend domains (like `https://localhost:8443`) are allowed to call your API. |
| **DoS** | **D**enial **o**f **S**ervice | Freezing or crashing a server by overloading its CPU or RAM. |

---

## Step 1 — The Big Picture (Memorize This One Simple Map!)

Think of SyncSpace like an exclusive **VIP Cinema Club**, and **YOUR `services/auth`** is the **Front Desk & Wristband Printer**:

```mermaid
flowchart LR
    U["User Browser\n(Yasser's UI)"] -->|"1. POST /auth/register\n(Join the club)"| A["services/auth\n(YOU :4000)"]
    U -->|"2. POST /auth/login\n(Check password -> Get JWT)"| A
    U -->|"3. GET /auth/me\n(Show JWT -> Who am I?)"| A
    A <-->|"Save / Check User\n(Argon2id hash)"| DB["PostgreSQL\n(auth.users)"]
    U -->|"4. Create Room / Chat\n(Sends same JWT)"| BE["services/backend\n(aelbouss :3000)"]
    BE -->|"5. POST /internal/verify\n(Is this JWT real?)"| A
```

**Look how clean those 4 endpoints are:**
1. **`POST /auth/register`** — Signs a new user up: validates inputs, blends password with **Argon2id**, saves into `auth.users`, returns `201 Created`.
2. **`POST /auth/login`** — Accepts **username OR email** + password (matches Yasser's `SignIn.jsx`!), checks against `auth.users`, prints a **15-minute signed JWT wristband**, returns `200 OK`.
3. **`GET /auth/me`** — User shows their JWT wristband; our bouncer verifies it and returns their profile (powers Yasser's `Home.jsx`!).
4. **`POST /internal/verify`** — Private back-office phone line (NEVER exposed by Nginx!) so **aelbouss's Backend** can ask: *"Is this user's JWT valid, and what is their `userId` & `globalRole`?"*

---

## Step 2 — How Hackers Steal Passwords (4 Levels: Disaster -> Unbreakable!)

**Security Rule #1:** *Always design as if a hacker WILL steal a copy of your database tomorrow.*

Why? Because people reuse the exact same password on Gmail, Instagram, and their bank! When hackers steal passwords from a small website, they run bots that automatically test those `email + password` pairs on banks and Gmail (**Credential Stuffing**).

Watch the **4-Step Evolution of Password Storage**:

```mermaid
flowchart TD
    L0["Level 0: Plaintext ('Password123')\nHACKED IN: 0 seconds (RockYou 2009: 32M leaked!)"]
    L1["Level 1: Fast Hash (SHA-256 / MD5)\nHACKED IN: Seconds (Rainbow tables + GPUs = billions/sec! LinkedIn 2012!)"]
    L2["Level 2: Fast Hash + Random Salt\nHACKED IN: Minutes (Stops rainbow tables, STILL too fast on GPUs!)"]
    L3["Level 3: Argon2id (OUR CHOICE!)\nHACKED IN: Centuries! (Auto-salt + Slow + Needs 64MB RAM per guess!)"]

    L0 -->|"Add one-way hash"| L1
    L1 -->|"Add unique random salt"| L2
    L2 -->|"Make slow + memory-hard"| L3
```

### Real Hacker Stories That Proved Each Level Broken
- **Level 0 — RockYou (2009):** A social gaming company stored **32 million passwords in plaintext**. Hackers broke in using **SQL Injection** (the exact `' OR '1'='1` trick you ran in Task 1!) and dumped the entire file online. That file (`rockyou.txt`) is STILL the #1 hacker password dictionary today!
- **Level 1 — LinkedIn (2012):** LinkedIn hashed passwords with **SHA-1 and NO salt**. Two problems killed them:
  1. **Identical passwords = identical hashes** -> Hackers used pre-computed lookup dictionaries (**Rainbow Tables**) to reverse millions of accounts instantly!
  2. **SHA-1 / SHA-256 are built for SPEED!** A single gaming **GPU** computes **billions of SHA-256 hashes per second**, ripping through `rockyou.txt` in under 1 second!
- **Level 2 — Salted SHA-256:** Adding a random **salt** per user (`SHA256("x7Kp2Q" + "Password123")`) kills rainbow tables and makes identical passwords produce totally different hashes — **BUT** a GPU can still brute-force one user at billions of guesses/second!
- **Level 3 — Argon2id (What WE Build!):**
  1. **Auto-Salts:** Automatically generates a fresh random salt for every single password.
  2. **Slow on Purpose:** Takes ~50 milliseconds per hash — invisible to a human logging in, **brutal** to a hacker testing 1 billion guesses!
  3. **Memory-Hard (~64 MB RAM per hash):** Gaming GPUs have 10,000 tiny cores, but tiny RAM per core! Forcing each hash to use 64 MB of RAM **destroys GPU cracking speed** (dropping billions/sec down to a few hundred/sec!).

### Look Inside One Argon2id Hash (Why We Only Need ONE Database Column!)

```text
$argon2id$v=19$m=65536,t=3,p=4$c2FsdHNhbHRzYWx0$RdescudvJCsgt3ub+b+dWRWJTmaaJObG
 └──┬───┘ └─┬─┘ └──────┬──────┘ └──────┬───────┘ └────────────┬─────────────┘
  algo     ver   cost settings      THE SALT           THE ACTUAL HASH
               (64MB RAM, 3 loops)  (stored right inside!)
```

**Cool C-Brain Insight:** You do **NOT** need a separate `salt` column in PostgreSQL! Argon2id packs the algorithm, cost settings, **and random salt** straight into the string! When Alice logs in later, `argon2.verify(storedHash, typedPassword)` extracts Alice's salt from `storedHash`, blends `typedPassword` with that exact salt, and checks if the two fingerprints match!

> **Link to Task 1 (Event Loop!):** *"Wait — if Argon2id takes 50ms, won't it freeze Node.js's single main thread?!"*  
> **NO!** The `argon2` C++ addon offloads the heavy math onto Node's **background worker thread pool** (`libuv`) and returns a **Promise**. Because we write `await argon2.hash(password)`, your main Event Loop stays 100% free serving other users while the background thread hashes!

---

## Step 3 — Why Frontend Validation Is NEVER Enough (The `curl` Bypass!)

Yasser's `SignUp.jsx` already checks email format and `password.length >= 8`. **So why MUST we validate again in Fastify?**

Because **frontend validation is only a polite sign on an unlocked door** (great for user experience, ZERO security)! A hacker ignores Yasser's React webpage completely and fires raw HTTP straight at your server using `curl`:

```bash
curl -X POST http://localhost:4000/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username": "", "email": "not-an-email", "password": "1", "global_role": "ADMIN"}'
```

Our Fastify **JSON Schema (Stage 1 of the pipeline from Task 1)** blocks this *before* our code runs:
- **`username`:** 3–32 characters, only letters, numbers, `_` (blocks `<script>` XSS junk & huge strings).
- **`email`:** Valid email format, max 255 chars — AND we normalize it to **lowercase** (`Alice@Mail.com` -> `alice@mail.com`) so the same person can't create duplicate accounts with capital letters!
- **`password`:** **Min 8 AND Max 128 characters!**
  - **Why a MAXIMUM length?!** **Hacker Story (Argon2 CPU/RAM DoS!):** Without a max length, a hacker sends a **10 Megabyte "password"** to `POST /auth/login` 50 times in a row -> Argon2 burns massive CPU/RAM hashing 500 MB of garbage and crashes your container! Capping at 128 chars kills this attack instantly!
- **`additionalProperties: false`:** Loudly rejects `"global_role": "ADMIN"` with **`400 Bad Request`** (kills Mass Assignment!).

---

## Step 4 — Login Traps: User Enumeration & The Stopwatch Hack!

### Trap #1 — Talking Too Much ("User Enumeration")
Imagine a naive login route says:
- User not found -> `"No account exists with that email"`
- Wrong password -> `"Incorrect password"`

**Hacker Attack:** A hacker feeds 500,000 leaked emails into your login endpoint. Your own server politely tells them which people have SyncSpace accounts — handing them a verified target list for phishing & password attacks!

**The Fix:** Return the **EXACT same response** for BOTH cases:
```json
HTTP/1.1 401 Unauthorized
{ "error": "Invalid credentials" }
```

### Trap #2 — The Stopwatch Attack (Timing Attack!)
Even with identical error messages, a clever hacker pulls out a **stopwatch**:
- Fake email (`nobody@x.com`) -> DB says "not found" -> server skips Argon2 -> replies in **`2 ms`**!
- Real email (`alice@x.com`) -> DB finds Alice -> server runs Argon2 verify -> replies in **`60 ms`**!

The hacker doesn't even read your error message — they just look at the clock (`2 ms` vs `60 ms`) and STILL know `alice@x.com` exists!

**The 3-Line Fix:** When a user is NOT found in PostgreSQL, we STILL run `await argon2.verify(DUMMY_HASH, password)` before returning `401`! Now **BOTH** paths take `~60 ms` — the stopwatch is completely blind!

---

## Step 5 — JWT: The Signed VIP Wristband (How Stateless Auth Works!)

Remember your C++98 **`webserv`**: **HTTP has total amnesia (it is stateless)!** Every HTTP request arrives alone. Once Alice logs in, how does SyncSpace know the *next* request 3 seconds later is still Alice without forcing her to send her password 500 times a day?

**Real-Life Analogy — The Music Festival Wristband:**
1. At the entrance (`POST /auth/login`), security checks your ID **once** (Argon2 password check).
2. Security snaps a **holographic wristband** onto your wrist (**JWT**).
3. Inside the festival (`GET /auth/me`, creating rooms, chatting), every bartender just checks the **hologram** in 0.01ms — no need to re-check your passport!

### X-Ray of a Real JWT (3 Parts Separated by Dots `.`)

```text
HEADER (How it's signed)       PAYLOAD (Who you are)              SIGNATURE (Unforgeable Seal!)
eyJhbGciOiJIUzI1NiJ9     .     eyJzdWIiOiI1NTBlLi4uIiwicm9sZSI6   .   4Hb2kq9x_aLm7...
        │                                    │                                │
   Base64URL decoded:                 Base64URL decoded:              HMAC-SHA256(
   { "alg": "HS256",                  { "sub": "550e-uuid-...",         Header + "." + Payload,
     "typ": "JWT" }                     "username": "alice",            JWT_SECRET
                                        "role": "USER",               )
                                        "iat": 1764400000,
                                        "exp": 1764400900 }
```

> **GOLDEN RULE TO MEMORIZE FOR 42 EVALUATION:**  
> **A JWT is SIGNED — NOT ENCRYPTED!**  
> Anyone in the world can Base64-decode the Header and Payload (so **NEVER** put passwords or secrets inside a JWT!).  
> **Security comes 100% from Part 3 (the Signature):** if Alice changes `"role": "USER"` to `"role": "ADMIN"`, the signature no longer matches `HMAC-SHA256(newHeader.newPayload, JWT_SECRET)` — and because Alice doesn't know `JWT_SECRET`, she **cannot** forge a valid hologram! Our server catches it immediately and returns **`401 Unauthorized`**!

### Two Famous Real-World JWT Hacks (And Why We're Immune!)
1. **The `"alg": "none"` Hack (2015):** Hackers edited the JWT header to `{"alg": "none"}` and deleted the signature completely — buggy old libraries saw `"none"`, skipped checking the signature, and gave instant **ADMIN** access!  
   - **Our Defense:** `@fastify/jwt` enforces `algorithms: ['HS256']` and automatically rejects `"none"`.
2. **Weak Secret Brute-Force:** If `JWT_SECRET` is `"mysecret123"`, a hacker takes ONE valid JWT offline to their GPU and cracks `"mysecret123"` in seconds — then prints fake **ADMIN** wristbands forever!  
   - **Our Defense:** Long cryptographically random 256-bit secret (`openssl rand -hex 32`), kept out of Git (and moving into **HashiCorp Vault** in Task 6!).

### Why Our JWT Expires After ONLY 15 Minutes!
Because JWTs are **stateless** (verified by pure math, zero database lookup!), **you CANNOT "cancel" a JWT once you hand it out!**
- If a hacker steals a **30-day JWT**, they own that account for 30 straight days and you can't stop them!
- If a hacker steals a **15-minute JWT**, the damage window dies automatically in 15 minutes!
- *"Wait — won't real users get kicked out every 15 minutes?"* **Nope!** In **Task 3**, we add a long-lived **Refresh Cookie** (stored in PostgreSQL so it CAN be revoked on logout!) that silently prints a fresh 15-minute wristband in the background!

---

## Step 6 — How the Wristband Travels & Gets Checked (`authenticate` Bouncer)

After login, Yasser's Frontend sends your JWT inside the standard HTTP `Authorization` header on every protected call:
```http
GET /auth/me HTTP/1.1
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
```
*(Why keep Access JWTs in JS memory instead of `localStorage`? Because if an **XSS** attacker injects malicious JS into the page, `localStorage` is wide open to read!)*

Inside Fastify, our reusable **`authenticate` `preHandler` Hook (Stage 2 from Task 1)** guards any protected route in 1 line:

```mermaid
flowchart LR
    REQ["Incoming Request\nGET /auth/me\nAuthorization: Bearer JWT"] --> HOOK["Stage 2: fastify.authenticate\n(preHandler Bouncer)"]
    HOOK -->|"Missing / Expired /\nTampered Signature"| R401["401 Unauthorized\nSTOP! Handler never runs!"]
    HOOK -->|"Valid HS256 Signature!\nSets request.user = payload"| HANDLER["Stage 3: Route Handler\nReads request.user.sub\nQueries auth.users"]
    HANDLER --> R200["Stage 4: Serializer\n200 OK (strips password_hash!)"]
```

**Why this design is SO clean:** We write `fastify.authenticate` **ONCE**, attach it via `fastify.decorate('authenticate', ...)` (just like `fastify.db`!), and protect `/auth/me`, Admin RBAC routes (Task 4), and Room RBAC routes (Task 4) with a single line: `preHandler: [fastify.authenticate]`!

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

**Live Hack Labs Waiting for You in Task 2 Practice:**
- **Lab A:** Register two users with the **exact same password** -> inspect PostgreSQL (`psql`) and watch Argon2id produce two completely different `$argon2id$...` hashes!
- **Lab B (Hack Your Own JWT!):** Decode your real JWT, manually change `"role": "USER"` -> `"role": "ADMIN"`, send it to `GET /auth/me`, and watch your server catch the forged signature with **`401 Unauthorized`**!
- **Lab C:** Test login with a fake username vs. a wrong password -> verify identical `401 {"error": "Invalid credentials"}` AND similar response timing!

---

## Task 2 Validation Quiz (6 Short Questions — Answer Right Below Each!)

*(Answer in your own simple words right below each question. As always, if you scroll up, just write honestly that you scrolled up!)*

1. **The 4 Password Levels:** Suppose hackers steal a copy of a database's `users` table. Briefly explain why **(a)** plaintext is catastrophic, **(b)** unsalted SHA-256 is still easily broken, and **(c)** what **two** superpowers Argon2id has that stop GPU cracking and rainbow tables.

answer:
a: if passwords are leaked from my database, they are in a golden dish! for hackers and non hackers! they have plain text ready to be used.
b: hackers can crack billions in one second (I did not really understand cracking what, a hash is one way, what will the hacker brute force to create or discover? the hashing key? or just finding a way back? How and what I am still confused), I understand also that two users having the same password will have the same hash without salt,
c: I really need to understand I do not want to tell what I memorize. saying words like slow and 60ms without understand is not how I work

2. **Same Password, Random Salt:** Alice and Bob both register with `"MySecret123"`. Will their `password_hash` values in `auth.users` match? And if Argon2id uses a random salt every time, how does `POST /auth/login` know which salt to use when Alice logs in tomorrow?

answer:
They will match only if we do not have salt on them
salt is made of the username and user id I think that is how still my rout knows, it recreates the salt everytime


3. **Login Security (2 Attacks):** Why is returning `"Email not found"` vs `"Wrong password"` dangerous? What should we return instead, AND what 3-line trick stops a hacker from using a **stopwatch** to tell real users from fake users?

answer:
we simply say wrong credintials always, and we always send a request to argon2id to verify the password even if the email is not correct.
this way the hacker cannot know if an email exist or not even through time!

4. **The Forged Wristband (JWT):** Alice decodes her JWT, edits `"role": "USER"` to `"role": "ADMIN"`, and sends it to `GET /auth/me`. **(a)** Can Alice read what's inside her JWT? **(b)** What happens when she sends the edited JWT, and *why*? **(c)** Because of `(a)`, what should we NEVER store inside a JWT?

answer:
a: She can read it. (But where is it stored? Is the JWT stored in her browser or what? you said in js memory! you mean frontend js memory or my fastify memory?)
b: I have the valid JWT I compare it with hers and say that it is wrong. (But where is mine and where is hers?)
c: This question made me certain that I understand nothing at all

5. **15-Minute Expiry:** Why do we make Access JWTs expire in **15 minutes** instead of **30 days**? *(Use the concept of **stateless** in your explanation!)*

answer:
if a hacker found a valid JWT he will be using it to access our system the whole month. at least with 15min we minimize the window.
stateless means that something is not to be stored forever statefully in a database.

6. **Double Validation & DoS:** Yasser's React signup page already rejects passwords shorter than 8 characters. Why must our Fastify backend validate password length again — AND why do we also enforce a **maximum** password length (128 characters)?

answer:
because a hacker would bypass the frontend using curl and write what he wants.
a hacker would send me dozens of 1mb long passwords or longer, and make my argon2id run over them for decades. my server falls with DoS
