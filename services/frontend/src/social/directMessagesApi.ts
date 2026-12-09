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
  /** Epoch ms. */
  sentAt: number;
  /** Epoch ms, or null while the recipient has not opened the conversation. */
  readAt: number | null;
  /** True when the signed-in user sent it. */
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
  /** Older messages exist before the first one returned. */
  hasMore: boolean;
}

export const DIRECT_MESSAGE_MAX_LENGTH = 2000;

const path = (username: string) => `/direct-messages/${encodeURIComponent(username)}`;

export function listConversations(signal?: AbortSignal) {
  return api<Conversation[]>("/direct-messages", { signal });
}

/** Reads a conversation (oldest first) and marks the other person's messages as read. */
export function readThread(username: string, options: { before?: string; signal?: AbortSignal } = {}) {
  const query = options.before ? `?before=${encodeURIComponent(options.before)}` : "";
  return api<Thread>(`${path(username)}${query}`, { signal: options.signal });
}

export function sendDirectMessage(username: string, content: string) {
  return api<DirectMessage>(path(username), { method: "POST", body: JSON.stringify({ content }) });
}

/** Adds new messages to a thread without duplicating ones already shown. */
export function mergeMessages(current: DirectMessage[], incoming: DirectMessage[]) {
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
}
