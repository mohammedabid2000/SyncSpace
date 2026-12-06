# Connecting the frontend to the API

The frontend still runs on fixtures (`src/data/*`) and a local mock session
(`src/auth/session.ts`). Every route it needs already exists on the backend.
This page says which route feeds which screen.

## Base URLs

Everything goes through nginx (`infra/nginx/conf.d/default.conf.template`):

| From the browser   | Goes to                   |
| ------------------ | ------------------------- |
| `/api/auth/...`    | auth service `/auth/...`  |
| `/api/...`         | backend `/...`            |
| `wss://host/ws/rooms/<roomId>?token=<accessToken>` | backend WebSocket |

In the frontend: `VITE_API_URL=/api` (already the default in
`GoogleAuthOption.tsx`) and `VITE_REALTIME_URL=/ws`.

## Auth: do this first

Every backend route needs `Authorization: Bearer <accessToken>`.

- `POST /api/auth/register` `{ username, email, password }`
- `POST /api/auth/login` `{ identifier, password }` (identifier is a username or an email)
  returns `{ accessToken, tokenType: "Bearer", expiresIn: 900, user }` and sets
  an HttpOnly refresh cookie.
- `POST /api/auth/refresh` (no body, send cookies) returns a new `accessToken`.
  The access token lasts 15 minutes: on a 401, call refresh once, then retry.
- `POST /api/auth/logout`, `GET /api/auth/me`

Keep `accessToken` in memory (or in the `Session` object), never the refresh
token. Use `credentials: "include"` on the auth calls so the cookie travels.

A small helper is enough:

```ts
const API = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${getAccessToken()}`,
      ...init.headers,
    },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? (undefined as T) : res.json();
}
```

## Rooms: `Pages/Rooms.tsx`, `Pages/Room.tsx`

| Method & path                          | Body                                   | Who                |
| -------------------------------------- | -------------------------------------- | ------------------ |
| `GET /rooms`                           | public rooms + rooms you are in        | any user           |
| `POST /rooms`                          | `{ name, description?, isPrivate? }`   | any user           |
| `GET /rooms/:id`                       |                                        | any user           |
| `PATCH /rooms/:id`                     | `{ name?, description?, isPrivate? }`  | owner              |
| `DELETE /rooms/:id`                    |                                        | owner              |
| `POST /rooms/:id/join`                 |                                        | any user           |
| `POST /rooms/:id/leave`                |                                        | member             |
| `PATCH /rooms/:id/members/:userId/role`| `{ role: "OWNER" \| "MODERATOR" \| "MEMBER" }` | owner      |
| `DELETE /rooms/:id/members/:userId`    |                                        | owner, moderator   |
| `GET /rooms/:id/neko-connection`       |                                        | member (virtual browser) |

## Messages: `Pages/Messages.tsx`, room chat

- History: `GET /rooms/:id/messages` returns
  `[{ id, author, text, sentAt, status: "sent" }]`, the same shape as the
  realtime `ChatMessage`.
- Live: open the WebSocket above. `useRoomChannel` already switches from
  tab-to-tab to WebSocket when `VITE_REALTIME_URL` is set.
  **To do:** `socketUrl()` in `src/realtime/socketTransport.ts` does not add
  `?token=` yet. Browsers cannot set headers on a WebSocket, so the backend
  reads the token from the query string; without it the socket is refused.

## Friends: `Pages/Friends.tsx`, `social/SocialProvider.tsx`

| Method & path               | Body                                     |
| --------------------------- | ---------------------------------------- |
| `GET /friends`              |                                          |
| `GET /friends/requests`     | incoming and outgoing pending requests   |
| `GET /friends/search?q=bob` | up to 20 users                           |
| `POST /friends/request`     | `{ targetUserId }` or `{ targetUsername }` |
| `PATCH /friends/:id/accept` |                                          |
| `PATCH /friends/:id/block`  |                                          |
| `DELETE /friends/:id`       | remove a friend or cancel a request      |

`:id` is the friendship id, not the user id.

## Users: profile and account screens

| Method & path       | Returns                                                         |
| ------------------- | --------------------------------------------------------------- |
| `GET /users`        | `{ id, username, displayName, avatar, createdAt }[]` (no email unless you are admin) |
| `GET /users/:id`    | the same; your own profile also has `email`                      |
| `PATCH /users/:id`  | `{ displayName?, avatar? }`, only your own profile. Change username/email through auth, not here: the backend copies them from the token |
| `DELETE /users/:id` | delete your own profile                                         |

Use `/friends/search` to find people, not `GET /users`. There is no route that
deletes every user.

Fields the frontend's `Account` / `Person` types need that the API does not
return yet (e.g. presence) should stay on fixtures for now; tell the backend
team if a screen needs one.
