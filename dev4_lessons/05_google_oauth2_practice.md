# Task 5: Google OAuth 2.0 (Practice — Hop-by-Hop Guided Build)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> `Task 4: Global RBAC & Admin CRUD (DONE)` -> **`[YOU ARE HERE] Task 5: Google OAuth 2.0 (Practice)`** -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **How This Practice Clears All Fog:**
> Instead of throwing 200 lines of code at you at once, we build **`src/routes/oauth.js` ONE HOP AT A TIME!**
> For **every single Hop (1 → 7)**, you see:
> 1. **A mini Hop Diagram** pointing at the EXACT arrow you are coding right now.
> 2. **ONLY the small block of code** for that exact hop (with plain-English comments).
>
> **Zero new npm packages needed!** Node 22 already has built-in `fetch()` and `node:crypto`!
> **Zero Nginx changes needed!** Yasser's `GoogleAuthOption.tsx` ALREADY sends users to `/api/auth/google`, and Dev 5's Nginx ALREADY proxies `/api/auth/*` -> `http://auth:4000/auth/*`!

---

## Big Picture First (Always Know Where You Stand!)

### 1. Folder Tree — What Is NEW vs What Gets a Tiny Edit

```text
services/auth/
├── package.json                                 [UNTOUCHED — 0 new packages!]
├── src/
│   ├── server.js                                [UNTOUCHED]
│   ├── db.js                                    [UNTOUCHED — auto-runs 001_init_auth_schema.sql!]
│   ├── config.js                                [TINY EDIT — read 4 Google env vars safely]
│   ├── app.js                                   [TINY EDIT — register oauthRoutes (2 lines)]
│   ├── migrations/
│   │   └── 001_init_auth_schema.sql             [TINY EDIT — add auth.oauth_accounts table]
│   ├── hooks/auth.js                            [UNTOUCHED]
│   ├── security/hashing.js                      [UNTOUCHED]
│   └── routes/
│       ├── health.js                            [UNTOUCHED]
│       ├── internal.js                          [UNTOUCHED]
│       ├── rbac.js                              [UNTOUCHED]
│       ├── auth.js                              [1-WORD EDIT — add 'export' to issueRefreshSession]
│       └── oauth.js                             [NEW FILE — built Hop-by-Hop below!]
```

### 2. "Who Calls What" Map & Full 7-Hop Overview

```mermaid
flowchart TB
    Browser["Chrome Browser (Yasser's Google Button)"]
    Google["Google OAuth2 / OIDC Servers"]
    App["src/app.js (registers oauthRoutes)"]
    Config["src/config.js (GOOGLE_CLIENT_ID, SECRET, REDIRECT_URI, FRONTEND_URL)"]
    AuthJS["src/routes/auth.js [REUSED from Task 3: issueRefreshSession()]"]
    DB["PostgreSQL: auth.users + auth.oauth_accounts + auth.refresh_tokens"]

    subgraph OAuthJS["NEW: src/routes/oauth.js"]
        R1["GET /auth/google (Hop 1)"]
        R2["GET /auth/google/callback (Hops 3 -> 4 -> 5 -> 6 -> 7)"]
        H1["safeStateEqual() — Hop 3"]
        H2["exchangeCodeForGoogleToken() — Hop 4"]
        H3["fetchGoogleUserProfile() — Hop 5"]
        H4["findOrCreateGoogleUser() — Hop 6"]
        R2 --> H1
        R2 --> H2
        R2 --> H3
        R2 --> H4
    end

    App --> OAuthJS
    OAuthJS --> Config
    Browser -- "Hop 1: GET /auth/google" --> R1
    R1 -- "Hop 1b: 302 + oauth_state cookie" --> Browser
    Browser <-->|"Hop 2: User signs in on Google"| Google
    Browser -- "Hop 3: GET /auth/google/callback?code=...&state=..." --> R2
    H2 <-->|"Hop 4: POST oauth2.googleapis.com/token"| Google
    H3 <-->|"Hop 5: GET openidconnect.googleapis.com/v1/userinfo"| Google
    H4 <-->|"Hop 6: 3 SQL queries"| DB
    R2 -- "Hop 7: mint SyncSpace refresh cookie" --> AuthJS
    AuthJS --> DB
    R2 -- "Hop 7b: 302 Redirect -> /home" --> Browser
```

### 3. Master Function & Reuse Inventory

