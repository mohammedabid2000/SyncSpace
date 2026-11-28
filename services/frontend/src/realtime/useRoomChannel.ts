import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import type { ChatMessage, Participant, RoomRole } from "../data/types";
import { createBroadcastTransport } from "./broadcastTransport";
import { createSocketTransport } from "./socketTransport";
import {
  canControlBrowser,
  canGrantControl,
  initialRoomState,
  myRole,
  roomReducer,
  typingNames,
} from "./roomReducer";
import type { RoomState } from "./roomReducer";
import { newId } from "./types";
import type { CreateTransport, Transport } from "./types";

/** First retry waits this long; each further one doubles up to the cap. */
const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;
/** A message with no echo by then is shown as failed. */
const DELIVERY_TIMEOUT_MS = 6_000;
/** Expired cursors and typing flags are swept on this interval. */
const PRUNE_INTERVAL_MS = 1_000;

/**
 * Tab-to-tab today, WebSocket as soon as VITE_REALTIME_URL points at one.
 * Both speak the same events, so this is the only line that has to change.
 */
function pickTransport(): CreateTransport {
  const url = import.meta.env.VITE_REALTIME_URL;
  return url ? createSocketTransport(url) : createBroadcastTransport;
}

export interface RoomChannel {
  state: RoomState;
  /** The local user's role in this room. */
  role: RoomRole;
  canControl: boolean;
  canGrant: boolean;
  /** Names currently typing, excluding the local user. */
  typing: string[];
  sendChat: (text: string) => void;
  /** Re-sends a message that failed, under its original id. */
  retryChat: (id: string) => void;
  /** Pointer position in stream coordinates (0..1); coalesced to one per frame. */
  sendCursor: (x: number, y: number) => void;
  notifyTyping: () => void;
  /** A message for the local user, or null. Clear it once shown. */
  notice: string | null;
  clearNotice: () => void;
  grantRole: (name: string, role: RoomRole) => void;
  setBrowserStarted: (started: boolean) => void;
}

export function useRoomChannel(
  roomId: string,
  me: Participant,
  seedMessages: ChatMessage[] = [],
): RoomChannel {
  const [state, dispatch] = useReducer(roomReducer, undefined, () =>
    initialRoomState(me, seedMessages),
  );

  const transportRef = useRef<Transport | null>(null);
  /** Pending cursor, flushed once per animation frame. */
  const pendingCursor = useRef<{ x: number; y: number } | null>(null);
  const frameRef = useRef<number | null>(null);
  /** Delivery timers, so unmounting cannot mark a message failed later. */
  const deliveryTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  /** Text of messages we sent, kept for retry under the same id. */
  const sentText = useRef(new Map<string, string>());

  // One connection per room, with backoff between attempts. `me` is deliberately
  // not a dependency of the connection effect: a role change must not tear the
  // connection down, so the transport reads the latest value through this ref.
  const meRef = useRef(me);
  useEffect(() => {
    meRef.current = me;
  }, [me]);

  useEffect(() => {
    let cancelled = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const create = pickTransport();
    const timers = deliveryTimers.current;

    const connect = () => {
      if (cancelled) return;
      dispatch({ type: "status", status: attempt === 0 ? "connecting" : "reconnecting" });

      transportRef.current = create(
        { roomId, me: meRef.current },
        {
          onEvent: (event) => {
            if (cancelled) return;
            // An echo of our own message is its delivery receipt
            if (event.kind === "chat" && event.message.author === meRef.current.name) {
              clearDelivery(event.message.id);
            }
            dispatch({ type: "event", event });
          },
          onStatus: (status) => {
            if (cancelled) return;
            if (status === "open") attempt = 0;
            dispatch({ type: "status", status });

            if (status === "closed") {
              const wait = Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS);
              attempt += 1;
              retryTimer = setTimeout(connect, wait);
            }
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

  // Sweep expired cursors and typing flags
  useEffect(() => {
    const timer = setInterval(() => dispatch({ type: "prune", now: Date.now() }), PRUNE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  // Stop a queued cursor frame from firing after unmount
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
      author: meRef.current.name,
      text,
      sentAt: Date.now(),
      status: "pending",
    };
    dispatch({ type: "send", message });
    transportRef.current?.send({ kind: "chat", message: { ...message, status: undefined } });
    watchDelivery(id);

    // With no server there is no echo, so nothing would ever confirm delivery.
    // The tab-to-tab transport is reliable in-process: treat the local write as
    // the receipt and let the timeout cover the real socket instead.
    if (!import.meta.env.VITE_REALTIME_URL) {
      const timer = deliveryTimers.current.get(id);
      if (timer) clearTimeout(timer);
      deliveryTimers.current.delete(id);
      dispatch({ type: "delivered", id });
    }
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

  const grantRole = useCallback((name: string, role: RoomRole) => {
    dispatch({ type: "event", event: { kind: "role", name, role } });
    transportRef.current?.send({ kind: "role", name, role });
  }, []);

  const clearNotice = useCallback(() => {
    dispatch({ type: "clearNotice" });
  }, []);

  const setBrowserStarted = useCallback((started: boolean) => {
    dispatch({ type: "event", event: { kind: "browser", started } });
    transportRef.current?.send({ kind: "browser", started });
  }, []);

  const role = myRole(state, me.name);

  return useMemo(
    () => ({
      state,
      role,
      canControl: canControlBrowser(role),
      canGrant: canGrantControl(role),
      typing: typingNames(state, me.name),
      sendChat,
      retryChat,
      sendCursor,
      notifyTyping,
      notice: state.notice,
      clearNotice,
      grantRole,
      setBrowserStarted,
    }),
    [state, role, me.name, sendChat, retryChat, sendCursor, notifyTyping, clearNotice, grantRole, setBrowserStarted],
  );
}
