# Task 4: Global RBAC & Admin CRUD (Theory)

> **Where You Are in the 7-Task Journey:**  
> `Task 1: Foundation (DONE)` -> `Task 2: Passwords & JWT (DONE)` -> `Task 3: Refresh Sessions & Logout (DONE)` -> **`[YOU ARE HERE] Task 4: Global RBAC & Admin CRUD`** -> `Task 5: Google OAuth` -> `Task 6: HashiCorp Vault` -> `Task 7: HTTPS Nginx & Defense`
>
> **Points This Task Earns:** **`Advanced Permissions System` — 2 Mandatory Points** (`ft_transcendence.pdf` Section IV.3, p. 14)!  
> **Reading Time:** ~15 minutes (6 crystal-clear steps + real hacker stories + **5-question quiz** at the bottom!).

---

## Acronym & Keyword Pocket Guide (100% Spelled Out!)

| Term | Stands For | 1-Line Plain English |
| :--- | :--- | :--- |
| **RBAC** | **R**ole-**B**ased **A**ccess **C**ontrol | Giving users **Roles** (`USER`, `ADMIN`, `OWNER`, `MODERATOR`, `MEMBER`) and deciding which actions each role is allowed to perform. |
| **AuthN** | **Auth**e**n**tication | **"Who are you?"** — Checking your password or JWT wristband. Failure = **`401 Unauthorized`**. |
| **AuthZ** | **Auth**ori**z**ation | **"Are you allowed to do this?"** — Checking your role (`ADMIN` vs `USER`). Failure = **`403 Forbidden`**. |
| **CRUD** | **C**reate, **R**ead, **U**pdate, **D**elete | The 4 basic operations on any resource (for us: viewing, editing, and deleting users & roles!). |
| **OWASP** | **O**pen **W**orldwide **A**pplication **S**ecurity **P**roject | Global security body — **Broken Access Control** is literally **#1** on their Top 10 list of the world's worst vulnerabilities! |
| **IDOR / BOLA** | **I**nsecure **D**irect **O**bject **R**eference / **B**roken **O**bject **L**evel **A**uthorization | A hack where a regular user swaps an ID in a URL (like `DELETE /users/alice-id`) and the server forgets to check if they actually have permission! |
| **PoLP** | **P**rinciple **o**f **L**east **P**rivilege | Every user starts with the *minimum* power needed (`USER` globally, `MEMBER` in a room) and only gets extra power when explicitly granted. |
| **UUID** | **U**niversally **U**nique **I**dentifier | 128-bit random ID (`550e8400-e29b-...`) used as `userId`. |
| **UI / UX** | **U**ser **I**nterface / **U**ser **E**xperience | What Yasser draws in React (buttons, Admin Panel, Host Controls) — great for usability, **NEVER** a substitute for backend security! |
| **Bootstrap** | *(Self-starting initialization)* | Safely creating the very first `ADMIN` user automatically via config (`ADMIN_BOOTSTRAP_EMAIL`) so you aren't stuck in a chicken-and-egg deadlock! |

---

## Step 1 — The Big Picture: How SyncSpace Earns All 2 Points for `Advanced Permissions`

Look at the exact 3 checkboxes `ft_transcendence.pdf` (p. 14) checks during evaluation for **Advanced Permissions (2 Mandatory Points)**:
1. **View, edit, and delete users (CRUD)** -> **YOU build this in `services/auth` (`src/routes/rbac.js`)!**
2. **Roles management (`ADMIN`, `USER`, `OWNER`, `MODERATOR`, `MEMBER`)** -> **Dual-Layer RBAC** across your service AND Dev 3's service!
3. **Different views and actions based on user role** -> **Yasser's Frontend** reads `user.globalRole` (from your `/auth/me` & `/auth/login`) to show/hide the **Admin Panel**, and reads room `role` (from Dev 3) to show/hide **Room Owner controls**!

### Memorize This Dual-Layer RBAC Map (Teamwork in Action!)

