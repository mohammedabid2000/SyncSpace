# Final report: direct messages

**Features:** Send a direct message, Read direct messages, live updates over WebSocket
**Branch:** `feature/direct-messages` (from `develop`)
**Date:** 2026-12-08

## Summary

Signed-in users can now send private messages to accepted friends and read their conversations. The backend stores the messages, tracks unread and read state, and serves paged history. The frontend Messages page used to say messaging was unavailable. It now has a conversation list and a chat thread with a composer. A friend's profile popup now has a **Message** button that opens the conversation.

## Feature 1: Send a direct message

| Item | Detail |
|---|---|
| Endpoint | `POST /api/direct-messages/:username` |
| Body | `{ "content": "text" }` |
| Validation | Content is trimmed and must be 1–2000 characters. Unknown body fields are rejected. |
| Rules | Only accepted friends can message each other: pending, blocked or no friendship returns `403`. Messaging yourself returns `400`, and an unknown user returns `404`. |
| Auth | `AuthGuard`. Without a valid token the request gets `401`. |
| Response `201` | `{ id, senderId, recipientId, text, sentAt, readAt, mine }`. Timestamps are epoch ms. |
| UI | Composer at the bottom of the thread. Enter or the send button sends. The button is disabled while a send is in flight or the draft is empty. A failed send keeps the draft and shows the error. |

## Feature 2: Read direct messages

| Item | Detail |
|---|---|
| Conversation list | `GET /api/direct-messages` returns one entry per partner, newest first: `{ user, lastMessage, unread }` |
| Read a conversation | `GET /api/direct-messages/:username?before=<messageId>&limit=<1-100>` returns `{ user, messages (oldest first), hasMore }` |
| Read state | Reading a conversation marks the other person's unread messages as read (`readAt`). Unread counts drop to 0. |
| Paging | Default page size is 50. `before` is a message-id cursor, ordered by `(createdAt, id)` so equal timestamps stay stable. A cursor from another conversation returns `404`. |
| History after unfriending | Existing history stays readable. Only sending requires friendship. |
| UI | Unread messages show a bold row and a red count badge. Messages you sent appear on the right in navy. The last message you sent shows "Seen" once it has been read. A **Load earlier messages** button appears when `hasMore` is true. New messages, unread counts and "Seen" update live over WebSocket (next section). On mobile the page shows one pane at a time, with a back button. |

## Live updates (WebSocket push, replacing polling)

| Item | Detail |
|---|---|
| Socket | `wss://<host>/ws/direct-messages?token=<access token>`. nginx's existing `/ws/` location proxies it to the backend's `/direct-messages` gateway, so nginx needs no change. A missing or invalid token closes the socket with `1008`. |
| Direction | Receive-only. Sending and reading stay on REST, which validates the request and then pushes the result. |
| `ready` | Sent once the token is verified. The client reloads the list and the open thread on every `ready`, because events sent while it was disconnected are not replayed. |
| `dm` | `{ kind, with, message }`. Goes to the recipient (`mine: false`) and to every tab of the sender (`mine: true`). `with` is always the other person. |
| `dm-read` | `{ kind, with, ids, readAt, byMe }`. Goes to the sender, which updates "Seen", and to the reader's other tabs (`byMe: true`), which clear the unread count. |
| Reading live | A message that arrives in the conversation you have open is marked read straight away, and the sender sees "Seen" right away. If the tab is hidden, the message is marked read when you come back to it. |
| Several instances | The existing Redis bus (`RoomEventBus`) gained a second channel, `syncspace:user-events`, so a push reaches sockets on any backend instance. Without `REDIS_URL` it stays on one instance, as room events do. |
| Reconnect | Exponential backoff from 0.5 s up to 10 s, with a fresh access token on every attempt. While reconnecting, the page shows "Reconnecting — new messages may be delayed". |

## Files changed

