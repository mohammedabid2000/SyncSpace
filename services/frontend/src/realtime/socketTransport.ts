import { readAccessToken } from "../auth/session";
import type { CreateTransport, RoomEvent, TransportOptions } from "./types";

// WebSocket transport, served by the backend's room gateway.
//
// Set VITE_REALTIME_URL and `createTransport` picks this instead of the
// tab-to-tab channel; nothing above the transport layer changes. The hook owns
// reconnection, so a drop here is reported as "closed" and not retried locally.
//
// The backend checks the access token once, when the socket opens, and closes
// it with 1008 if the token is missing or invalid. Browsers cannot set headers
// on a WebSocket, so the token goes in the URL as ?token=. It is read on every
// connect, so each reconnect uses the latest (refreshed) token.

export type TokenSource = () => string | null;

function socketUrl(base: string, roomId: string, token: string): string {
  const url = new URL(base, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  url.pathname = `${url.pathname.replace(/\/$/, "")}/rooms/${encodeURIComponent(roomId)}`;
  url.searchParams.set("token", token);
  return url.toString();
}

export function createSocketTransport(
  base: string,
  getToken: TokenSource = readAccessToken,
): CreateTransport {
  return ({ roomId, me }: TransportOptions, handlers) => {
    const token = getToken();

    // Without a token the backend would only reject the socket. Report the
    // attempt as closed, after the caller has stored the transport, so the hook
    // retries on its usual backoff and connects once a token is available.
    if (!token) {
      handlers.onStatus("connecting");
      let closed = false;
      queueMicrotask(() => {
        if (!closed) handlers.onStatus("closed");
      });
      return {
        send: () => {},
        close: () => {
          closed = true;
        },
      };
    }

    const socket = new WebSocket(socketUrl(base, roomId, token));
    /** Events sent before the socket opened, flushed on open. */
    const queue: RoomEvent[] = [];

    handlers.onStatus("connecting");

    socket.onopen = () => {
      handlers.onStatus("open");
      // The server takes our name, photo and role from our profile, not from here.
      socket.send(JSON.stringify({ kind: "join", participant: me }));
      for (const event of queue.splice(0)) socket.send(JSON.stringify(event));
    };

    socket.onmessage = (message: MessageEvent<string>) => {
      try {
        handlers.onEvent(JSON.parse(message.data) as RoomEvent);
      } catch {
        // A frame we cannot parse is not worth tearing the room down for
      }
    };

    // Both paths mean the same thing to the hook: this transport is finished,
    // start a new one after the backoff (which reads a fresh token).
    socket.onerror = () => handlers.onStatus("closed");
    socket.onclose = () => handlers.onStatus("closed");

    return {
      send: (event) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
        else if (socket.readyState === WebSocket.CONNECTING) queue.push(event);
      },
      close: () => {
        socket.onclose = null;
        socket.onerror = null;
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ kind: "leave", name: me.name }));
        }
        socket.close();
      },
    };
  };
}
