import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef } from "react";
import type { ChatMessage, Participant, RoomRole } from "../data/types";
import { ensureAccessToken, sessionEvents } from "../api/client";
import { createSocketTransport } from "./socketTransport";
import {
  canControlBrowser,
  canGrantControl,
  initialRoomState,
  myRole,
  samePerson,
  roomReducer,
  typingNames,
} from "./roomReducer";
import type { RoomState } from "./roomReducer";
import { newId } from "./types";
import type { RoomEvent, Transport } from "./types";

const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;
const DELIVERY_TIMEOUT_MS = 6_000;
const PRUNE_INTERVAL_MS = 1_000;

const createTransport = createSocketTransport(import.meta.env.VITE_REALTIME_URL || "/ws");

export interface RoomChannel {
  state: RoomState;
  role: RoomRole;
  canControl: boolean;
  canGrant: boolean;
  typing: string[];
  sendChat: (text: string) => void;
  retryChat: (id: string) => void;
  sendCursor: (x: number, y: number) => void;
  notifyTyping: () => void;
  notice: string | null;
  clearNotice: () => void;
  grantRole: (person: { userId?: string; name: string }, role: RoomRole) => void;
}

export function useRoomChannel(
  roomId: string,
  me: Participant,
  seedMessages: ChatMessage[] = [],
  onRoomEvent?: (event: RoomEvent) => void,
): RoomChannel {
  const [state, dispatch] = useReducer(roomReducer, undefined, () =>
    initialRoomState(me, seedMessages),
  );

  const notifyRoomEvent = useEffectEvent((event: RoomEvent) => onRoomEvent?.(event));
  const transportRef = useRef<Transport | null>(null);
  const pendingCursor = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef<number | null>(null);
  const deliveryTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const sentText = useRef(new Map<string, string>());

  const meRef = useRef(me);
  useEffect(() => {
    meRef.current = me;
  }, [me]);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const timers = deliveryTimers.current;

    const retry = () => {
      clearTimeout(retryTimer);
      const wait = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
      attempt += 1;
      retryTimer = setTimeout(connect, wait);
    };

    const connect = async () => {
      if (cancelled) return;
      dispatch({ type: "status", status: attempt === 0 ? "connecting" : "reconnecting" });

      try {
        if (!await ensureAccessToken()) return;
      } catch {
        if (!cancelled) retry();
        return;
      }
      if (cancelled) return;
      transportRef.current?.close();
      transportRef.current = createTransport(
        { roomId, me: meRef.current },
        {
          onEvent: (event) => {
            if (cancelled) return;
            if (event.kind === "profile-updated" && event.userId === meRef.current.userId) {
              meRef.current = {
                ...meRef.current,
                name: event.name,
                ...(event.photo !== undefined ? { photo: event.photo ?? undefined } : {}),
              };
              sessionEvents?.dispatchEvent(
                new CustomEvent("profile-updated", { detail: { username: event.name } }),
              );
            }
            if (event.kind === "chat" && samePerson(
              { userId: event.message.authorId, name: event.message.author },
              meRef.current,
            )) {
              clearDelivery(event.message.id);
            }
            notifyRoomEvent(event);
            dispatch({ type: "event", event });
          },
          onStatus: (status) => {
            if (cancelled) return;
            if (status === "open") attempt = 0;
            dispatch({ type: "status", status });

            if (status === "closed") retry();
          },
        },
      );
    };

    const clearDelivery = (id: string) => {
      const timer = timers.get(id);
      if (timer) clearTimeout(timer);
      timers.delete(id);
    };

    connect();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      transportRef.current?.close();
      transportRef.current = null;
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, [roomId]);

  useEffect(() => {
    const timer = setInterval(() => dispatch({ type: "prune", now: Date.now() }), PRUNE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const watchDelivery = useCallback((id: string) => {
    const timer = setTimeout(() => {
      deliveryTimers.current.delete(id);
      dispatch({ type: "failed", id });
    }, DELIVERY_TIMEOUT_MS);
    deliveryTimers.current.set(id, timer);
  }, []);

  const publish = useCallback((id: string, text: string) => {
    const message: ChatMessage = {
      id,
      authorId: meRef.current.userId,
      author: meRef.current.name,
      text,
      sentAt: Date.now(),
      status: "pending",
    };
    dispatch({ type: "send", message });
    transportRef.current?.send({ kind: "chat", message: { ...message, status: undefined } });
    watchDelivery(id);
  }, [watchDelivery]);

  const sendChat = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const id = newId();
      sentText.current.set(id, trimmed);
      publish(id, trimmed);
    },
    [publish],
  );

  const retryChat = useCallback(
    (id: string) => {
      const text = sentText.current.get(id);
      if (text) publish(id, text);
    },
    [publish],
  );

  const sendCursor = useCallback((x: number, y: number) => {
    pendingCursor.current = { x, y };
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const next = pendingCursor.current;
      pendingCursor.current = null;
      if (!next) return;
      transportRef.current?.send({ kind: "cursor", name: meRef.current.name, x: next.x, y: next.y });
    });
  }, []);

  const notifyTyping = useCallback(() => {
    transportRef.current?.send({ kind: "typing", name: meRef.current.name });
  }, []);

  const grantRole = useCallback((person: { userId?: string; name: string }, role: RoomRole) => {
    const event: RoomEvent = { kind: "role", name: person.name, role, ...(person.userId ? { userId: person.userId } : {}) };
    dispatch({ type: "event", event });
    transportRef.current?.send(event);
  }, []);

  const clearNotice = useCallback(() => {
    dispatch({ type: "clearNotice" });
  }, []);



  const role = myRole(state, state.me);

  return useMemo(
    () => ({
      state,
      role,
      canControl: canControlBrowser(role),
      canGrant: canGrantControl(role),
      typing: typingNames(state, state.me),
      sendChat,
      retryChat,
      sendCursor,
      notifyTyping,
      notice: state.notice,
      clearNotice,
      grantRole,
    }),
    [state, role, sendChat, retryChat, sendCursor, notifyTyping, clearNotice, grantRole],
  );
}
