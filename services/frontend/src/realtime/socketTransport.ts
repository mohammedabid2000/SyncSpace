import type { CreateTransport, RoomEvent, TransportOptions } from "./types";

// WebSocket transport — the one Dev 3's messaging service will serve.
//
// Set VITE_REALTIME_URL and `createTransport` picks this instead of the
// tab-to-tab channel; nothing above the transport layer changes. The hook owns
// reconnection, so a drop here is reported as "closed" and not retried locally.

function socketUrl(base: string, roomId: string): string {
  const url = new URL(base, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  url.pathname = `${url.pathname.replace(/\/$/, "")}/rooms/${encodeURIComponent(roomId)}`;
  return url.toString();
}

export function createSocketTransport(base: string): CreateTransport {
  return ({ roomId, me }: TransportOptions, handlers) => {
    const socket = new WebSocket(socketUrl(base, roomId));
    /** Events sent before the socket opened, flushed on open. */
    const queue: RoomEvent[] = [];

    handlers.onStatus("connecting");

    socket.onopen = () => {
      handlers.onStatus("open");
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
    // start a new one after the backoff.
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
