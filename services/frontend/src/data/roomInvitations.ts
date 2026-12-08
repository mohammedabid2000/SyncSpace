import { api } from "../api/client";

export interface RoomInvitation {
  roomId: string;
  room: { name: string; isPrivate: boolean };
  sender: { username: string; displayName: string | null };
}

const path = "/room-invitations";
export const roomInvitationsRead = "room-invitations-read";

export function hasUnreadRoomInvitations(signal: AbortSignal) {
  return api<{ unread: boolean }>(path + "/unread", { signal, cache: "no-store" });
}

export function readRoomInvitations(signal: AbortSignal) {
  return api<RoomInvitation[]>(path + "/read", { method: "POST", signal });
}

export function inviteFriendToRoom(roomId: string, recipientId: string) {
  return api<void>(`${path}/${encodeURIComponent(roomId)}/recipients/${encodeURIComponent(recipientId)}`, {
    method: "POST",
  });
}

export function joinInvitedRoom(roomId: string) {
  return api<void>(`${path}/${encodeURIComponent(roomId)}/join`, { method: "POST" });
}