```mermaid
flowchart TB
    subgraph L1["LAYER 1: Global Platform RBAC (YOU — services/auth)"]
        U["USER (default)\nRegister, login, join rooms,\nchat, manage own profile"]
        A["ADMIN (Platform Boss)\nGET /rbac/admin/users (View all)\nPATCH /rbac/admin/users/:id (Edit + Promote/Demote)\nDELETE /rbac/admin/users/:id (Ban & Cascade!)"]
    end

    subgraph BRIDGE["Microservice Bridge (Your Task 2 & 3 Work!)"]
        V["POST http://auth:4000/internal/verify\nReturns { sub, username, email, globalRole }"]
    end

    subgraph L2["LAYER 2: Per-Room RBAC (Dev 3 — services/backend RoomRoleGuard)"]
        O["OWNER (Room Creator)\nEdit/Delete room & change member roles"]
        M["MODERATOR\nModerate room & control"]
        MEM["MEMBER (Default on Join)\nWatch stream & chat"]
    end

    A -->|"Passed via JWT & /internal/verify"| V
    U -->|"Passed via JWT & /internal/verify"| V
    V -->|"Dev 3 checks:\nif user.globalRole === 'ADMIN'\n-> OVERRIDES any room check!"| L2
```

**Why this architecture is SO smart for your 42 defense:**
- **Zero duplicated tables!** You own **Global Identity & Global Roles** in `auth.users`. Dev 3 owns **Rooms & Room Memberships** in `public.room_members`.
- When Dev 3's `RoomRoleGuard` checks if someone can delete a room or manage members, it already checks `user.globalRole === 'ADMIN'` using **YOUR verified `globalRole`** from `/internal/verify`!

---

## Step 2 — AuthN (`401`) vs. AuthZ (`403`): The 2-Bouncer Fortress!

**Evaluators LOVE testing if you know the exact difference between `401` and `403`!** Think of a VIP nightclub with **TWO separate doors**:

```mermaid
flowchart LR
    REQ["Incoming Request:\nDELETE /rbac/admin/users/bob-id\nHeader: Authorization: Bearer JWT"] --> B1["BOUNCER #1: fastify.authenticate\n(AuthN — WHO are you?)"]
    B1 -->|"No token / Fake signature /\nExpired (>15m)"| E401["401 Unauthorized\n'I don't know who you are!'"]
    B1 -->|"Valid JWT!\nSets request.user.sub = alice-id"| B2["BOUNCER #2: fastify.requireAdmin\n(AuthZ — ARE YOU AN ADMIN?)"]
    B2 -->|"Live DB check in auth.users:\nglobal_role is 'USER'!"| E403["403 Forbidden\n'I KNOW you are Alice,\nbut ONLY Admins can enter!'"]
    B2 -->|"Live DB check in auth.users:\nglobal_role is 'ADMIN'!"| H["Stage 3: Route Handler\nDeletes Bob + cascades tokens -> 200 OK!"]
```

Look how cleanly Fastify stacks both bouncers in **ONE single line** on every admin route:
```js
preHandler: [fastify.authenticate, fastify.requireAdmin]
```
- Fastify runs **Bouncer #1 (`authenticate`)** first -> if it fails (`401`), Bouncer #2 never even runs!
- If Bouncer #1 passes -> Fastify runs **Bouncer #2 (`requireAdmin`)** -> if Alice is only a `'USER'`, it stops right there with **`403 Forbidden`** and the route handler NEVER executes!

---

## Step 3 — Real Hacker Story #1: The #1 Vulnerability in the World (Broken Access Control!)

On the **OWASP Top 10** list of the most dangerous web vulnerabilities on Earth, **#1 is NOT SQL Injection anymore — it is Broken Access Control (including IDOR / BOLA)!**

### Real-World Disaster: The "Hidden Button" Illusion (Peloton 2021 / Parler 2021)
Many junior teams make this exact mistake:
1. In React (`services/frontend`), they write:
   ```jsx
   {user.globalRole === 'ADMIN' && <button onClick={deleteUser}>Delete User</button>}
   ```
2. They test it in Chrome as a regular `USER`, see no "Delete" button, and say *"Nice, it's secure!"*
3. **5 seconds later, a hacker skips Chrome completely** and fires raw `curl` with their normal `USER` JWT:
   ```bash
   curl -X DELETE http://localhost:4000/rbac/admin/users/<victim-uuid> \
     -H "Authorization: Bearer <NORMAL_USER_JWT>"
   ```
4. If the backend forgot `fastify.requireAdmin`, the server happily **deletes the entire database**!

