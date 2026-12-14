import { api } from "../api/client";
import type { FriendshipStatus, Person } from "../data/types";

interface FriendUser {
  id: string;
  displayName: string | null;
  username: string;
  avatar: string | null;
}

type PendingRequest = { id: string; user: FriendUser };

export const friendRequestsChanged = "friend-requests-changed";

export interface Relationship {
  id: string;
  person: Person;
  status: FriendshipStatus;
}

function toPerson(user: FriendUser, online = false): Person {
  return {
    name: user.displayName?.trim() || user.username,
    username: user.username,
    photo: user.avatar ?? undefined,
    online,
  };
}

export function listFriends(signal?: AbortSignal) {
  return api<{ friendshipId: string; user: FriendUser; online: boolean }[]>("/friends", { signal });
}

export function listFriendRequests(signal?: AbortSignal) {
  return api<{ incoming: PendingRequest[]; outgoing: PendingRequest[] }>("/friends/requests", { signal, cache: "no-store" });
}

export async function listRelationships(): Promise<Relationship[]> {
  const [friends, requests] = await Promise.all([
    listFriends(),
    listFriendRequests(),
  ]);
  return [
    ...friends.map(({ friendshipId, user, online }) => ({
      id: friendshipId, person: toPerson(user, online), status: "friend" as const,
    })),
    ...requests.incoming.map(({ id, user }) => ({ id, person: toPerson(user), status: "incoming" as const })),
    ...requests.outgoing.map(({ id, user }) => ({ id, person: toPerson(user), status: "outgoing" as const })),
  ];
}

export async function searchFriends(query: string, signal: AbortSignal): Promise<Person[]> {
  const results = await api<FriendUser[]>(`/friends/search?q=${encodeURIComponent(query)}`, { signal });
  return results.map((user) => toPerson(user));
}

export async function sendFriendRequest(username: string): Promise<Relationship> {
  const { id, addressee } = await api<{ id: string; addressee: FriendUser }>("/friends/request", {
    method: "POST",
    body: JSON.stringify({ targetUsername: username }),
  });
  return { id, person: toPerson(addressee), status: "outgoing" };
}

export async function changeRelationship(id: string, accept: boolean) {
  await api(`/friends/${encodeURIComponent(id)}${accept ? "/accept" : ""}`, { method: accept ? "PATCH" : "DELETE" });
  window.dispatchEvent(new Event(friendRequestsChanged));
}
