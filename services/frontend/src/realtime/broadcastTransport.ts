import type { CreateTransport, RoomEvent, TransportOptions } from "./types";

// Live sync between browser tabs, with no server involved.
//
// This is how the room is developed and demonstrated before Dev 3's WebSocket
// gateway exists: open the same room in two tabs and chat, cursors, roles and
// presence all move in both. Every message that crosses this channel has the
// exact shape it will have on the wire, so switching to the real socket is a
// change of transport and nothing else.

interface Envelope {
  /** Who sent it — so a tab never applies the echo of its own post. */
  from: string;
  event: RoomEvent;
}

export const createBroadcastTransport: CreateTransport = (
  { roomId, me }: TransportOptions,
  handlers,
) => {
  const channel = new BroadcastChannel(`syncspace.room.${roomId}`);
  const post = (event: RoomEvent) => channel.postMessage({ from: me.name, event } satisfies Envelope);

  channel.onmessage = (message: MessageEvent<Envelope>) => {
    const envelope = message.data;
    if (!envelope || envelope.from === me.name) return;

    handlers.onEvent(envelope.event);

    // Answer a newcomer's "join" with who we are. The reply is a `presence`,
    // never another `join`, so two tabs cannot greet each other forever.
    if (envelope.event.kind === "join") {
      post({ kind: "presence", participants: [me] });
    }
  };

  handlers.onStatus("open");
  post({ kind: "join", participant: me });

  return {
    send: post,
    close: () => {
      post({ kind: "leave", name: me.name });
      channel.onmessage = null;
      channel.close();
      handlers.onStatus("closed");
    },
  };
};