### Backend (`services/backend`)
- `prisma/schema.prisma`: new `DirectMessage` model and its relations on `User`. `prisma format` also realigned a few existing lines.
- `prisma/migrations/20261208_social_direct_messages/migration.sql`: creates the `direct_messages` table with foreign keys that cascade on user delete. It adds indexes on `(sender_id, recipient_id, created_at)` and `(recipient_id, read_at)`. The name makes it sort after the existing `20261208_room_*` migrations.
- `src/direct-messages/`: new module.
  - `direct-messages.service.ts`: send, read and conversations. The conversation list uses a single `DISTINCT ON` query.
  - `direct-messages.controller.ts`: the three routes.
  - `dto/send-direct-message.dto.ts` and `dto/read-direct-messages.query.ts`: validation.
  - `direct-messages.module.ts`
  - `direct-messages.service.spec.ts` and `direct-messages.controller.spec.ts`: 22 unit tests, 4 of them for push events.
- `src/direct-messages/direct-messages.gateway.ts`: WebSocket gateway at `/direct-messages`. It tracks each user's open sockets and has `notify(userId, event)`.
- `src/direct-messages/direct-messages.gateway.spec.ts`: 5 tests.
- `src/realtime/room-event-bus.ts`: user-event channel (`publishUserEvent`, `onRemoteUserEvent`). `realtime.module.ts` exports the bus.
- `src/app.module.ts`: registers `DirectMessagesModule`.
- `test/app.e2e-spec.ts`: 5 new e2e tests:
  - the full send/read/unread/receipt/paging flow
  - the error cases
  - live `dm` and `dm-read` delivery over real sockets
  - socket rejection without a valid token
  - delivery across two app instances through Redis (runs only when `REDIS_URL` is set)

### Frontend (`services/frontend/src`)
- `social/directMessagesApi.ts`: API client and the `mergeMessages` helper.
- `social/directMessagesApi.test.ts`: 3 unit tests.
- `social/directMessageSocket.ts`: `useDirectMessageSocket` hook (connect, backoff, catch-up on reconnect) and pure helpers that apply pushed events to the list and thread.
- `social/directMessageSocket.test.ts`: 10 tests.
- `Pages/Messages.tsx`: the Messages page, rewritten.
- `Pages/Friends.tsx`: **Message** button in the friend profile popup.
- `main.tsx`: `/messages` is now wrapped in `SocialProvider` so the page can list friends.

### Docs
- `docs/frontend-api.md`: documents the new endpoints.
- `docs/reports/direct-messages.md`: this report.

## Verification

| Check | Result |
|---|---|
| Backend unit tests (`vitest run`) | 17 files, 163 tests passed |
| Backend e2e (`test:e2e`) against a throwaway Postgres 17 with all migrations applied | 20 passed and 1 skipped (the Redis-only test) |
| Backend e2e with a throwaway Redis 7 (`REDIS_URL` set) | 21 passed, including cross-instance delivery |
| `prisma validate` / migration drift check for `direct_messages` | Valid, no drift |
| Backend `npm run build` and `npm run lint` | Pass. No warnings in the new files. |
| Frontend unit tests | 10 files, 93 tests passed |
| Frontend typecheck and ESLint on the new and changed files | Clean |
| Frontend production build (`docker build services/frontend`) | Pass |

### Not verified
- **Manual browser check of the Messages page.** The local `syncspace-test` stack was already unhealthy before this work: Vault is sealed, so the backend crash-loops reading its secrets and nginx cannot find the backend. Unseal Vault, then rebuild `backend`, `backend-migrate` and `frontend` and try the page.
- Pre-existing problems I left alone: a TypeScript error in `src/realtime/presence.service.spec.ts`, local `tsc` errors in `RoomBrowser.tsx` because `@m1k1o/neko` is not installed in local `node_modules`, and schema drift on `refresh_tokens` / `users.password_hash` from older migrations.

## Deploying

The `backend-migrate` service runs `prisma migrate deploy` and applies the new migration automatically. No new environment variables or services are needed.

## Limitations and follow-ups

- Events sent while a client is disconnected are not replayed. The client reloads on reconnect instead, which covers it.
- The DM socket has no server-side ping. Behind nginx (`proxy_read_timeout 1h`), a socket idle for an hour is dropped and the client reconnects and catches up. Adding a ping would avoid that.
- **No rate limiting on sending.** `@nestjs/throttler` would be the natural fit.
- No edit, delete or typing indicator for DMs yet. There is no global unread badge in the nav yet either; the data for one already comes from `GET /api/direct-messages`.
