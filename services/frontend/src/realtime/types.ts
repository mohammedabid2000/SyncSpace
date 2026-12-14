import type { ChatMessage, Participant, RoomRole } from "../data/types";


export type RoomEvent =
  | { kind: "member-kicked"; userId: string }
  | { kind: "browser-controller"; userId: string }
  | { kind: "room-closed" }
  | { kind: "host-changed"; userId: string }
  | { kind: "profile-updated"; userId: string; name: string; photo?: string | null }
  | { kind: "chat"; message: ChatMessage }
  | { kind: "cursor"; name: string; x: number; y: number }
  | { kind: "presence"; participants: Participant[] }
  | { kind: "join"; participant: Participant }
  | { kind: "leave"; name: string; userId?: string }
  | { kind: "role"; name: string; role: RoomRole; userId?: string }
  | { kind: "typing"; name: string }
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
  me: Participant;
}

export type CreateTransport = (
  options: TransportOptions,
  handlers: TransportHandlers,
) => Transport;

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