| Function / Item | Where It Lives | Status | What Hop It Powers |
| :--- | :--- | :--- | :--- |
| `fastify.db.query(...)` | `src/db.js` | **[REUSED from Task 1]** | Hop 6 — all 3 SQL lookups/inserts |
| `fastify.config` | `src/config.js` | **[EXTENDED in Task 5]** | Hops 1, 3, 4, 6, 7 — Google keys, cookie options, redirect URLs |
| `reply.setCookie` / `clearCookie` | `@fastify/cookie` | **[REUSED from Task 3]** | Hops 1, 3, 7 — `oauth_state` cookie & `refresh_token` cookie |
| `issueRefreshSession(fastify, reply, userId)` | `src/routes/auth.js` | **[REUSED from Task 3]** | Hop 7 — hashes & stores SyncSpace refresh token + sets `HttpOnly` cookie |
| `verifyPassword(null, password)` | `src/security/hashing.js` | **[REUSED from Task 2]** | Already handles `password_hash = NULL` safely for Google-only users! |
| `safeStateEqual(a, b)` | `src/routes/oauth.js` | **[NEW — 6 lines]** | Hop 3 — constant-time comparison preventing timing attacks |
| `exchangeCodeForGoogleToken(config, code)` | `src/routes/oauth.js` | **[NEW — 22 lines]** | Hop 4 — private back-channel POST to Google Token API |
| `fetchGoogleUserProfile(googleAccessToken)` | `src/routes/oauth.js` | **[NEW — 18 lines]** | Hop 5 — private back-channel GET to Google UserInfo API |
| `pickUniqueUsername(db, email)` | `src/routes/oauth.js` | **[NEW — 18 lines]** | Hop 6 — turns `alice.smith@gmail.com` into unique `alice_smith` |
| `findOrCreateGoogleUser(db, config, profile)` | `src/routes/oauth.js` | **[NEW — 50 lines]** | Hop 6 — 3 SQL queries (Returning / Link Existing / Create New) |

---

## Step 0 — 3-Minute Google Cloud Console Setup (Get Your Real Keys!)

Do this once right now so you can test **real** Google Sign-In on your machine:

