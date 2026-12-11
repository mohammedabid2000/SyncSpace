# Frontend API integration

The app uses the same-origin gateway for REST, room WebSockets, and the Neko client. Use the Compose gateway at `https://localhost:8443` or run Vite with the gateway up. Vite proxies these paths to `https://localhost:8443` by default. Set `SYNCSPACE_GATEWAY_URL` in the Vite environment to use another gateway.

| Frontend path | Gateway destination |
| --- | --- |
| `/api/auth/…` | Auth service `/auth/…` |
| `/api/…` | NestJS backend |
| `/ws/rooms/:id` | Authenticated NestJS room WebSocket |
| `/neko/:sessionId/…` | Neko session |

## Auth and profiles

Sign-up registers the account and then signs in. The frontend keeps the access token in memory. The auth service sets an HttpOnly refresh cookie and returns a fresh access token on page load or after a protected REST request returns 401. Google OAuth returns to the app through the same cookie-based session restore.

Profile edits call `PATCH /api/users/:id` with the display name and avatar URL. The account's username and email come from auth.

## Rooms

The room screens use `GET /api/rooms` for browsing public rooms, `POST /api/rooms` to create one, and `PATCH /api/rooms/:id` for owner edits. Opening a public room joins it if needed. Leaving calls `POST /api/rooms/:id/leave`. When the owner is the last member, leaving closes the room.

The frontend loads chat history from `GET /api/rooms/:id/messages` and connects to the room WebSocket with the access token for live chat and presence. **Start the browser** requests `GET /api/rooms/:id/neko-connection`. The Neko client SDK uses the room credentials to connect automatically and renders the stream directly in the room panel.

Private rooms require existing membership. The API has no private invite redemption route. The gateway supports public room links.

## Friends and messages

The Friends screen loads `GET /api/friends` and `GET /api/friends/requests` and queries `GET /api/friends/search`. It sends requests through `POST /api/friends/request`, accepts them through `PATCH /api/friends/:id/accept`, and removes a friendship or declines a request through `DELETE /api/friends/:id`. The last two routes use friendship IDs.

Live and persisted chat is available inside rooms.

The Messages screen (`/messages`, optionally `?with=<username>`) uses the direct-message API. `GET /api/direct-messages` lists conversations with the last message and an unread count. `GET /api/direct-messages/:username` reads a conversation oldest first and marks the other person's messages as read; pass `?before=<messageId>&limit=<1-100>` to load earlier history. `POST /api/direct-messages/:username` with `{ "content": "..." }` sends a message (1–2000 characters, accepted friends only). Updates are pushed, not polled. The page keeps a WebSocket open to `/ws/direct-messages?token=<access token>`. After a `{ "kind": "ready" }` frame, the backend pushes `{ "kind": "dm", "with": <other user>, "message": ... }` for every message sent or received, including your own from other tabs. It pushes `{ "kind": "dm-read", "with": <username>, "ids": [...], "readAt": <ms>, "byMe": <bool> }` when messages are read. The socket only receives; sending and reading stay on REST. On every (re)connect the page reloads the list and the open thread, because events sent while it was disconnected are not replayed. With `REDIS_URL` set, events reach sockets on any backend instance.
