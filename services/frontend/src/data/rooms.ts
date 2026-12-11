import { api, ApiError } from "../api/client";
import type { ChatMessage, Room, RoomVisibility } from "./types";

interface ApiRoom {
  id: string;
  name: string;
  description: string | null;
  isPrivate: boolean;
  maxMembers: number | null;
  browserStarted?: boolean;
  createdAt: string;
  members?: {
    userId: string;
    role: "OWNER" | "MODERATOR" | "MEMBER";
    user?: { username: string; displayName: string | null; avatar: string | null };
  }[];
  _count?: { members: number };
}

function toRoom(room: ApiRoom): Room {
  const owner = room.members?.find((member) => member.role === "OWNER");
  return {
    id: room.id,
    name: room.name,
    description: room.description,
    visibility: room.isPrivate ? "private" : "public",
    hostId: owner?.userId,
    hostName: owner?.user?.displayName || owner?.user?.username || "",
    participantCount: room._count?.members ?? 0,
    maxMembers: room.maxMembers,
    browserStarted: room.browserStarted ?? false,
    members: room.members?.map((member) => ({
      userId: member.userId,
      username: member.user?.username,
      name: member.user?.displayName || member.user?.username || "",
      role: member.role,
    })),
    createdAt: Date.parse(room.createdAt),
  };
}

export function roomIdFromInvite(input: string): string | null {
  const trimmed = input.trim();
  const fromPath = trimmed.match(/\/room\/([A-Za-z0-9-]+)(?:[/?#]|$)/);
  if (fromPath) return fromPath[1];
  return /^[A-Za-z0-9-]+$/.test(trimmed) ? trimmed : null;
}

export function inviteLinkFor(roomId: string): string {
  return `${window.location.origin}/room/${roomId}`;
}

export async function listPublicRooms(): Promise<Room[]> {
  const rooms = await api<ApiRoom[]>("/rooms");
  return rooms.filter((room) => !room.isPrivate)
    .map(toRoom)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function getRoom(roomId: string, signal?: AbortSignal) {
  return toRoom(await api<ApiRoom>(`/rooms/${encodeURIComponent(roomId)}`, { signal }));
}

export async function openRoom(roomId: string, userId: string) {
  const path = `/rooms/${encodeURIComponent(roomId)}`;
  const room = await api<ApiRoom>(path);
  if (!room.members?.some((member) => member.userId === userId)) {
    try {
      await api(path + "/join", { method: "POST" });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409)) throw error;
    }
  }
  return { room: toRoom(room), messages: await api<ChatMessage[]>(path + "/messages") };
}

export async function createRoom(input: { name: string; visibility: RoomVisibility }): Promise<Room> {
  return toRoom(await api<ApiRoom>("/rooms", {
    method: "POST",
    body: JSON.stringify({ name: input.name, isPrivate: input.visibility === "private" }),
  }));
}

export async function updateRoom(roomId: string, name: string, maxMembers: number | null) {
  return api<ApiRoom>(`/rooms/${encodeURIComponent(roomId)}`, {
    method: "PATCH",
    body: JSON.stringify({ name, maxMembers }),
  });
}

export function closeRoom(roomId: string) {
  return api(`/rooms/${encodeURIComponent(roomId)}`, { method: "DELETE" });
}

export interface RoomViewer {
  userId: string;
  name: string;
}

export function listRoomViewers(roomId: string, signal: AbortSignal) {
  return api<RoomViewer[]>(`/rooms/${encodeURIComponent(roomId)}/viewers`, { signal });
}

export function leaveRoom(roomId: string, successorUserId?: string) {
  return api(`/rooms/${encodeURIComponent(roomId)}/leave`, {
    method: "POST",
    body: successorUserId ? JSON.stringify({ successorUserId }) : undefined,
  });
}

export function setRoomMemberRole(roomId: string, userId: string, role: "MODERATOR" | "MEMBER") {
  return api(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}/role`, {
    method: "PATCH", body: JSON.stringify({ role }),
  });
}

export function kickRoomMember(roomId: string, userId: string) {
  return api(`/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

export function startRoomBrowser(roomId: string) {
  return api<void>(`/rooms/${encodeURIComponent(roomId)}/browser`, { method: "POST" });
}

export function giveBrowserControl(roomId: string, userId: string, onlyIfVacant = false) {
  return api<void>(`/rooms/${encodeURIComponent(roomId)}/browser-control/${encodeURIComponent(userId)}`, {
    method: "POST", body: JSON.stringify({ onlyIfVacant }),
  });
}

/** "starting": the room's browser container is still booting; ask again shortly. */
export type NekoConnection =
  | { status: "starting" }
  | { status?: undefined; path: string; role: "owner" | "viewer"; password?: string; token?: string };

export function getNekoConnection(roomId: string, signal: AbortSignal) {
  return api<NekoConnection>(`/rooms/${encodeURIComponent(roomId)}/neko-connection`, { signal });
}