1. Open [https://console.cloud.google.com/](https://console.cloud.google.com/) and sign in with your Google account.
2. Top bar -> Project dropdown -> **New Project** -> Name: **`SyncSpace`** -> Click **Create** -> Select **SyncSpace**.
3. Left menu -> **APIs & Services** -> **OAuth consent screen** (or **Google Auth Platform -> Overview -> Get Started**):
   - **App name:** `SyncSpace`
   - **User support email:** your Gmail
   - **Audience:** choose **External**
   - **Contact email:** your Gmail -> **Save & Continue** -> **Finish**.
   - **IMPORTANT (Test Users!):** In **Audience / Test Users**, click **+ Add Users** and add **your own Gmail** (and your teammates' Gmails if they want to test!). While an app is in "Testing" mode, Google only allows listed test emails to sign in — free and requires zero Google app verification!
4. Left menu -> **Clients** (or **Credentials -> + Create Credentials -> OAuth client ID**):
   - **Application type:** **`Web application`**
   - **Name:** `SyncSpace Auth`
   - **Authorized redirect URIs** -> click **+ ADD URI** and add **BOTH** right now (so Task 5 local AND Task 7 HTTPS Nginx both work without ever touching Google Cloud again!):
     1. `http://localhost:4000/auth/google/callback`
     2. `https://localhost:8443/api/auth/google/callback`
   - Click **Create**!
5. Copy the **2 strings** Google shows you:
   - **Client ID** (`xxxxx.apps.googleusercontent.com`)
   - **Client Secret** (`GOCSPX-xxxxxxxx`)

> **SECURITY RULE (Trivy CI Scanner!):** NEVER paste your real `GOOGLE_CLIENT_SECRET` into `docker-compose.yml`, `.env.example`, or any `.js`/`.md` file! Put it ONLY inside your gitignored **`.env`** file!

---

## Prep (4 Tiny Edits Before Hop 1 — Takes 3 Minutes!)

### Prep A — Add `auth.oauth_accounts` Table (`services/auth/src/migrations/001_init_auth_schema.sql`)

Append these lines to the bottom of **`services/auth/src/migrations/001_init_auth_schema.sql`**:

```sql
CREATE TABLE IF NOT EXISTS auth.oauth_accounts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider          VARCHAR(32) NOT NULL,
  provider_user_id  VARCHAR(255) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- One Google "sub" can NEVER be linked to two SyncSpace accounts!
  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id
  ON auth.oauth_accounts (user_id);
```

> **Why this runs automatically:** Remember `src/db.js` runs `001_init_auth_schema.sql` on every startup (`CREATE TABLE IF NOT EXISTS`), so rebuilding the container automatically creates `auth.oauth_accounts` without deleting your existing users!

---

### Prep B — Load Google Env Vars Safely (`services/auth/src/config.js`)

Notice a **pro DevOps trick** below: we do **NOT** `throw` if Google vars are missing! Why? Because in GitHub CI or on a teammate's laptop using `.env.example`, Google keys might be empty — we still want normal `/auth/login` and `/health` to boot cleanly! Instead, `googleEnabled` is `true` only when all 3 Google values are present; if not, `/auth/google` cleanly returns `503`.

Update **`services/auth/src/config.js`**:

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

  const adminBootstrapEmail =
    process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || null;

  const corsOrigin = process.env.CORS_ORIGIN ?? 'https://localhost:8443';

  // --- NEW for Task 5: Google OAuth 2.0 (optional so CI/teammates without keys still boot!) ---
  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || null;
  const googleRedirectUri = process.env.GOOGLE_REDIRECT_URI?.trim() || null;
  const googleEnabled = Boolean(
    googleClientId && googleClientSecret && googleRedirectUri,
  );
  // Where to send the browser in Hop 7 after setting the refresh cookie
  const frontendUrl = (process.env.FRONTEND_URL?.trim() || corsOrigin).replace(/\/$/, '');

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin,
    cookieSecure,
    cookiePath: process.env.COOKIE_PATH ?? '/',
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
    adminBootstrapEmail,
    googleClientId,
    googleClientSecret,
    googleRedirectUri,
    googleEnabled,
    frontendUrl,
  };
}
```

---

### Prep C — Export `issueRefreshSession` (`services/auth/src/routes/auth.js`)

Open **`services/auth/src/routes/auth.js`** and add **ONE single word (`export`)** in front of `async function issueRefreshSession`:

```js
// Change this line:
// async function issueRefreshSession(fastify, reply, userId) {
// To this:
export async function issueRefreshSession(fastify, reply, userId) {
```

That's it! Now `oauth.js` can reuse Task 3's exact session creation logic without copying a single line!

---

### Prep D — Wire Environment Variables (`.env` and `docker-compose.yml`)

1. Add these 4 lines to your local **`.env`** (NEVER commit `.env`!):
   ```env
   GOOGLE_CLIENT_ID=PASTE_YOUR_REAL_CLIENT_ID_HERE
   GOOGLE_CLIENT_SECRET=PASTE_YOUR_REAL_CLIENT_SECRET_HERE
   GOOGLE_REDIRECT_URI=http://localhost:4000/auth/google/callback
   FRONTEND_URL=https://localhost:8443
   ```
   *(Reminder: In Task 7 behind HTTPS Nginx, you will simply switch `GOOGLE_REDIRECT_URI` to `https://localhost:8443/api/auth/google/callback` — zero code change!)*

2. Add these 4 lines under `auth.environment:` in **`docker-compose.yml`**:
   ```yaml
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID:-}
      GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET:-}
      GOOGLE_REDIRECT_URI: ${GOOGLE_REDIRECT_URI:-http://localhost:4000/auth/google/callback}
      FRONTEND_URL: ${FRONTEND_URL:-https://localhost:8443}
   ```

---

## NOW BUILD `services/auth/src/routes/oauth.js` — ONE HOP AT A TIME!

Create the new file **`services/auth/src/routes/oauth.js`**.
First, type the top imports & constants (just 10 lines):

```js
import crypto from 'node:crypto';
import { issueRefreshSession } from './auth.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 300; // 5 minutes to finish Google login
```

Now let's walk through **Hops 1 → 7** one by one!

---

### HOP 1 — Alice Clicks *"Continue with Google"* (`Chrome` → `YOUR Fastify` → `302 to Google`)

```mermaid
flowchart LR
    C["Alice's Chrome"] -->|"1a. GET /auth/google"| A["[YOU ARE CODING THIS!]\n1. Check googleEnabled\n2. Generate random 32-byte state\n3. Set HttpOnly cookie oauth_state\n4. Build Google authorize URL"]
    A -->|"1b. HTTP 302 Redirect\nLocation: accounts.google.com/o/oauth2/v2/auth?..."| C
```

**What this code does:**
- Generates a random 32-byte anti-CSRF ticket (`state`).
- Stores `state` inside a 5-minute `HttpOnly`, `SameSite=Lax` cookie (`oauth_state`) on Chrome.
- Sends `HTTP 302` redirecting Chrome straight to Google with `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email profile`, and `state`.

```js
// Small cookie-option helper shared by Hop 1 (setCookie) and Hop 3 (clearCookie)
// Remember Task 3: clearCookie MUST receive the exact same path/sameSite/secure options!
function getStateCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax', // MUST be 'lax' so Chrome sends it back on Google's top-level GET redirect!
    path: config.cookiePath,
  };
}

// --- Inside export async function oauthRoutes(fastify) { ---

  // ===================== HOP 1: START GOOGLE LOGIN =====================
  fastify.get(
    '/auth/google',
    {
      schema: {
        tags: ['OAuth'],
        summary: 'Hop 1: Redirect browser to Google OAuth 2.0 consent screen',
      },
    },
    async (_request, reply) => {
      if (!fastify.config.googleEnabled) {
        return reply
          .code(503)
          .send({ error: 'Google OAuth is not configured on this server' });
      }

      // 1. Generate a random 32-byte CSRF secret (like our refresh token!)
      const state = crypto.randomBytes(32).toString('base64url');

      // 2. Drop it inside an HttpOnly cookie in Chrome (expires in 5 minutes)
      reply.setCookie(OAUTH_STATE_COOKIE, state, {
        ...getStateCookieOptions(fastify.config),
        maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
      });

      // 3. Build Google's exact URL safely using URLSearchParams (auto-encodes spaces!)
      const params = new URLSearchParams({
        client_id: fastify.config.googleClientId,
        redirect_uri: fastify.config.googleRedirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account', // Always lets you pick which Google account during 42 demo!
      });

      // 4. Send HTTP 302 Found -> Chrome immediately jumps to Google!
      return reply.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
    },
  );
```

---

### HOP 2 — Google Shows the Login Screen (`Chrome` ↔ `Google`) — *0 Lines of Code!*

```mermaid
flowchart LR
    C["Alice's Chrome\n(Holds cookie: oauth_state)"] -->|"2a. Alice logs into Google & clicks Allow"| G["Google Auth Server\n(YOUR Fastify is 100% ASLEEP here!)"]
    G -->|"2b. HTTP 302 Redirect\n/auth/google/callback?code=4/0Af...&state=..."| C
```

> **Check-in:** You write **ZERO** code for Hop 2! Google handles Alice's password, creates the 60-second one-time `code`, and bounces Chrome back to your `/auth/google/callback` route — which starts **Hop 3**!

---

### HOP 3 — Chrome Arrives at Callback & You Verify `state` (`Chrome` → `YOUR Fastify`)

```mermaid
flowchart LR
    C["Alice's Chrome"] -->|"3a. GET /auth/google/callback\n?code=...&state=...\nCookie: oauth_state=..."| A["[YOU ARE CODING THIS!]\n1. Check ?error=access_denied\n2. timingSafeEqual(query.state, cookie.oauth_state)\n3. clearCookie('oauth_state') immediately!"]
    A -->|"Mismatch / Missing"| E403["403 Forbidden (Eve Blocked!)"]
    A -->|"Exact Match!"| H4["Continue to Hop 4 ->"]
```

**Helper for Hop 3 (constant-time comparison — never crashes if lengths differ!):**

```js
// C mental map: like a constant-time memcmp() that returns false if lengths differ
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

**Start of `/auth/google/callback` (Hop 3 logic):**

```js
  // ===================== HOPS 3 -> 7: GOOGLE CALLBACK =====================
  fastify.get(
    '/auth/google/callback',
    {
      schema: {
        tags: ['OAuth'],
        summary: 'Hops 3-7: Verify state, exchange code, link/create user, set session & redirect',
      },
    },
    async (request, reply) => {
      if (!fastify.config.googleEnabled) {
        return reply
          .code(503)
          .send({ error: 'Google OAuth is not configured on this server' });
      }

      const { code, state, error } = request.query ?? {};
      const cookieState = request.cookies?.[OAUTH_STATE_COOKIE];

      // Always burn the one-time oauth_state cookie immediately (even on failure!)
      reply.clearCookie(OAUTH_STATE_COOKIE, getStateCookieOptions(fastify.config));

      // Did Alice click "Cancel" on Google's screen? Send her cleanly back to /signin!
      if (error) {
        return reply.redirect(`${fastify.config.frontendUrl}/signin?oauth_error=cancelled`);
      }

      // HOP 3 SECURITY GATE: Stops Hacker Eve's Login CSRF attack!
      if (!state || !cookieState || !safeStateEqual(state, cookieState)) {
        return reply.code(403).send({ error: 'Invalid or missing OAuth state' });
      }

      if (typeof code !== 'string' || code.length === 0) {
        return reply.code(400).send({ error: 'Missing OAuth authorization code' });
      }

      // ... Hops 4, 5, 6, 7 run right below this line!
```

---

### HOP 4 — Private Back-Channel #1: Trade `code` + `CLIENT_SECRET` for Google's Access Token

```mermaid
flowchart LR
    A["[YOU ARE CODING THIS!]\nsyncspace-auth container"] -->|"4a. POST https://oauth2.googleapis.com/token\n(code + CLIENT_ID + CLIENT_SECRET + redirect_uri)"| G["Google Token Server\nBurns one-time code!"]
    G -->|"4b. 200 OK JSON:\n{ access_token: 'ya29...' }"| A
```

**Helper function for Hop 4 (placed above `oauthRoutes`):**

```js
// HOP 4: Server-to-server call (Chrome NEVER sees CLIENT_SECRET or ya29 token!)
async function exchangeCodeForGoogleToken(config, code) {
  const formBody = new URLSearchParams({
    code,
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret, // Stays strictly inside Docker!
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
  return data.access_token; // Temporary "ya29..." Google token (NOT our JWT!)
}
```

---

### HOP 5 — Private Back-Channel #2: Ask Google *"Who Is This Person?"*

```mermaid
flowchart LR
    A["[YOU ARE CODING THIS!]\nsyncspace-auth container"] -->|"5a. GET https://openidconnect.googleapis.com/v1/userinfo\nHeader: Authorization: Bearer ya29..."| G["Google UserInfo API"]
    G -->|"5b. 200 OK JSON:\n{ sub, email, email_verified: true, name }"| A
```

**Helper function for Hop 5 (placed above `oauthRoutes`):**

```js
// HOP 5: Use Google's temporary ya29 token ONCE to read verified identity, then throw token away!
async function fetchGoogleUserProfile(googleAccessToken) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${googleAccessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Google userinfo request failed with status ${response.status}`);
  }

  const profile = await response.json();
  return {
    googleSub: profile.sub,               // Permanent Google ID (never changes!)
    email: profile.email?.trim().toLowerCase(),
    emailVerified: profile.email_verified === true,
    displayName: profile.name?.trim() || null,
  };
}
```

---

### HOP 6 — PostgreSQL: The 3 SQL Checks (Returning User / Link Existing / Create New)

```mermaid
flowchart TD
    IN["Verified Google Profile:\ngoogleSub + email + displayName"] --> Q1["SQL #1: Look up auth.oauth_accounts\nby (provider='google', provider_user_id=googleSub)"]
    Q1 -->|"FOUND"| DONE["Return existing userId!"]
    Q1 -->|"NOT FOUND"| Q2["SQL #2: Look up auth.users\nby verified email"]
    Q2 -->|"FOUND"| LINK["SQL #2b: INSERT INTO auth.oauth_accounts\n(Link Google to existing password account!)"]
    LINK --> DONE
    Q2 -->|"NOT FOUND"| NEW["SQL #3: Brand-new user!\n1. pickUniqueUsername()\n2. INSERT INTO auth.users (password_hash = NULL)\n3. INSERT INTO auth.oauth_accounts"]
    NEW --> DONE
```

**Helpers for Hop 6 (placed above `oauthRoutes`):**

```js
// Helper: Turn "alice.smith+work@gmail.com" into a clean, valid, unique username ("alice_smith_work")
async function pickUniqueUsername(db, email) {
  const rawBase = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const base = rawBase.length >= 3 ? rawBase : `user_${rawBase || 'sync'}`;

  // Try base first; if taken, append random 4 digits (e.g. alice_4821)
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

  // Final guaranteed-unique fallback
  return `user_${crypto.randomBytes(6).toString('hex')}`;
}

// HOP 6: Run the 3 SQL checks in strict order -> always returns a real SyncSpace userId (UUID)
async function findOrCreateGoogleUser(db, config, profile) {
  // SQL #1: Returning Google user? Look up by Google's permanent passport ID (sub) FIRST!
  const oauthResult = await db.query(
    `SELECT user_id
     FROM auth.oauth_accounts
     WHERE provider = 'google' AND provider_user_id = $1`,
    [profile.googleSub],
  );

  if (oauthResult.rows.length > 0) {
    return oauthResult.rows[0].user_id;
  }

  // SQL #2: First time using Google — did they already register with this verified email before?
  const existingUser = await db.query(
    `SELECT id FROM auth.users WHERE email = $1`,
    [profile.email],
  );

  if (existingUser.rows.length > 0) {
    const userId = existingUser.rows[0].id;

    // SQL #2b: Link Google to their existing SyncSpace account!
    await db.query(
      `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
       VALUES ($1, 'google', $2, $3)
       ON CONFLICT (provider, provider_user_id) DO NOTHING`,
      [userId, profile.googleSub, profile.email],
    );

    return userId;
  }

  // SQL #3: Brand-new user! Auto-create SyncSpace account with password_hash = NULL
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

  const newUserId = createdUser.rows[0].id;

  await db.query(
    `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
     VALUES ($1, 'google', $2, $3)
     ON CONFLICT (provider, provider_user_id) DO NOTHING`,
    [newUserId, profile.googleSub, profile.email],
  );

  return newUserId;
}
```

---

### HOP 7 — Mint SyncSpace's Refresh Cookie & Redirect Chrome to `/home`!

```mermaid
flowchart LR
    A["[YOU ARE CODING THIS!]\n1. Call issueRefreshSession(fastify, reply, userId)\n2. reply.redirect(frontendUrl + '/home')"] -->|"7a. HTTP 302 Found\nSet-Cookie: refresh_token=... (HttpOnly)\nLocation: https://localhost:8443/home"| C["Alice's Chrome\nSaves cookie & opens /home!"]
    C -->|"7b. React auto-calls POST /api/auth/refresh"| A2["Gets 15m SyncSpace JWT!"]
```

**The end of `/auth/google/callback` (glues Hops 4 → 5 → 6 → 7 cleanly together!):**

```js
      try {
        // HOP 4: Trade 60-sec code + CLIENT_SECRET -> Google temporary access_token
        const googleAccessToken = await exchangeCodeForGoogleToken(
          fastify.config,
          code,
        );

        // HOP 5: Use Google's access_token ONCE to fetch verified profile
        const profile = await fetchGoogleUserProfile(googleAccessToken);

        // HOP 5 SECURITY GATE: Refuse unverified emails (stops Account Takeover!)
        if (!profile.googleSub || !profile.email || !profile.emailVerified) {
          return reply
            .code(403)
            .send({ error: 'Google account email must be verified' });
        }

        // HOP 6: Find returning user, link existing email, or create new user in PostgreSQL
        const userId = await findOrCreateGoogleUser(
          fastify.db,
          fastify.config,
          profile,
        );

        // HOP 7: REUSE Task 3! Saves SHA-256(refresh_token) in DB & sets HttpOnly cookie
        await issueRefreshSession(fastify, reply, userId);

        // Send Chrome straight to the app (ZERO tokens in the URL!)
        return reply.redirect(`${fastify.config.frontendUrl}/home`);
      } catch (err) {
        request.log.error({ err }, 'Google OAuth callback failed');
        return reply.code(502).send({ error: 'Google authentication failed' });
      }
    },
  );
```

---

## Full Assembled File Check & Wire into `src/app.js`

### 1. Double-Check Your Complete `services/auth/src/routes/oauth.js`

Make sure the whole file looks like this in order:
1. Top imports & `GOOGLE_*` constants
2. `getStateCookieOptions(config)`
3. `safeStateEqual(a, b)` *(Hop 3)*
4. `exchangeCodeForGoogleToken(config, code)` *(Hop 4)*
5. `fetchGoogleUserProfile(googleAccessToken)` *(Hop 5)*
6. `pickUniqueUsername(db, email)` & `findOrCreateGoogleUser(db, config, profile)` *(Hop 6)*
7. `export async function oauthRoutes(fastify)` containing:
   - `fastify.get('/auth/google', ...)` *(Hop 1)*
   - `fastify.get('/auth/google/callback', ...)` *(Hops 3 → 4 → 5 → 6 → 7)*

### 2. Register `oauthRoutes` in `services/auth/src/app.js` (2 Lines!)

Add the import at the top of **`services/auth/src/app.js`**:
```js
import { oauthRoutes } from './routes/oauth.js';
```

And register it right under `rbacRoutes`:
```js
  await fastify.register(healthRoutes);
  await fastify.register(authRoutes);
  await fastify.register(internalRoutes);
  await fastify.register(rbacRoutes);
  await fastify.register(oauthRoutes);
```

---

## Rebuild & Run the 4 Live Labs (Watch Every Hop Happen Live!)

Rebuild ONLY `postgres` and `auth`:

```bash
docker compose up -d --build postgres auth
docker compose logs -f auth
```

Confirm you see `"SyncSpace Auth Service listening on 0.0.0.0:4000"` with zero errors!

---

### Lab 1 — Watch All 7 Hops Live in Real Chrome!

1. Open **Chrome DevTools** (`F12`) -> click the **Network** tab -> tick **"Preserve log"** (so you can see every single 302 redirect!).
2. In the Chrome address bar, go to:
   ```text
   http://localhost:4000/auth/google
   ```
3. **Watch the hops happen before your eyes:**
   - **Hop 1:** Chrome hits `GET /auth/google` -> gets `302` with `Set-Cookie: oauth_state=...` -> jumps to `accounts.google.com`!
   - **Hop 2:** Pick your test Gmail account and click **Continue / Allow**!
   - **Hops 3 → 7:** Google redirects to `http://localhost:4000/auth/google/callback?code=...&state=...` -> your Fastify silently talks to Google -> creates your user + sets `Set-Cookie: refresh_token=...` -> sends `302` to `https://localhost:8443/home`!
   - *(Note: If Nginx/Frontend isn't running yet, Chrome showing "This site can't be reached" at `https://localhost:8443/home` is **100% NORMAL**! Click the `/auth/google/callback` entry in DevTools Network tab -> look at **Response Headers** -> you will see **`HTTP/1.1 302 Found`** AND **`Set-Cookie: refresh_token=...; HttpOnly; SameSite=Lax`**!)*
4. **Verify ALL 3 PostgreSQL Tables** right now:
   ```bash
   docker compose exec postgres psql -U postgres -d syncspace -c \
     "SELECT id, username, email, password_hash, global_role FROM auth.users;"

   docker compose exec postgres psql -U postgres -d syncspace -c \
     "SELECT user_id, provider, provider_user_id, email FROM auth.oauth_accounts;"

   docker compose exec postgres psql -U postgres -d syncspace -c \
     "SELECT user_id, left(token_hash, 12) AS hash_prefix, revoked_at FROM auth.refresh_tokens ORDER BY created_at DESC LIMIT 3;"
   ```
   **What you should see:**
   - Your Gmail user inside `auth.users` with **`password_hash` = empty (`NULL`)**!
   - A matching row in `auth.oauth_accounts` with `provider = 'google'` and Google's huge numeric `provider_user_id`!
   - A fresh active session row in `auth.refresh_tokens`!
5. **Prove Hop 7b works (Get a real SyncSpace Access JWT using your OAuth refresh cookie!):**
   - Open `http://localhost:4000/docs` in that **same Chrome browser** (Chrome already holds your `refresh_token` cookie on `localhost`!).
   - Expand **`POST /auth/refresh`** -> click **Try it out** -> **Execute**!
   - **BOOM!** Status **`200 OK`** with a real **15-minute SyncSpace `accessToken` JWT** AND your user object!

---

### Lab 2 — Returning User & Auto-Linking Test (Zero Duplicate Accounts!)

1. Visit `http://localhost:4000/auth/google` a **SECOND** time with the exact same Gmail!
2. Re-run `SELECT count(*) FROM auth.users;` -> prove it did **NOT** create a duplicate row (Hop 6 SQL #1 found you by `provider_user_id` immediately!).
3. *(Optional bonus test)* Register a normal user via `/auth/register` using a second test Gmail you added in Google Cloud Console, then click `http://localhost:4000/auth/google` with that same Gmail -> prove Hop 6 SQL #2 linked `auth.oauth_accounts` to the EXISTING `user_id` instead of crashing or duplicating!

---

### Lab 3 — Hack Lab: Simulate Eve's Login CSRF Attack (`403 Forbidden`!)

Pretend Hacker Eve sends Victim Alice a forged callback link (Alice NEVER ran Hop 1, so she has NO `oauth_state` cookie):

```bash
curl -i "http://localhost:4000/auth/google/callback?code=fake_eve_code&state=eve_forged_state"
```

**Expected result:** **`HTTP/1.1 403 Forbidden`** -> `{"error":"Invalid or missing OAuth state"}`!
Eve is dead at Hop 3 — your server NEVER even contacted Google!

Now test with a **mismatched** cookie:

```bash
curl -i -H "Cookie: oauth_state=alice_real_state" \
  "http://localhost:4000/auth/google/callback?code=fake_eve_code&state=eve_wrong_state"
```

**Expected result:** **`HTTP/1.1 403 Forbidden`** — AND check the response headers: `Set-Cookie: oauth_state=; ... Expires=Thu, 01 Jan 1970` (cookie burned immediately!).

---

### Lab 4 — Hack Lab: Try Password Login on a Google-Only User (`401`!)

Try logging into your Google-only account via `POST /auth/login` (using your Gmail and ANY password — even an empty/random one):

```bash
curl -i -X POST http://localhost:4000/auth/login \
  -H "Content-Type: application/json" \
  -d '{"identifier":"YOUR_TEST_GMAIL_HERE","password":"anypassword123"}'
```

**Expected result:** **`HTTP/1.1 401 Unauthorized`** -> `{"error":"Invalid credentials"}`!
Notice how Task 2's `verifyPassword(null, password)` dummy Argon2id shield ALREADY protected Google-only accounts from both crashes AND timing attacks!

---

## Post-Practice Wiring Check (3 Quick Questions to Lock It In!)

*(Answer briefly right below after Labs 1–4 pass!)*

1. Look at your `docker compose exec postgres ...` output from Lab 1: why was `password_hash` equal to `NULL` for your Google user, and which exact line in `src/security/hashing.js` kept Lab 4 from crashing when you tried `POST /auth/login`?

answer:
when we register a user through oauth, the user has no password and we cannot generate a passsword for him, he becomes a google only user. He will never be able to login with a password.
It did not crash thanks to this section of code:
  if (!storedHash) {
    const dummyHash = await dummyHashPromise;
    await argon2.verify(dummyHash, plainPassword);
    return false;
  }

2. In Prep B (`src/config.js`), why did we make `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` **optional** (returning `503` on `/auth/google`) instead of throwing an error at server startup like we did for `JWT_SECRET`?

answer:
It is to not annoy my friends while they test. and it also make it easy to disable google oauth when ever we want. if we did not so the server will not start and nothing will work! even login and register routs! JWT_SECRET is a very mandatory thing we must crash if it is not exist.

3. After you ran Lab 1 in Chrome and hit `POST /auth/refresh` in Swagger, did Google's `ya29...` token ever show up in Chrome or PostgreSQL — or what token did Swagger receive?

answer:
swagger only recieved the refresh token generated by my server and stored hashed in my data base postgres

---

## Post-Practice Quiz Grading (`2.6 / 3.0` — Task 5 COMPLETE!)

- **Q1 (`1.0 / 1.0`):** Perfect! You explained *why* `password_hash` is `NULL` (Google-only user has no SyncSpace password) AND pinpointed the exact `!storedHash` dummy Argon2id shield in `src/security/hashing.js` that stops both crashes and timing leaks!
- **Q2 (`1.0 / 1.0`):** Nailed it! Keeps teammates & CI booting cleanly while still crashing fast if mandatory `JWT_SECRET` or `DATABASE_URL` is missing.
- **Q3 (`0.6 / 1.0`):** Half right — you correctly know Google's `ya29...` token NEVER touches Chrome or PostgreSQL! One small sharpen on what `POST /auth/refresh` returned to Swagger:
  - **JSON body:** a brand-new **15-minute SyncSpace Access JWT (`accessToken`)** + `user` object (this is what React saves in RAM to call Dev 3's backend!).
  - **`Set-Cookie` header:** a newly rotated **7-day SyncSpace `refresh_token`** cookie (whose SHA-256 hash replaced the old one in `auth.refresh_tokens`).

**Task 5 (Google OAuth 2.0 — 1 Bonus Point) is DONE!** Whenever you're ready, say **"go ahead"** for **Task 6: HashiCorp Vault (Theory)**!


