import { api } from "../api/client";

export interface DmUser {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

export interface DirectMessage {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  sentAt: number;
  readAt: number | null;
  mine: boolean;
}

export interface Conversation {
  user: DmUser;
  lastMessage: DirectMessage;
  unread: number;
}

export interface Thread {
  user: DmUser;
  messages: DirectMessage[];
  hasMore: boolean;
}

export const DIRECT_MESSAGE_MAX_LENGTH = 2000;

const path = (username: string) => `/direct-messages/${encodeURIComponent(username)}`;

export function listConversations(signal?: AbortSignal) {
  return api<Conversation[]>("/direct-messages", { signal, cache: "no-store" });
}

export function readThread(username: string, options: { before?: string; signal?: AbortSignal } = {}) {
  const query = options.before ? `?before=${encodeURIComponent(options.before)}` : "";
  return api<Thread>(`${path(username)}${query}`, { signal: options.signal });
}

export function sendDirectMessage(username: string, content: string) {
  return api<DirectMessage>(path(username), { method: "POST", body: JSON.stringify({ content }) });
}

export function mergeMessages(current: DirectMessage[], incoming: DirectMessage[]) {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
}
