# SyncSpace — Frontend

React SPA for SyncSpace: rooms, chat, friends, and the virtual browser.

## Stack

| | |
| --- | --- |
| Framework | React 19 + TypeScript (strict) |
| Build | Vite 8 |
| Styling | Tailwind CSS v4 — theme in `src/index.css` |
| Routing | React Router 8 |
| Icons | Lucide |
| Tests | Vitest + Testing Library |
| Serving | nginx in Docker, port 3000 |

## Install

```bash
npm install
```

## Run

```bash
npm run dev
```

Opens on http://localhost:5173.

| Command | Does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm test` | Run the tests once |
| `npm run test:watch` | Tests in watch mode |
| `npm run typecheck` | `tsc -b`, no emit |
| `npm run lint` | ESLint |

## Routes

| Route | Page | Auth |
| --- | --- | --- |
| `/` | Landing | public |
| `/signin` | Sign in | public |
| `/signup` | Sign up | public |
| `/privacy` | Privacy policy | public |
| `/terms` | Terms of service | public |
| `/design-system` | Component reference | public |
| `/home` | Profile, create or join a room | signed in |
| `/rooms` | Browse public rooms | signed in |
| `/room/:roomId` | Room: virtual browser, chat, people | signed in |
| `/friends` | Friends, requests, search | signed in |
| `/messages` | Direct messages (`?with=<name>`) | signed in |
| `*` | 404 | public |

Signed-in routes sit behind `RequireAuth`. Opening one while signed out redirects to `/signin?next=<route>`.

## Environment

All optional — the app runs without a backend.

| Variable | Default | Used for |
| --- | --- | --- |
| `VITE_API_URL` | `/api` | REST base URL |
| `VITE_GOOGLE_AUTH_URL` | `${VITE_API_URL}/auth/google` | OAuth redirect |
| `VITE_REALTIME_URL` | *unset* | WebSocket base. Unset = rooms sync between browser tabs instead |

## Layout

```
src/
  Pages/       one file per route
  components/  shared UI (Button, Card, PopUp, Tabs…)
  auth/        session, route guards, sign-in form
  rooms/       virtual browser overlay, sidebar, room actions
  realtime/    room channel: transports, reducer, hook
  social/      friends and direct messages state
  data/        domain types, repositories, fixtures
```

Components never call the network directly — they read through `data/`. Replacing fixtures with real endpoints means editing `data/people.ts`, `data/rooms.ts` and the providers, nothing else.
