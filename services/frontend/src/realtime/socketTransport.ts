import { readAccessToken } from "../auth/session";
import { closeSocket, onPageLeave } from "./closeSocket";
import type { CreateTransport, RoomEvent, TransportOptions } from "./types";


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
        return;
      }
    };

    socket.onclose = (event) => {
      if (event.code === 4004) handlers.onEvent({ kind: "room-closed" });
      else handlers.onStatus("closed");
    };

    const shutdown = (immediately: boolean) => {
      removePageLeave();
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ kind: "leave", name: me.name }));
      }
      closeSocket(socket, immediately);
    };
    const removePageLeave = onPageLeave(() => shutdown(true));

    return {
      send: (event) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
        else if (socket.readyState === WebSocket.CONNECTING) queue.push(event);
      },
      close: () => shutdown(false),
    };
  };
}
