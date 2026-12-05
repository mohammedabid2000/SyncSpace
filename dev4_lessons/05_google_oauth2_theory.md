# Task 5: Google OAuth 2.0 (Theory — Slow-Motion Packet-by-Packet Edition)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> **`[YOU ARE HERE] Task 5: Google OAuth 2.0`** -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **How This Lesson Works (Built for Your `webserv` Brain!):**
> 1. **First:** We walk **slowly, one single HTTP packet at a time**, from the exact millisecond Alice clicks *"Continue with Google"* until she lands logged in on `/home` — showing **every exact URL, header, cookie, generated secret, JSON body, and SQL query**!
> 2. **Second:** Once you can see EVERY gear turning, we unleash **2 real hackers** against this exact flow so you feel *why* each defense exists!
> 3. **Third:** We honestly list **3 known vulnerabilities we are NOT fixing yet** (2 waiting for Tasks 6 & 7, and 1 time trade-off called **PKCE**) — so you sound like a senior security architect during 42 defense!

---

## Acronym Pocket Guide (100% Spelled Out)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **OAuth 2.0** | **O**pen **Auth**orization (v2.0) | Protocol letting Alice sign into SyncSpace with Google **without ever typing her Google password into SyncSpace**. |
| **OIDC** | **O**pen**ID** **C**onnect | Small add-on to OAuth 2.0 (`scope=openid email profile`) that lets Google return Alice's identity JSON (`sub`, `email`, `name`). |
| **Client ID** | *(SyncSpace's public Google App ID)* | Public string Google Cloud gives you (e.g. `12345.apps.googleusercontent.com`). Safe in browser URLs. |
| **Client Secret** | *(SyncSpace's private Google App Password)* | Secret string Google Cloud gives you (e.g. `GOCSPX-9xKp...`). **NEVER leaves your server container!** |
| **Redirect URI** | **U**niform **R**esource **I**dentifier (Callback URL) | The exact return address you whitelist in Google Cloud (e.g. `http://localhost:4000/auth/google/callback` locally, or `https://localhost:8443/api/auth/google/callback` behind Nginx). |
| **HTTP 302** | `302 Found` (Redirect) | HTTP response telling Chrome: *"Immediately open the URL in the `Location:` header!"* |
| **`code`** | Authorization Code | A random, **60-second, one-time ticket** Google hands Alice in the URL (`?code=4/0Af...`). Useless without your `Client Secret`! |
| **`state`** | Random CSRF Nonce | A random 32-byte string YOU create in Hop 1 and check in Hop 3 so a hacker can't hijack the callback. |
| **CSRF** | **C**ross-**S**ite **R**equest **F**orgery | Tricking a victim's browser into firing a request the victim didn't initiate. |
| **PKCE** | **P**roof **K**ey for **C**ode **E**xchange | Extra OAuth 2.1 defense locking `code` to a hashed `code_verifier` (explained in Part 3!). |

---

## Before Hop 1: The 4 Players & The 2 Roads

Before tracing any packets, lock these **4 Players** and **2 Roads** into your head:

```mermaid
flowchart LR
    subgraph ROAD1["ROAD 1: PUBLIC BROWSER REDIRECTS (Visible in Chrome URL Bar!)"]
        C["1. Alice's Chrome Browser\n(Yasser's React App)"]
    end

    subgraph ROAD2["ROAD 2: PRIVATE SERVER-TO-SERVER (Hidden Inside Docker!)"]
        A["2. YOUR syncspace-auth\n(Fastify :4000)"]
        DB["3. YOUR PostgreSQL\n(auth.users, auth.oauth_accounts,\nauth.refresh_tokens)"]
    end

    G["4. Google's Servers\n- accounts.google.com (Login Page)\n- oauth2.googleapis.com (Token API)\n- openidconnect.googleapis.com (UserInfo API)"]

    C <-->|"Public HTTP 302 Redirects\n(NEVER carries Client Secret or JWT!)"| A
    C <-->|"Alice types her Google password\nONLY here on Google!"| G
    A <-->|"Private HTTPS fetch() calls\n(Carries Client Secret + code!)"| G
    A <-->|"SQL queries ($1)"| DB
```

### One-Time Setup Before Anyone Clicks (Google Cloud Console)
Before Task 5 Practice runs, you register SyncSpace once in Google Cloud Console (free, takes 3 minutes). Google gives you **2 values** and you tell Google **1 return address**:
- **`GOOGLE_CLIENT_ID`** = `"123456789-abc.apps.googleusercontent.com"` *(public ID)*
- **`GOOGLE_CLIENT_SECRET`** = `"GOCSPX-super-secret-password"` *(private password — stays ONLY on your server!)*
- **`GOOGLE_REDIRECT_URI`** = `"http://localhost:4000/auth/google/callback"` *(whitelisted return address — Google refuses to redirect anywhere else!)*

---

## PART 1 — Slow-Motion Trace: From Clicking the Google Button to Landing on `/home`!

Forget buzzwords! Read this like you are watching Wireshark / your C++ `webserv` terminal print **every single HTTP request, response, cookie, and SQL query** one by one!

---

### HOP 1 — Alice Clicks *"Continue with Google"* (`Chrome` → `YOUR Fastify`)

```mermaid
flowchart LR
    C["Alice's Chrome\nClicks 'Continue with Google'"] -->|"1a. GET /auth/google"| A["YOUR Fastify :4000\nGenerates random state = 'k9Xp2...'\nSets cookie: oauth_state='k9Xp2...'"]
    A -->|"1b. HTTP 302 Redirect\nLocation: accounts.google.com?...&state=k9Xp2..."| C
```

- **What Chrome sends to YOUR Fastify:**
  ```http
  GET /auth/google HTTP/1.1
  Host: localhost:4000
  ```
- **What YOUR Fastify generates:**
  - `const state = crypto.randomBytes(32).toString('base64url');` -> e.g. **`"k9Xp2mQ7..."`**
- **What YOUR Fastify stores (ONLY in Chrome's Cookie Jar, NOT in PostgreSQL!):**
  - Attaches a 5-minute `HttpOnly`, `SameSite=Lax` cookie called **`oauth_state`** containing `"k9Xp2mQ7..."`.
- **Exact HTTP response YOUR Fastify sends back to Chrome:**
  ```http
  HTTP/1.1 302 Found
  Set-Cookie: oauth_state=k9Xp2mQ7...; HttpOnly; SameSite=Lax; Max-Age=300; Path=/
  Location: https://accounts.google.com/o/oauth2/v2/auth?client_id=123456789-abc&redirect_uri=http://localhost:4000/auth/google/callback&response_type=code&scope=openid%20email%20profile&state=k9Xp2mQ7...
  ```
- **Look at every parameter inside that `Location:` URL:**
  - `client_id=...` -> tells Google *"SyncSpace sent this person!"*
  - `redirect_uri=...` -> tells Google *"Send Alice back to this exact URL when she finishes!"*
  - `response_type=code` -> tells Google *"Give Alice a 60-second one-time ticket (`code`), NOT a raw token!"*
  - `scope=openid email profile` -> tells Google *"ONLY ask Alice for her Google ID, email, and name — nothing else!"*
  - `state=k9Xp2mQ7...` -> tells Google *"Please echo this exact random string back to me in Hop 3!"*

---

### HOP 2 — Chrome Visits Google & Alice Clicks "Allow" (`Chrome` ↔ `Google`)

```mermaid
flowchart LR
    C["Alice's Chrome\n(Has cookie: oauth_state=k9Xp2...)"] -->|"2a. Opens accounts.google.com\nAlice logs into Google & clicks Allow"| G["Google Auth Server\nVerifies Alice's Google login\nGenerates 60-sec ticket: code='4/0AfJoh...'"]
    G -->|"2b. HTTP 302 Redirect\nLocation: localhost:4000/auth/google/callback\n?code=4/0AfJoh...&state=k9Xp2..."| C
```

- **Important:** Your `services/auth` container is **100% asleep** during Hop 2! Alice talks ONLY to Google. SyncSpace NEVER touches her Google password.
- Google checks that `redirect_uri` matches the whitelist you saved in Google Cloud Console, generates a random 60-second single-use ticket **`code = "4/0AfJoh..."`**, and sends Chrome a `302` back to your callback URL with BOTH `code` AND the exact `state` you gave it!

---

### HOP 3 — Chrome Returns to YOUR Callback & You Verify `state` (`Chrome` → `YOUR Fastify`)

```mermaid
flowchart LR
    C["Alice's Chrome"] -->|"3a. GET /auth/google/callback\n?code=4/0AfJoh...&state=k9Xp2...\nCookie: oauth_state=k9Xp2..."| A["YOUR Fastify :4000\n1. Compare query.state vs cookie.oauth_state\n   (using crypto.timingSafeEqual!)\n2. Delete oauth_state cookie immediately!"]
    A -->|"Mismatch / Missing"| E403["403 Forbidden — STOP!"]
    A -->|"EXACT MATCH!"| NEXT["Proceed to Hop 4 (Back-Channel!)"]
```

- **Exact HTTP request Chrome automatically sends to YOUR Fastify:**
  ```http
  GET /auth/google/callback?code=4/0AfJoh...&state=k9Xp2mQ7... HTTP/1.1
  Host: localhost:4000
  Cookie: oauth_state=k9Xp2mQ7...
  ```
  *(Notice WHY we used **`SameSite=Lax`** in Task 3! Because this is a top-level `GET` redirect from `google.com` -> `localhost`, `SameSite=Lax` allows Chrome to attach `Cookie: oauth_state=...`! `SameSite=Strict` would have stripped it and crashed login!)*
- **What YOUR Fastify checks right now:**
  1. Did Google send `?error=access_denied` (Alice clicked "Cancel")? -> Redirect back to `/signin`.
  2. Do BOTH `request.query.state` AND `request.cookies.oauth_state` exist AND match byte-for-byte via `crypto.timingSafeEqual()`?
     - If **NO** -> immediately clear cookie and return **`403 Forbidden`**!
     - If **YES** -> delete `oauth_state` cookie right away (one-time use!) and move to Hop 4!

---

### HOP 4 — Secret Back-Channel Call #1: Trade `code` for Google's Access Token (`YOUR Fastify` ↔ `Google`)

> **Important Mental Picture:** Alice's browser is **still waiting** for the HTTP response to Hop 3's `GET /auth/google/callback`! While Alice sees a brief loading spinner (for ~200 ms), YOUR Fastify container reaches out directly to Google over the internet (through Docker's **`backend`** network!) using Node 22's built-in `fetch()`!

```mermaid
flowchart LR
    A["YOUR syncspace-auth\n(Inside Docker backend network)"] -->|"4a. POST https://oauth2.googleapis.com/token\nBody: code + CLIENT_ID + CLIENT_SECRET + redirect_uri"| G["Google Token Server\nVerifies code + CLIENT_SECRET\nBurns one-time code!"]
    G -->|"4b. 200 OK JSON:\n{ access_token: 'ya29.a0Af...', token_type: 'Bearer' }"| A
```

- **What YOUR Fastify sends (server-to-server — Chrome NEVER sees this!):**
  ```http
  POST /token HTTP/1.1
  Host: oauth2.googleapis.com
  Content-Type: application/x-www-form-urlencoded

  code=4/0AfJoh...&client_id=123456789-abc&client_secret=GOCSPX-super-secret&redirect_uri=http://localhost:4000/auth/google/callback&grant_type=authorization_code
  ```
- **What Google sends back to YOUR Fastify:**
  ```json
  {
    "access_token": "ya29.a0Af...",
    "expires_in": 3599,
    "token_type": "Bearer"
  }
  ```
- **CRITICAL DISTINCTION:** `"ya29.a0Af..."` is **GOOGLE's token** — NOT a SyncSpace JWT! We ONLY use it for the next 100 milliseconds in Hop 5, and we **NEVER** store it or send it to Alice's browser!

---

### HOP 5 — Secret Back-Channel Call #2: Ask Google *"Who Is This Person?"* (`YOUR Fastify` ↔ `Google`)

```mermaid
flowchart LR
    A["YOUR syncspace-auth"] -->|"5a. GET https://openidconnect.googleapis.com/v1/userinfo\nHeader: Authorization: Bearer ya29.a0Af..."| G["Google UserInfo API"]
    G -->|"5b. 200 OK JSON:\n{ sub: '10987654321', email: 'alice@gmail.com',\n  email_verified: true, name: 'Alice Smith' }"| A
```

- **Exact JSON Google hands YOUR Fastify:**
  ```json
  {
    "sub": "109876543210987654321",
    "email": "alice@gmail.com",
    "email_verified": true,
    "name": "Alice Smith"
  }
  ```
- **What YOUR Fastify checks:**
  - Is `email_verified === true` AND `sub` AND `email` present? If NOT -> reject with **`403 Forbidden`**!
  - Now we **throw away** Google's `ya29.a0Af...` token — we have Google's verified truth!

---

### HOP 6 — PostgreSQL Account Lookup/Creation & Minting SyncSpace's Session (`YOUR Fastify` ↔ `PostgreSQL`)

Now we turn Google's identity (`sub: "10987654321"`, `email: "alice@gmail.com"`, `name: "Alice Smith"`) into a **real SyncSpace user ID (`auth.users.id`)** using **3 clear SQL checks in order**:

```mermaid
flowchart TD
    START["Got verified Google user:\ngoogleSub='10987654321', email='alice@gmail.com'"] --> Q1["SQL #1: SELECT user_id FROM auth.oauth_accounts\nWHERE provider = 'google' AND provider_user_id = $1"]
    Q1 -->|"FOUND! Returning Google user!"| SESS["We have userId!"]
    Q1 -->|"NOT FOUND (First time with Google)"| Q2["SQL #2: SELECT id FROM auth.users\nWHERE email = $1 (lowercased)"]
    Q2 -->|"FOUND! Alice already registered\nwith password earlier!"| LINK["SQL #2b: INSERT INTO auth.oauth_accounts\n(user_id, 'google', googleSub, email)\nLinks Google to her existing account!"]
    LINK --> SESS
    Q2 -->|"NOT FOUND! Brand-new user!"| CREATE["SQL #3: Auto-create account!\n1. Pick unique username ('alice' or 'alice_4821')\n2. INSERT INTO auth.users (..., password_hash = NULL)\n3. INSERT INTO auth.oauth_accounts (user_id, 'google', ...)"]
    CREATE --> SESS
    SESS --> COOK["REUSE Task 3: issueRefreshSession(fastify, reply, userId)!\n-> Saves SHA-256(SyncSpace refresh token) in auth.refresh_tokens\n-> Sets HttpOnly Cookie: refresh_token=RAW_TOKEN\n-> Replies 302 Redirect to https://localhost:8443/home !"]
```

**Look at what gets stored in PostgreSQL:**
1. **`auth.users`**: Alice's SyncSpace row (`id` UUID, `username`, `email`, `password_hash = NULL` if Google-only, `display_name`, `global_role`).
2. **`auth.oauth_accounts`**: One link row (`user_id` -> Alice's UUID, `provider = 'google'`, `provider_user_id = '10987654321'`, `email = 'alice@gmail.com'`).
3. **`auth.refresh_tokens`**: Alice's brand-new SyncSpace 7-day refresh session hash (via Task 3's `issueRefreshSession()`!).

---

### HOP 7 — The Final Redirect & How Yasser's Frontend Gets the Access JWT (`YOUR Fastify` → `Chrome` → `/home`)

```mermaid
flowchart LR
    A["YOUR Fastify"] -->|"7a. HTTP 302 Found\nSet-Cookie: refresh_token=RAW_SYNC_TOKEN (HttpOnly!)\nLocation: https://localhost:8443/home"| C["Alice's Chrome\nSaves refresh_token cookie\nOpens /home!"]
    C -->|"7b. Yasser's React boots on /home\nCalls POST /api/auth/refresh\n(Chrome auto-attaches refresh_token cookie!)"| A2["YOUR Fastify /auth/refresh\nReturns 200 OK:\n{ accessToken: SyncSpace 15m JWT, user }!"]
```

- **ZERO secrets or JWTs ever appeared in ANY browser URL!**
- Alice lands on `/home`, React automatically fetches her 15-minute SyncSpace Access JWT in JS RAM via `/auth/refresh` (the exact same `F5` boot flow from Task 3 Deep Dive #2!), and she is 100% logged into SyncSpace!

---

## PART 2 — NOW Watch the 2 Hackers Attack This Exact Flow!

Because you now see every single hop, watch how deadly these 2 attacks would be WITHOUT our checks:

### Hacker Story #1 — Login CSRF (Why Hop 1 & Hop 3's `state` Cookie Exists!)
Suppose we **deleted** `oauth_state` in Hop 1 and Hop 3. Watch Hacker **Eve**:
1. On **Eve's own laptop**, Eve clicks *"Continue with Google"* and logs into **EVE's own Google account** (Hop 1 & Hop 2).
2. Google redirects Eve to `https://syncspace.com/api/auth/google/callback?code=EVE_VALID_CODE`.
3. **Before Eve's browser opens that URL**, Eve intercepts it (using DevTools/Burp) so `EVE_VALID_CODE` stays unused!
4. Eve sends that exact link to Victim **Alice** in Discord: *"Hey click this link to join our watch party!"*
5. Alice clicks it! **WITHOUT `state`:** Your Fastify container receives `EVE_VALID_CODE`, trades it in Hop 4, gets **Eve's** Google profile in Hop 5, and **silently logs Alice's browser into EVE's SyncSpace account**! Now every private room, chat, or link Alice opens is recorded inside **Eve's** account!
6. **WITH our `oauth_state` cookie (Hop 1 + Hop 3):** Alice never ran Hop 1, so Alice's Chrome does **NOT** have Eve's `oauth_state` cookie! In Hop 3, `query.state !== cookie.oauth_state` -> **`403 Forbidden`**! Eve's attack dies immediately!

### Hacker Story #2 — Account Takeover via Unverified Email (Why Hop 5 Checks `email_verified === true`!)
Suppose Alice registered normally on SyncSpace using `alice@example.com`.
- An attacker creates an account on some OAuth provider typing `alice@example.com` **without clicking the verification link in Alice's inbox** (`email_verified: false`).
- If Hop 6 blindly linked OAuth accounts by matching `email` without checking `email_verified === true`, the attacker would link their account straight to Alice's SyncSpace `user_id` -> **instant full account takeover!**
- **Our Shield (Hop 5 & Hop 6):** Strictly require **`email_verified === true`** AND always look up **`(provider, provider_user_id)`** FIRST (Google's permanent `sub`, which never changes even if Alice changes her email later!).

---

## PART 3 — Known Vulnerabilities We Are NOT Fixing Right Now (Senior-Engineer Honesty!)

> **Why learn this?** During a 42 evaluation, nothing impresses an evaluator more than saying: *"I know about vulnerability X, here is why it exists right now / why we traded it off, and here is the exact fix!"*

| # | Known Vulnerability Right Now in Task 5 | Why It's Not Fixed in Task 5 Yet | Exact Solution |
| :-: | :--- | :--- | :--- |
| **1** | **Plaintext `GOOGLE_CLIENT_SECRET` in `.env` & Container Env** (`docker inspect syncspace-auth` prints it!) | **Waiting for Task 6 (HashiCorp Vault)!** | In **Task 6**, we move `GOOGLE_CLIENT_SECRET` (plus `JWT_SECRET` & `DATABASE_URL`) into encrypted **Vault KV v2** and inject them into RAM via AppRole -> zero secrets in `docker inspect`! |
| **2** | **Unencrypted HTTP Redirects & `COOKIE_SECURE=false` During Local Testing** (`http://localhost:4000/auth/google/callback`) | **Waiting for Task 7 (HTTPS Nginx Gateway)!** | In **Task 7**, Chrome hits **`https://localhost:8443/api/auth/google`** through Dev 5's TLS Nginx, with `COOKIE_SECURE=true` and `COOKIE_PATH=/api/auth` -> zero cleartext Wi-Fi sniffing! |
| **3** | **No PKCE (`code_challenge` / `code_verifier`)** — Time Trade-Off! | **Conscious 5-day time trade-off.** Look at **what PKCE defends against**: if a hacker somehow intercepted `?code=...` AND also had access to a *public* app (like a mobile/React-only app with NO `Client Secret`) — or somehow stole BOTH `code` AND our `Client Secret` — they could still exchange `code` in Hop 4! | **How PKCE fixes it (15 extra lines if ever added):** In Hop 1, Fastify generates a 2nd random string `code_verifier`, stores it in an `HttpOnly` cookie, and sends `code_challenge = SHA-256(code_verifier)` in Google's URL. In Hop 4, Fastify sends the raw `code_verifier` to Google; Google checks `SHA-256(code_verifier) === code_challenge`. Because SyncSpace is a **confidential backend** already protected by `GOOGLE_CLIENT_SECRET` (Vault) + `oauth_state`, standard Authorization Code + `state` is already secure and earns the full **1 bonus point**, and knowing PKCE shows true OAuth 2.1 mastery! |

---

## Task 5 Validation Quiz (5 Short Questions — Answer Right Below Each!)

*(Answer in your own simple words right below each question. Once every hop feels crystal clear, we jump into **Task 5: Google OAuth 2.0 (Practice)**!)*

1. **Trace Hops 1 → 5 in Simple Words:** When Alice clicks *"Continue with Google"*, why does Google send back a 60-second **`code`** to Alice's Chrome (Hop 2) instead of sending Alice's email/token directly in the URL — and what exact **2 things** does YOUR Fastify send Google in Hop 4 (Back-Channel) to trade that `code`?

answer: scroled up
If google send the access token from the beginning, it will apear in chrome, we want to pass that token from a back door under the ground just between my server and google! 
as we also send the client secret to google to create that token and we do not want anything to get passed through chrome. (I just forgot why exactly. chrome stores the secret I think? or will store the token)

2. **Two Different Tokens (Zero Confusion!):** In Hop 4, Google returns `"access_token": "ya29.a0Af..."`. Is that Alice's SyncSpace Access JWT? What do we do with `"ya29.a0Af..."` in Hop 5, and how does Alice ACTUALLY get her **SyncSpace** Access JWT after Hop 7?

answer: scroled up
no it is not a JWT. we just use this token in order to request the profile data we want from google, after redirecting Alice into `/home` frontend will request /auth/refresh. she gets then a refresh token and a JWT

3. **Login CSRF (Eve's Trap):** Explain in 2 sentences how Hacker Eve can force Victim Alice into **Eve's** SyncSpace account in Hop 3 if we forget `oauth_state`, and why our `oauth_state` cookie stops Eve!

answer: scroled up
Eve sends to alice the link google sends her with the 1 min code, be cause the state is not all next steps will happen in Alice's side and Eve's google account will be linked with Alice's syncSpace acocunt, but if we have the state cookie. the link of google will holds the 1 min code with the 5 min cookie. this cookie wont match any cookie in Alice's side
so our server won't send a request to google to get the data and won't complete the other steps anyway

4. **PostgreSQL Lookup Order (Hop 6):** Why do we query `auth.oauth_accounts` using Google's **`sub`** (`provider_user_id`) FIRST instead of `email`, AND what exact boolean from Google's Hop 5 JSON MUST be `true` before linking to an existing `auth.users` row by email?

answer:
we see the boolean is email verified. but I really did not understand this part. how an email will be verified? and how will it not be verified. and I did not get why `provider_user_id`

5. **Known Vulnerabilities & Honest Defense (Part 3):** Name **TWO** of the 3 known vulnerabilities we consciously aren't fixing inside Task 5 yet — and tell me *when* (or *how*) each one gets fixed!

answer:
secure=false, we made it like that in order to be able to test with http. we will fix it in task 7 when we will link to nginx with https.
we store our secrets in .env: anyone could read them and inspect them. we will fix it in task 6 with hasiCorp vault

---

## Quiz Grading & Fog-Clearing Review (`2.6 / 5.0` — Ready for Hop-by-Hop Practice!)

> **Honest Score Note:** Thank you for being 100% honest about scrolling up (`0.5` max per scrolled question) AND for telling me *exactly* what felt foggy in Q4. Moving into Hop-by-Hop Practice right now is the best move — seeing each hop run live will burn off the remaining fog!

- **Q1 (`0.4 / 1.0` — scrolled up):** Great mental picture ("back door under the ground between my server and Google")! The missing piece you forgot about *why* Chrome URLs are dangerous: anything in a browser URL gets saved permanently in **Chrome History**, printed in **Nginx/ELK access logs**, leaked in `Referer` headers, and readable by any browser extension! And the **2 things** Fastify sends Google in Hop 4 are **`code` + `GOOGLE_CLIENT_SECRET`** (plus `client_id` and `redirect_uri`).
- **Q2 (`0.5 / 1.0` — scrolled up):** Spot on! Google's `ya29...` token is ONLY used for 100ms in Hop 5 to fetch Alice's profile, and after Hop 7 redirects to `/home`, React calls `POST /auth/refresh` (with the `HttpOnly` refresh cookie) to get a fresh 15-minute SyncSpace Access JWT!
- **Q3 (`0.5 / 1.0` — scrolled up):** Almost 100% nailed! Tiny correction: without `state`, clicking Eve's link doesn't link Eve to Alice's account — it logs **Alice's browser into EVE's SyncSpace account** (so Alice thinks she is in her own account while actually typing inside Eve's account!). Your explanation of why `oauth_state` stops Eve before Hop 4 is 100% right!
- **Q4 (`0.2 / 1.0` — Fog Buster Below!):** You spotted `email_verified`, and here is the 30-second plain-English answer to your two questions:
  1. **How can an email NOT be verified (`email_verified: false`)?** When you sign up on a site (or create a non-Gmail Google account using `alice@company.com`), the site emails you a *"Click this link to confirm this inbox is yours"* message. Until you click that link, the provider sets **`email_verified: false`**. If a hacker types someone else's email (`alice@company.com`) into a provider and NEVER clicks the confirmation link (because they don't own Alice's inbox!), `email_verified` stays `false`! Checking `email_verified === true` guarantees Google actually proved the person owns that email inbox before we link it to an existing `auth.users` row!
  2. **Why look up `provider_user_id` (Google's `sub`, like `"10987654321"`) FIRST instead of `email`?** Think of `provider_user_id` as a user's **permanent C++ pointer / passport number** at Google, and `email` as their **display name**. If Alice changes her Google Workspace email from `alice@old.com` to `alice@new.com` next month, her Google `sub` (`"10987654321"`) **NEVER changes**! Looking up `(provider = 'google', provider_user_id = '10987654321')` FIRST finds her exact SyncSpace account every time, even if she changed her email!
- **Q5 (`1.0 / 1.0` — Zero scroll-up!):** Perfect! Both `COOKIE_SECURE=false` -> **Task 7 (HTTPS Nginx)** and plaintext `.env` secrets -> **Task 6 (HashiCorp Vault)** are 100% accurate and defense-ready!

**Next Step:** Open [`dev4_lessons/05_google_oauth2_practice.md`](./05_google_oauth2_practice.md) — we are going to build Google OAuth **one Hop at a time** (diagram -> code -> next hop) so you never lose track of where you are!
