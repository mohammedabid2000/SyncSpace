
export interface Person {
  name: string;
  username?: string;
  photo?: string;
  online: boolean;
}

export interface Account {
  id?: string;
  username?: string;
  name: string;
  email: string;
  photo?: string;
  cover?: string;
  globalRole?: "USER" | "ADMIN";
}

export type FriendshipStatus = "friend" | "incoming" | "outgoing";

export type RoomRole = "host" | "controller" | "spectator";

export const ROOM_ROLE_LABEL: Record<RoomRole, string> = {
  host: "Host",
  controller: "Controller",
  spectator: "Spectator",
};

export interface Participant extends Person {
  role: RoomRole;
  userId?: string;
}

export type RoomVisibility = "public" | "private";

export interface Room {
  id: string;
  name: string;
  visibility: RoomVisibility;
  hostName: string;
  hostId?: string;
  description?: string | null;
  peopleLimit?: number;
  participantCount: number;
  maxMembers?: number | null;
  browserStarted?: boolean;
  members?: { userId: string; name: string; username?: string; role: "OWNER" | "MODERATOR" | "MEMBER" }[];
  createdAt: number;
  nowPlaying?: string;
}

export type DeliveryStatus = "pending" | "sent" | "failed";

/** Longest room chat message the backend accepts (MAX_CHAT_LENGTH in room.gateway.ts). */
export const ROOM_CHAT_MAX_LENGTH = 2000;

export interface ChatMessage {
  id: string;
  /** Sender's user ID: display names are not unique. */
  authorId?: string;
  author: string;
  text: string;
  sentAt: number;
  status?: DeliveryStatus;
}

export interface DirectMessage {
  id: string;
  text: string;
  sentAt: number;
  outgoing: boolean;
}

export interface RemoteCursor {
  name: string;
  x: number;
  y: number;
  at: number;
}

export function formatTime(sentAt: number): string {
  return new Date(sentAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatAge(createdAt: number, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - createdAt) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}
