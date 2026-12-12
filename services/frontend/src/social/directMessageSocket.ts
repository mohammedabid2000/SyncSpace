import { useEffect, useRef, useState } from "react";
import { ensureAccessToken, sessionEvents } from "../api/client";
import { closeSocket, onPageLeave } from "../realtime/closeSocket";
import { mergeMessages } from "./directMessagesApi";
import type { Conversation, DirectMessage, DmUser } from "./directMessagesApi";


export type DirectMessageEvent =
  | { kind: "dm"; with: DmUser; message: DirectMessage }
  | { kind: "dm-read"; with: string; ids: string[]; readAt: number; byMe: boolean };

export type DirectMessageSocketStatus = "connecting" | "open" | "reconnecting";

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;

export function directMessageSocketUrl(base: string, token: string): string {
  const url = new URL(base, window.location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : url.protocol === "http:" ? "ws:" : url.protocol;
  url.pathname = `${url.pathname.replace(/\/$/, "")}/direct-messages`;
  url.searchParams.set("token", token);
  return url.toString();
}

export function useDirectMessageSocket(
  onEvent: (event: DirectMessageEvent) => void,
  onReady: () => void,
  base: string = import.meta.env.VITE_REALTIME_URL || "/ws",
): DirectMessageSocketStatus {
  const handlers = useRef({ onEvent, onReady });
  useEffect(() => {
    handlers.current = { onEvent, onReady };
  });
  const [status, setStatus] = useState<DirectMessageSocketStatus>("connecting");

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;

    const retry = () => {
      if (cancelled) return;
      setStatus("reconnecting");
      timer = setTimeout(connect, Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS));
      attempt += 1;
    };

    const connect = async () => {
      if (cancelled) return;
      let token: string | null;
      try {
        token = await ensureAccessToken();
      } catch {
        retry();
        return;
      }
      if (cancelled) return;
      if (!token) {
        retry();
        return;
      }
      const ws = new WebSocket(directMessageSocketUrl(base, token));
      socket = ws;
      ws.onmessage = (message: MessageEvent<string>) => {
        let data: { kind?: string };
        try {
          data = JSON.parse(message.data);
        } catch {
          return;
        }
        if (data.kind === "ready") {
          attempt = 0;
          setStatus("open");
          handlers.current.onReady();
        } else if (data.kind === "dm" || data.kind === "dm-read") {
          handlers.current.onEvent(data as DirectMessageEvent);
        } else if (data.kind === "profile-updated") {
          sessionEvents?.dispatchEvent(new CustomEvent("profile-updated", { detail: data }));
        } else if (data.kind === "friend-updated") {
          window.dispatchEvent(new CustomEvent("friend-updated", { detail: data }));
        }
      };
      ws.onclose = () => {
        if (socket === ws) socket = null;
        retry();
      };
    };

    const stop = (immediately: boolean) => {
      cancelled = true;
      clearTimeout(timer);
      if (socket) {
        closeSocket(socket, immediately);
        socket = null;
      }
    };
    const removePageLeave = onPageLeave(() => stop(true));

    connect();
    return () => {
      removePageLeave();
      stop(false);
    };
  }, [base]);

  return status;
}

export function applyEventToConversations(
  list: Conversation[] | null,
  event: DirectMessageEvent,
  viewing: string | null,
): Conversation[] | null {
  if (!list) return list;

  if (event.kind === "dm-read") {
    return list.map((entry) => {
      if (entry.user.username !== event.with) return entry;
      if (event.byMe) return { ...entry, unread: 0 };
      return event.ids.includes(entry.lastMessage.id)
        ? { ...entry, lastMessage: { ...entry.lastMessage, readAt: event.readAt } }
        : entry;
    });
  }

  const { message } = event;
  const existing = list.find((entry) => entry.user.username === event.with.username);
  if (existing?.lastMessage.id === message.id) return list;
  const counts = !message.mine && viewing !== event.with.username;
  const updated: Conversation = {
    user: event.with,
    lastMessage: existing && existing.lastMessage.sentAt > message.sentAt ? existing.lastMessage : message,
    unread: (existing?.unread ?? 0) + (counts ? 1 : 0),
  };
  return [updated, ...list.filter((entry) => entry !== existing)]
    .sort((a, b) => b.lastMessage.sentAt - a.lastMessage.sentAt);
}

export function applyEventToMessages(
  messages: DirectMessage[],
  threadWith: string,
  event: DirectMessageEvent,
): DirectMessage[] {
  if (event.kind === "dm") {
    return event.with.username === threadWith ? mergeMessages(messages, [event.message]) : messages;
  }
  if (event.byMe || event.with !== threadWith) return messages;
  return messages.map((message) =>
    event.ids.includes(message.id) ? { ...message, readAt: event.readAt } : message);
}
