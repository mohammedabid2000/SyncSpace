import type { ChatMessage, Participant, RoomRole } from "../data/types";

// The wire format between a room and everyone in it.
//
// Nothing above this file knows whether the events arrive over a WebSocket, a
// WebRTC data channel, or (today, with no server) a BroadcastChannel between tabs.

export type RoomEvent =
  | { kind: "member-kicked"; userId: string }
  | { kind: "browser-controller"; userId: string }
  | { kind: "room-closed" }
  | { kind: "host-changed"; userId: string }
  /** Someone said something in the room chat. */
  | { kind: "chat"; message: ChatMessage }
  /** A pointer moved, in stream coordinates (0..1). */
  | { kind: "cursor"; name: string; x: number; y: number }
  /** Full participant list — sent on join so a newcomer sees everyone at once. */
  | { kind: "presence"; participants: Participant[] }
  /** One participant arrived. */
  | { kind: "join"; participant: Participant }
  /** One participant left. */
  | { kind: "leave"; name: string }
  /** The host changed what someone may do. */
  | { kind: "role"; name: string; role: RoomRole }
  /** Someone is typing in the chat. */
  | { kind: "typing"; name: string }
  /** The virtual browser was started or stopped. */
  | { kind: "browser"; started: boolean };

export type ConnectionStatus = "connecting" | "open" | "reconnecting" | "closed";

export interface Transport {
  send: (event: RoomEvent) => void;
  close: () => void;
}

export interface TransportHandlers {
  onEvent: (event: RoomEvent) => void;
  onStatus: (status: ConnectionStatus) => void;
}

export interface TransportOptions {
  roomId: string;
  /** Our own participant record, announced on connect. */
  me: Participant;
}

export type CreateTransport = (
  options: TransportOptions,
  handlers: TransportHandlers,
) => Transport;

/** Message and cursor ids. `randomUUID` needs a secure context, so fall back. */
export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
