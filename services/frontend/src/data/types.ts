// Domain types shared by the whole app.
// These describe what the UI works with — not what any single endpoint returns —
// so wiring a real backend means mapping into these, not changing every component.

/** A person, as the UI needs them. `name` is the identity used across the app. */
export interface Person {
  name: string;
  photo?: string;
  online: boolean;
}

/** The signed-in user. */
export interface Account {
  id?: string;
  username?: string;
  name: string;
  email: string;
  photo?: string;
  cover?: string;
  globalRole?: "USER" | "ADMIN";
}

/** Friendship direction, from the signed-in user's point of view. */
export type FriendshipStatus = "friend" | "incoming" | "outgoing";

/**
 * What a participant may do with the virtual browser.
 * - host: owns the room, grants and revokes control
 * - controller: mouse and keyboard reach the remote browser
 * - spectator: watches and chats only
 */
export type RoomRole = "host" | "controller" | "spectator";

export const ROOM_ROLE_LABEL: Record<RoomRole, string> = {
  host: "Host",
  controller: "Controller",
  spectator: "Spectator",
};

/** Someone inside a room. */
export interface Participant extends Person {
  role: RoomRole;
  userId?: string;
}

export type RoomVisibility = "public" | "private";

export interface Room {
  id: string;
  name: string;
  visibility: RoomVisibility;
  /** Name of the person who owns the room. */
  hostName: string;
  hostId?: string;
  description?: string | null;
  peopleLimit?: number;
  participantCount: number;
  maxMembers?: number | null;
  browserStarted?: boolean;
  members?: { userId: string; name: string; username?: string; role: "OWNER" | "MODERATOR" | "MEMBER" }[];
  /** Epoch ms — rooms are listed newest first. */
  createdAt: number;
  /** What the virtual browser is showing, when it is running. */
  nowPlaying?: string;
}

/** Delivery state of a message the local user sent. */
export type DeliveryStatus = "pending" | "sent" | "failed";

/** One message in a room's chat. */
export interface ChatMessage {
  /** Stable id — used to de-duplicate the echo of our own optimistic send. */
  id: string;
  author: string;
  text: string;
  /** Epoch ms. Chat is ordered by this, then by id. */
  sentAt: number;
  status?: DeliveryStatus;
}

/** One message in a one-to-one conversation. */
export interface DirectMessage {
  id: string;
  text: string;
  sentAt: number;
  outgoing: boolean;
}

/** Where another participant's pointer is, in stream coordinates (0..1). */
export interface RemoteCursor {
  name: string;
  /** 0..1 across the stream width. */
  x: number;
  /** 0..1 down the stream height. */
  y: number;
  /** Epoch ms of the last update — used to fade idle cursors out. */
  at: number;
}

/** Clock time for a message bubble, e.g. "8:31 PM". */
export function formatTime(sentAt: number): string {
  return new Date(sentAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** "12 min ago" / "2 h ago" — for the public room list. */
export function formatAge(createdAt: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - createdAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