> **Golden Security Law:** *Frontend role checks (`user.globalRole === 'ADMIN'`) are ONLY for **UI/UX** (hiding buttons users can't use). **100% of real security enforcement MUST live on the backend** (`preHandler: [fastify.authenticate, fastify.requireAdmin]`)!*

---

## Step 4 — Real Hacker Story #2: The "Ghost Admin" (Stale JWT) Attack!

> **🏆 GENIUS DEFENSE INSIGHT!** Dropping this during your 42 evaluation immediately separates you from 99% of students!

Remember Task 2: our Access JWT is **stateless** and lives for **15 minutes**, containing `{ sub: bob-id, role: "ADMIN", exp: +15m }`.

Now watch a **real security bug** happen in real time:

```mermaid
flowchart TD
    T1["10:00 AM — Bob (an ADMIN) logs in\nGets valid 15-min Access JWT with role: 'ADMIN'"] --> T2["10:02 AM — Team catches Bob misbehaving!\nSuper-Admin demotes Bob to 'USER' in auth.users!"]
    T2 --> T3["10:03 AM — Angry Bob fires:\nDELETE /rbac/admin/users/alice-id\nusing his 10:00 AM JWT (still valid for 12 more mins!)"]
    T3 --> BAD["NAIVE SERVER (checks ONLY request.user.role from JWT!):\nSees 'ADMIN' inside JWT -> DELETES ALICE!!\nBob stays a Ghost Admin for 12 minutes!"]
    T3 --> GOOD["OUR SERVER (requireAdmin queries auth.users LIVE!):\nSELECT global_role FROM auth.users WHERE id = bob-id\nSees 'USER' in Postgres -> 403 FORBIDDEN INSTANTLY!"]
```

**Why is this SO clean and smart?**
- For **normal high-traffic routes** (chat, viewing rooms), checking the stateless JWT is blazing fast (`0.01ms`, zero DB queries).
- For **high-privilege Admin routes** (`/rbac/admin/*`), traffic is tiny (maybe a few clicks per hour!), so doing **1 tiny `SELECT global_role FROM auth.users WHERE id = $1` inside `requireAdmin`** costs almost zero performance AND **completely kills the 12-minute Ghost Admin attack!**
- Even better: if an Admin **deletes** Bob's account completely, the live DB query sees `0 rows` and rejects Bob's old JWT with `401` immediately too!

---

## Step 5 — Two Classic RBAC Traps (And Our Bulletproof Guardrails!)

### Trap #1 — The "Chicken-and-Egg" Admin Problem
Look at our system right now:
- `POST /auth/register` ALWAYS sets `global_role = 'USER'` (**Principle of Least Privilege**).
- `PATCH /rbac/admin/users/:userId` requires an `ADMIN` to promote someone to `ADMIN`.
- **Question:** On a brand-new empty PostgreSQL database during your 42 evaluation, **how does the VERY FIRST `ADMIN` ever get created?!**

**Our Clean Solution — `ADMIN_BOOTSTRAP_EMAIL`:**
- We add an optional env variable `ADMIN_BOOTSTRAP_EMAIL` (e.g. `admin@syncspace.local` — and later stored in **Vault** in Task 6!).
- When someone registers in `POST /auth/register` whose lowercase email matches `ADMIN_BOOTSTRAP_EMAIL`, PostgreSQL automatically creates them as **`'ADMIN'`** instead of `'USER'`!
- Zero manual `psql` hacking needed to demo your Admin Panel to evaluators!

### Trap #2 — "Admin Suicide" / Last-Admin Lockout!
Imagine you only have **1 `ADMIN`** (`superadmin`) in the whole SyncSpace platform. By accident (or a frontend bug), `superadmin` calls:
- `PATCH /rbac/admin/users/<superadmin-id>` with `{ "globalRole": "USER" }`, OR
- `DELETE /rbac/admin/users/<superadmin-id>`!

**Disaster:** Zero admins are left on the entire platform! Nobody can ever administer SyncSpace again!

**Our 2 Clean Guardrails inside `src/routes/rbac.js`:**
1. **No Self-Demotion / Self-Deletion:** `if (targetUserId === request.user.sub)` -> reject demoting or deleting yourself with **`400 Bad Request`** (`"Admins cannot demote or delete their own account"`).
2. **Last-Admin Protection:** Before demoting or deleting ANY admin, check `SELECT COUNT(*) FROM auth.users WHERE global_role = 'ADMIN'` — if `count <= 1`, reject with **`400 Bad Request`** (`"Cannot remove the last remaining admin"`).

### Trap #3 — Bad UUID Crash (`22P02` PostgreSQL Error!)
What if a hacker sends `DELETE /rbac/admin/users/not-a-uuid`?
- Without validation, PostgreSQL throws `invalid input syntax for type uuid` -> ugly **`500 Internal Server Error`**!
- **Our Fix:** Put `params: { type: 'object', properties: { userId: { type: 'string', format: 'uuid' } } }` in Fastify's Stage-1 JSON Schema! Invalid UUIDs are cleanly rejected with **`400 Bad Request`** before PostgreSQL is even touched!

---

## High-Level Preview: How Tiny & Clean Task 4 Practice Is!

Because Dev 3 already built Layer 2 (`RoomRoleGuard`), Task 4 adds **ONLY 1 brand-new file** (`src/routes/rbac.js`) and tiny updates to 4 existing files — **zero new npm packages needed!**

| File | Status | What Changes in Task 4 |
| :--- | :--- | :--- |
| `src/config.js` | **[REUSED]** | Add optional `adminBootstrapEmail` (`ADMIN_BOOTSTRAP_EMAIL`, lowercased) |
| `src/hooks/auth.js` | **[REUSED]** | Add **`fastify.requireAdmin`** (`preHandler` bouncer doing live DB check on `auth.users.global_role` -> `403`!) |
| `src/routes/auth.js` | **[REUSED]** | In `POST /auth/register`: if `email === fastify.config.adminBootstrapEmail`, create as `'ADMIN'` (else `'USER'`) |
| `src/routes/rbac.js` | **[NEW!]** | Complete Admin User CRUD protected by `[fastify.authenticate, fastify.requireAdmin]`:<br>• `GET /rbac/admin/users` (list all users — no `password_hash`!)<br>• `PATCH /rbac/admin/users/:userId` (edit `displayName` / `username` / `globalRole`, blocks self-demotion & last-admin lockout!)<br>• `DELETE /rbac/admin/users/:userId` (delete user -> cascades to `auth.refresh_tokens`, blocks self-delete!) |
| `src/app.js` | **[REUSED]** | 1 line: `await fastify.register(rbacRoutes);`! |

**Live Hack Labs Waiting for You in Task 4 Practice:**
- **Lab A (Broken Access Control Hack!):** Log in as regular `USER` `alice` -> try `GET /rbac/admin/users` & `DELETE /rbac/admin/users/<bob-id>` -> watch **`403 Forbidden`** slam the door!
- **Lab B (Bootstrap Admin + Full CRUD + Cascade Proof!):** Register `admin@syncspace.local` -> watch it auto-become `'ADMIN'` -> list all users (`200`) -> promote `bob` to `'ADMIN'` -> delete a test user & prove in `psql` that their `auth.refresh_tokens` vanished automatically!
- **Lab C (The Ghost Admin Stale-JWT Hack!):** Log in as newly promoted `bob` (`role: "ADMIN"` in his 15-min JWT!) -> have `superadmin` demote `bob` back to `'USER'` -> immediately try calling `GET /rbac/admin/users` with `bob`'s STILL-VALID 15-min Admin JWT -> watch your live DB check bust Ghost-Admin Bob with **`403 Forbidden`** instantly!

---

## 5 Genius Sentences to Drop in Your 42 Evaluation Defense

1. *"Broken Access Control is OWASP's #1 web vulnerability — hiding Admin buttons in React is only UX, so every admin route enforces `preHandler: [fastify.authenticate, fastify.requireAdmin]` on the backend."*
2. *"`401 Unauthorized` means Authentication failed (missing/invalid/expired JWT — we don't know who you are); `403 Forbidden` means Authorization failed (we verified who you are, and your role isn't allowed here)."*
3. *"Our `requireAdmin` guard intentionally checks `auth.users.global_role` live in PostgreSQL rather than trusting the stateless JWT claim alone — completely eliminating the 15-minute 'Ghost Admin' window if an admin is demoted or deleted mid-session."*
4. *"SyncSpace uses clean Dual-Layer RBAC across microservices without duplicating tables: `services/auth` owns Global Roles (`ADMIN`/`USER`) and Admin User CRUD, while `services/backend`'s `RoomRoleGuard` owns Per-Room Roles (`OWNER`/`MODERATOR`/`MEMBER`) and honors our verified `globalRole === 'ADMIN'` override via `/internal/verify`."*
5. *"We prevent admin lockout by blocking self-demotion, self-deletion, and removal of the last admin, and solve first-admin initialization cleanly via `ADMIN_BOOTSTRAP_EMAIL` instead of hardcoding accounts or running manual SQL."*

---

## Task 4 Validation Quiz (5 Short Questions — Answer Right Below Each!)

*(Answer in your own simple words right below each question. If you scroll up, just note it honestly — once validated, we jump straight into **Task 4: Global RBAC & Admin CRUD (Practice)**!)*

1. **`401` vs `403` (The 2-Bouncer Gate):** Alice has a **valid, non-expired** Access JWT with `role: "USER"`, and she calls `DELETE /rbac/admin/users/<bob-id>`. Which exact HTTP status code does she get (`401` or `403`), which bouncer stopped her (`authenticate` or `requireAdmin`), and why?

answer:
she gets 403 forbidden because of the bouncer requireAdmin, the first bouncer did not stop her because she is authenticated with her JWT that is why she did not get 401.

2. **Why React Buttons Aren't Security:** Yasser already hides the "Admin Panel" button in React whenever `user.globalRole !== 'ADMIN'`. Why would our platform STILL get hacked (OWASP #1!) if we skipped `fastify.requireAdmin` on the backend?

answer:
normal users uses the UI, hackers uses curl! they reach the backend directly and find no `fastify.requireAdmin`. I think that ui could be bypassed via dev tools in the browser also even if I do not understand how. (I just said that last info)

3. **The Ghost Admin (Stale JWT) Attack:** Bob is an `ADMIN` who logged in at 10:00 AM (so his 15-min JWT says `"role": "ADMIN"`). At 10:02 AM, Bob is demoted to `"USER"` in PostgreSQL. At 10:03 AM, Bob tries to delete Alice using his 10:00 AM JWT. Why does a naive JWT-only check fail here, and how does OUR `requireAdmin` stop Bob instantly?

answer:
requireAdmin queries the database to get real currect user role, if we checked only the stateless JWT Bob will stay an admin for extra 12 minutes.

4. **Chicken-and-Egg + Last-Admin Lockout:** **(a)** If `/auth/register` always creates normal `USER`s, how does the very first `ADMIN` get created on a fresh database? **(b)** Name one guardrail we put on `PATCH` / `DELETE /rbac/admin/users/:userId` so an admin can't accidentally lock everyone out of the Admin Panel!

answer:
a: Once server start it will will query the data base to create an Admin user using the adminBootstrapEmail.
b: we check on admin counts if it is <= 1 we regect the action, or if the userId of the client matches the userId to be deleted we also regect it

5. **Dual-Layer RBAC Across Microservices:** Explain in 2 sentences how **your `services/auth`** and **Dev 3's `services/backend`** work together to give SyncSpace BOTH global permissions AND per-room permissions without creating duplicate room tables!

answer:
He have the rooms roles layer, and I override it with the global roles layer. this way we have two layers in the project. (dual layer)


---

## Grading & Corrections (`4.8 / 5` — 96% — CRUSHED IT! Zero Scroll-Ups!)

**Task 4 Theory is VALIDATED!** Unlocked: **`04_global_rbac_admin_crud_practice.md`**

| Q# | Score | Verdict & Notes |
| :-: | :-: | :--- |
| **1** | **1.0 / 1** | **10/10!** Exact right code (`403 Forbidden`) and exact right reason (`authenticate` passed her valid JWT, so `requireAdmin` stopped her). |
| **2** | **1.0 / 1** | **10/10!** And your instinct about Chrome DevTools is **100% right** — anyone can open the DevTools Console tab and run `fetch('/api/rbac/admin/users/...', { method: 'DELETE', headers: { Authorization: 'Bearer ...' } })` straight from the browser without even using `curl`! |
| **3** | **1.0 / 1** | **10/10!** Live DB lookup inside `requireAdmin` eliminates the 12-minute Ghost Admin window completely. |
| **4** | **0.8 / 1** | Part (b) = **10/10** (both `admin count <= 1` and self-delete/self-demote checks!). **One tiny polish on part (a):** the server does NOT insert a passwordless admin at startup — instead, when someone calls `POST /auth/register` using the email matching `ADMIN_BOOTSTRAP_EMAIL`, our register route assigns them `'ADMIN'` instead of `'USER'`! |
| **5** | **1.0 / 1** | **10/10!** Clean Dual-Layer RBAC across microservices (`services/backend` owns per-room roles and honors your `services/auth` global `ADMIN` override via `/internal/verify`). |

