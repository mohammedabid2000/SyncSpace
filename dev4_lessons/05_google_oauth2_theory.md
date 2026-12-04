# Task 5: Google OAuth 2.0 (Theory)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> **`[YOU ARE HERE] Task 5: Google OAuth 2.0`** -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **Points This Task Earns:** **`Remote Authentication with OAuth 2.0` — 1 Bonus Point!** (`ft_transcendence.pdf` Section IV.3, p. 14)  
> **Best Part:** Zero new npm packages (uses Node 22's built-in `fetch()` + `node:crypto`), plugs straight into **Yasser's existing *"Continue with Google"* button**, and ties together **EVERY single smart design choice** you made in Tasks 1, 2, and 3!  
> **Reading Time:** ~15–20 minutes + **5-question quiz** at the bottom!

---

## Acronym & Keyword Pocket Guide (100% Spelled Out!)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **OAuth 2.0** | **O**pen **Auth**orization (version 2.0, **RFC 6749**) | Standard protocol letting users sign into SyncSpace using Google **without ever giving SyncSpace their Google password**. |
| **OIDC** | **O**pen**ID** **C**onnect | Tiny identity layer on top of OAuth 2.0 that adds `"scope=openid email profile"` so Google tells us who the user is (email, name, unique Google ID). |
| **Client ID** | *(Public App Identifier)* | SyncSpace's public registration ID from Google Cloud Console — safe to put in the browser redirect URL. |
| **Client Secret** | *(Private App Password)* | SyncSpace's secret password from Google Cloud Console — **NEVER sent to browsers**, ONLY used server-to-server (moves into **Vault** in Task 6!). |
| **Redirect URI** | **U**niform **R**esource **I**dentifier (Callback URL) | The exact pre-approved URL where Google is allowed to send the user back (e.g. `http://localhost:4000/auth/google/callback` locally, or `https://localhost:8443/api/auth/google/callback` behind Nginx!). |
| **Scope** | *(Requested Permissions)* | What data SyncSpace asks Google to share (`openid email profile` — ONLY basic identity, NEVER Alice's Gmail inbox or Drive!). |
| **Authorization Code** | *(One-Time Ticket: `?code=4/0A...`)* | A short-lived (~60 sec), single-use ticket Google puts in the browser URL; useless on its own without SyncSpace's `Client Secret`! |
| **Front-Channel** | *(Browser Redirects)* | Data traveling through Alice's Chrome address bar (`302 Found` redirects) — visible in browser history & logs! |
| **Back-Channel** | *(Server-to-Server HTTPS)* | Direct hidden HTTPS call from YOUR `syncspace-auth` container straight to Google's servers via `fetch()` — browser NEVER sees it! |
| **`state` + CSRF** | **C**ross-**S**ite **R**equest **F**orgery protection | Random 32-byte nonce saved in a short `HttpOnly` cookie and verified on callback to stop **Login CSRF**! |
| **`HTTP 302`** | `302 Found` (Temporary Redirect) | Tells Chrome: *"Go open the URL in the `Location:` header right now!"* (You saw this in `webserv`!) |

---

## Step 1 — Why OAuth 2.0 Exists (And the "Embassy Sealed Envelope" Analogy!)

Back in 2005, before OAuth existed, websites literally popped up a form saying: *"Enter your Gmail address AND your Gmail password so we can sign you in!"* — **total security disaster!** If that small website got hacked, attackers stole your entire Google account.

**Real-Life Analogy — The Embassy Sealed Envelope:**
1. Alice clicks **"Continue with Google"** on SyncSpace. SyncSpace NEVER asks for her Google password!
2. SyncSpace sends Alice to **Google's Embassy (`accounts.google.com`)** with a note saying: *"SyncSpace (`Client ID`) only wants to know Alice's email & name (`openid email profile`)."*
3. Alice logs in directly with Google (behind Google's own security & 2FA) and clicks **"Allow"**.
4. Google hands Alice a **60-second one-time ticket (`?code=...`)** and sends her back to SyncSpace's front door (`/auth/google/callback`).
5. **Behind closed doors (Back-Channel!)**, SyncSpace's server phones Google directly (`POST oauth2.googleapis.com/token`), reads out Alice's ticket **`code`** PLUS SyncSpace's secret password **`Client Secret`**.
6. Google confirms: *"Ticket verified! This is Google User `#1098234`, verified email `alice@gmail.com`!"*
7. SyncSpace creates/links Alice in PostgreSQL, issues **SyncSpace's OWN `HttpOnly` Refresh Cookie**, and redirects Alice straight into **`/home`**!

---

## Step 2 — Watch the Full 4-Step OAuth 2.0 Dance (Memorize This Map!)

```mermaid
flowchart TD
    S1["STEP 1 (Front-Channel): Alice clicks 'Continue with Google'\nBrowser opens GET /auth/google\nAuth generates random 32-byte 'state'\nSets HttpOnly cookie 'oauth_state' (5 min, SameSite=Lax)\nReplies 302 Redirect -> accounts.google.com?...&client_id=...&state=..."]

    S2["STEP 2 (Front-Channel): Alice clicks 'Allow' on Google\nGoogle redirects Chrome to:\nGET /auth/google/callback?code=ONE_TIME_CODE&state=ABC\nAuth checks: query.state === cookie.oauth_state (timingSafeEqual!)\nDeletes oauth_state cookie immediately!"]

    S3["STEP 3 (Back-Channel — Server-to-Server via Node fetch!)\nAuth container -> POST https://oauth2.googleapis.com/token\n(sends code + CLIENT_ID + CLIENT_SECRET + redirect_uri)\nGoogle returns google_access_token\nAuth -> GET https://openidconnect.googleapis.com/v1/userinfo\nGoogle returns { sub: googleId, email, email_verified, name }"]

    S4["STEP 4 (Account Linking + SyncSpace Session!)\n1. Check auth.oauth_accounts by (google, googleId)\n2. Else if email_verified === true, link to existing auth.users by email\n3. Else INSERT new user in auth.users (password_hash = NULL!) + auth.oauth_accounts\n4. Reuse Task 3's issueRefreshSession() -> Set SyncSpace HttpOnly Refresh Cookie!\n5. Reply 302 Redirect -> https://localhost:8443/home (ZERO tokens in URL!)"]

    S1 --> S2 --> S3 --> S4
```

### Why Use BOTH Front-Channel AND Back-Channel? (Why Not Send the Token in Step 2?)
Imagine Google skipped Step 3 and put `access_token` directly in the browser URL (`?access_token=SECRET`):
- Browser URLs are saved in **Chrome History**, printed in **Nginx access logs** (Dev 5's Kibana!), leaked in HTTP `Referer` headers, and visible to browser extensions!
- Instead, the Front-Channel ONLY carries the useless one-time **`code`**. Even if a hacker steals `?code=XYZ` from Alice's browser history, **they cannot exchange it without SyncSpace's `GOOGLE_CLIENT_SECRET`**, which NEVER leaves your server container!

### Why Redirect to `/home` With a Refresh Cookie (NEVER `?accessToken=...` in URL!)?
Look at Step 4: after Google confirms Alice's identity, we do **NOT** redirect to `/home?token=eyJhbGci...` (leaks her JWT into Chrome History & Nginx logs!).
Instead:
1. Your callback calls **`await issueRefreshSession(fastify, reply, user.id)`** (your exact helper from Task 3!) -> attaches Alice's **SyncSpace `HttpOnly` Refresh Cookie** right on the `302` redirect!
2. Chrome lands on `/home` -> Yasser's React app runs its normal startup **`POST /api/auth/refresh`** -> Chrome auto-sends the `HttpOnly` cookie -> React gets Alice's fresh 15-min Access JWT directly in JS RAM! **Zero tokens ever touch a URL!**

---

## Step 3 — Hacker Attack #1: Login CSRF (Why the `state` Cookie Is Mandatory!)

> **🏆 EVALUATOR FAVORITE!** Almost every beginner skips `state` or writes it without understanding *what* it stops. Tell this story during your 42 defense and watch the evaluator smile!

**Watch Hacker Eve Pull Off a Login CSRF Attack (WITHOUT `state`):**

```mermaid
flowchart LR
    E1["1. Hacker Eve starts Google OAuth\non HER OWN laptop & logs into EVE'S Google"] --> E2["2. Google redirects Eve to:\n/auth/google/callback?code=EVE_CODE\nEve STOPS her browser before sending it!"]
    E2 --> E3["3. Eve sends that exact link to Victim Alice\n('Hey Alice, check out this cool SyncSpace room!')"]
    E3 --> E4["4. Alice clicks the link!\nWITHOUT state: SyncSpace accepts EVE_CODE\nand silently logs Alice into EVE'S SyncSpace account!\nEverything Alice chats/watches goes into EVE'S account!"]
```

**Now Watch Our `state` Cookie Kill Eve's Attack Dead:**
1. In Step 1, **ONLY** when *Alice's own browser* starts `/auth/google`, SyncSpace generates `state = crypto.randomBytes(32).toString('base64url')` and drops it into Alice's `HttpOnly` cookie **`oauth_state`** (5-minute TTL).
2. When Eve tricks Alice into clicking `/auth/google/callback?code=EVE_CODE&state=EVE_STATE`:
   - Alice's browser has **NO `oauth_state` cookie** (or a completely different one!).
   - SyncSpace compares `query.state` vs `request.cookies.oauth_state` using constant-time **`crypto.timingSafeEqual()`** -> **MISMATCH -> `403 Forbidden`!** Eve's trap is 100% neutralized!

---

## Step 4 — Hacker Attack #2: Account Takeover via Unverified Email Linking!

Look at how we store Google links in a brand-new table inside your isolated `auth` schema: **`auth.oauth_accounts`**:
- Columns: `id` (UUID), `user_id` (FK -> `auth.users(id) ON DELETE CASCADE`), `provider` (`'google'`), `provider_user_id` (Google's permanent `sub` ID), `email`, `created_at`
- Constraint: **`UNIQUE (provider, provider_user_id)`** — one Google account can only ever link to ONE SyncSpace user!

**Look at the exact 3-step account resolution order (and the hacker trap it stops!):**

1. **First — Look up `(provider = 'google', provider_user_id = googleSub)` in `auth.oauth_accounts`:**
   - Why Google's `sub` ID first instead of `email`? Because people can change their email address later — Google's numeric `sub` ID NEVER changes!
   - Found? -> Done! Log that exact `user_id` in!
2. **Second — Not linked yet -> Check if `email` already exists in `auth.users`:**
   - **SECURITY TRAP:** What if a malicious account somewhere has an *unverified* email claiming to be `alice@gmail.com`? If we blindly linked it to Alice's existing SyncSpace account, **an attacker could hijack Alice's account!**
   - **Our Shield:** Check **`if (googleUser.email_verified !== true) return 403`**! Only link to an existing `auth.users` account when Google explicitly guarantees `email_verified === true`! Then insert the link into `auth.oauth_accounts` so next time Step 1 finds her instantly.
3. **Third — Brand-new user -> Auto-register cleanly!**
   - Generate a safe unique `username` from her email prefix / name (e.g., `alice` -> if `alice` is already taken by someone else, automatically try `alice_4821` so OAuth signup NEVER fails with a `409` crash!).
   - Check `ADMIN_BOOTSTRAP_EMAIL` (just like Task 4!).
   - Insert into `auth.users` with **`password_hash = NULL`** AND insert into `auth.oauth_accounts`!

---

## Step 5 — Mind-Blown Moment: Every Earlier Design Choice Just Snapped Together!

Look how **EVERY SINGLE TASK** you already built was secretly preparing the runway for Task 5:

| Earlier Decision You Made | Why We Built It That Way -> Pays Off RIGHT NOW in Task 5! |
| :--- | :--- |
| **Task 1 (`001_init_auth_schema.sql`)**: Left `auth.users.password_hash` **nullable** (NO `NOT NULL`) | Google-only users have `password_hash = NULL` — zero fake passwords needed! |
| **Task 1 (`docker-compose.yml`)**: Put `auth` on BOTH `database` (`internal: true`) AND **`backend`** (has internet) | Step 3's Back-Channel `fetch('https://oauth2.googleapis.com/token')` needs outbound internet via `backend`! |
| **Task 2 (`hashing.js`)**: `verifyPassword(null, typed)` runs dummy hash & returns `false` | If a hacker tries `POST /auth/login` against a Google-only user (`password_hash = NULL`), login safely returns `401` with timing protection! |
| **Task 3 (`routes/auth.js`)**: Used **`SameSite=Lax`** (NOT `Strict`) on cookies | `SameSite=Strict` breaks Google's top-level `GET` callback redirect by stripping `oauth_state`; **`SameSite=Lax`** lets the redirect carry `oauth_state` AND still blocks cross-site `POST` CSRF! |
| **Task 3 (`routes/auth.js`)**: Extracted **`issueRefreshSession()`** helper | Task 5 calls the EXACT same function — zero duplicated cookie/DB code and zero JWTs leaked in URLs! |
| **Dev 1 (Yasser's `GoogleAuthOption.jsx`)**: Already wired to `/api/auth/google` | Your `GET /auth/google` plugs straight into Yasser's existing button! |

---

## High-Level Preview: How Clean Task 5 Practice Is! (Zero New npm Packages!)

| File | Status | What Changes in Task 5 |
| :--- | :--- | :--- |
| `src/migrations/001_init_auth_schema.sql` | **[REUSED]** | Add `auth.oauth_accounts` table (`UNIQUE (provider, provider_user_id)`, `ON DELETE CASCADE`) |
| `src/config.js` | **[REUSED]** | Add `googleClientId`, `googleClientSecret`, `googleRedirectUri`, `frontendUrl` |
| `src/security/sessions.js` *(tiny shared helper)* | **[EXTRACTED from `auth.js`]** | Move `issueRefreshSession` + `getRefreshCookieOptions` into one clean shared helper so BOTH `routes/auth.js` AND `routes/oauth.js` import it cleanly! |
| `src/routes/oauth.js` | **[NEW!]** | `GET /auth/google` (sets `oauth_state` cookie + `302` to Google) & `GET /auth/google/callback` (verifies `state` with `timingSafeEqual`, back-channel `fetch()` to Google, links/creates user, sets SyncSpace refresh cookie, `302` to `/home`)! |
| `src/app.js` | **[REUSED]** | 1 line: `await fastify.register(oauthRoutes);` |
| `docker-compose.yml` & `.env` | **[REUSED]** | Pass `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `FRONTEND_URL` *(real credentials stay ONLY in gitignored `.env`, then move into **Vault** in Task 6!)* |

---

## 5 Genius Sentences to Drop in Your 42 Evaluation Defense

1. *"We implemented the OAuth 2.0 Authorization Code flow cleanly from scratch using Node 22's native `fetch()` and `node:crypto` — zero black-box Passport middleware, so we own every single security check."*
2. *"Google's `Client Secret` never touches the browser — the Front-Channel only carries a 60-second single-use `code`, which our `auth` container exchanges server-to-server over the Back-Channel."*
3. *"We prevent Login CSRF by generating a 256-bit random `state` in an `HttpOnly`, `SameSite=Lax` cookie before redirecting to Google, verifying it on callback with constant-time `crypto.timingSafeEqual()`, and deleting it immediately."*
4. *"We store Google identities in `auth.oauth_accounts` keyed by `UNIQUE(provider, provider_user_id)` (Google's permanent `sub`), and only auto-link by email when Google guarantees `email_verified === true` to prevent account takeover."*
5. *"After callback succeeds, we NEVER put an Access JWT in the redirect URL where it would leak into browser history and Nginx logs — instead we reuse `issueRefreshSession()` to set an `HttpOnly` Refresh Cookie and redirect cleanly to `/home`."*

---

## Task 5 Validation Quiz (5 Short Questions — Answer Right Below Each!)

*(Answer in your own simple words right below each question. If you scroll up, just note it honestly — once validated, we jump straight into **Task 5: Google OAuth 2.0 (Practice)** including the 3-minute Google Cloud Client ID setup!)*

1. **Front-Channel vs. Back-Channel:** Why doesn't Google just send Alice's token straight in the browser redirect URL (`?access_token=...`), and why is a stolen `?code=XYZ` useless to a hacker by itself?

answer:

2. **Login CSRF & `state`:** Describe in 2 sentences how Hacker Eve can trick Victim Alice into logging into **Eve's** SyncSpace account if we forget the `state` cookie — and how `oauth_state` stops Eve!

answer:

3. **Account Linking Security:** In `auth.oauth_accounts`, why do we look up the user by Google's permanent `sub` (`provider_user_id`) FIRST instead of `email`, AND what check MUST pass before linking to an existing `auth.users` email?

answer:

4. **Why NO Token in the Final Redirect URL?** After Google confirms Alice's identity in `/auth/google/callback`, how does Alice end up logged in on `/home` **without** putting her Access JWT inside the redirect URL (`/home?token=...`)?

answer:

5. **Connecting Tasks 1, 2, & 3 to Task 5:** Pick **TWO** of the earlier design decisions below and explain in 1 sentence each why they suddenly matter for Google OAuth:
   - `auth.users.password_hash` is nullable (`NULL`)
   - `syncspace-auth` is attached to the `backend` Docker network (not ONLY `database`)
   - Cookies use `SameSite=Lax` instead of `SameSite=Strict`

answer:
