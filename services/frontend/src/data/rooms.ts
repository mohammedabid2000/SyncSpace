// Rooms repository — create, look up and browse rooms.
//
// Every function is async and takes a beat to answer, so the pages that use it
// have to handle real loading and failure states. Swapping these bodies for
// `fetch` calls is the whole of the frontend's room wiring.

import { fixtureRooms } from "./fixtures";
import type { Room, RoomVisibility } from "./types";

/** Rooms created during this browser session, newest first. */
const createdRooms: Room[] = [];

const LATENCY_MS = 220;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function allRooms(): Room[] {
  return [...createdRooms, ...fixtureRooms];
}

/**
 * Turns "Friday movie night" into "friday-movie-night-k3f9".
 * The suffix keeps two rooms with the same name apart.
 */
export function roomIdFor(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip accents
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const suffix = Math.random().toString(36).slice(2, 6);
  return slug ? `${slug}-${suffix}` : `room-${suffix}`;
}

/**
 * Accepts what someone pastes into "Join a room": a full invite URL, a path,
 * or a bare code. Returns the room id, or null if nothing usable is in there.
 */
export function roomIdFromInvite(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Full URL or path — take the segment after /room/
  const fromPath = trimmed.match(/\/room\/([A-Za-z0-9-]+)/);
  if (fromPath) return fromPath[1];

  // Otherwise it has to look like a bare code on its own
  return /^[A-Za-z0-9-]+$/.test(trimmed) ? trimmed : null;
}

/** The invite link to copy and share for a room. */
export function inviteLinkFor(roomId: string): string {
  return `${window.location.origin}/room/${roomId}`;
}

export async function listPublicRooms(): Promise<Room[]> {
  await delay(LATENCY_MS);
  return allRooms()
    .filter((room) => room.visibility === "public")
    .sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Looks a room up by id. Unknown ids resolve to a placeholder rather than
 * failing: an invite link is a promise that the room exists, and the real
 * backend is the authority on that.
 */
export async function getRoom(roomId: string): Promise<Room> {
  await delay(LATENCY_MS);
  const known = allRooms().find((room) => room.id === roomId);
  if (known) return known;

  return {
    id: roomId,
    name: "Shared room",
    visibility: "private",
    hostName: "",
    peopleLimit: 10,
    participantCount: 1,
    createdAt: Date.now(),
  };
}

export interface CreateRoomInput {
  name: string;
  visibility: RoomVisibility;
  peopleLimit: number;
  hostName: string;
}

export async function createRoom(input: CreateRoomInput): Promise<Room> {
  await delay(LATENCY_MS);
  const room: Room = {
    id: roomIdFor(input.name),
    name: input.name,
    visibility: input.visibility,
    hostName: input.hostName,
    peopleLimit: input.peopleLimit,
    participantCount: 1,
    createdAt: Date.now(),
  };
  createdRooms.unshift(room);
  return room;
}

/** Saves the room settings the host changed. */
export async function updateRoom(
  roomId: string,
  changes: Partial<Pick<Room, "name" | "peopleLimit" | "visibility">>,
): Promise<void> {
  await delay(LATENCY_MS);
  const room = createdRooms.find((candidate) => candidate.id === roomId);
  if (room) Object.assign(room, changes);
}
