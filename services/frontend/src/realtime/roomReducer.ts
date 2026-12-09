import type { ChatMessage, Participant, RemoteCursor, RoomRole } from "../data/types";
import type { ConnectionStatus, RoomEvent } from "./types";

// Everything live about a room, as one pure reducer.
//
// Kept free of React and of the transport so the ordering, de-duplication and
// role rules can be tested directly — see roomReducer.test.ts.

export interface RoomState {
  /** The local user's name, so the reducer can tell which events are about us. */
  me: string;
  status: ConnectionStatus;
  participants: Participant[];
  /** Ordered oldest to newest, no duplicate ids. */
  messages: ChatMessage[];
  cursors: RemoteCursor[];
  /** Name → epoch ms of their last keystroke in the composer. */
  typing: Record<string, number>;
  browserStarted: boolean;
  /** Something the local user should be told, e.g. control being granted. */
  notice: string | null;
}

export type RoomAction =
  | { type: "status"; status: ConnectionStatus }
  | { type: "event"; event: RoomEvent }
  /** Our own message, shown immediately with status "pending". */
  | { type: "send"; message: ChatMessage }
  /** The server (or the other tab) echoed it back. */
  | { type: "delivered"; id: string }
  | { type: "failed"; id: string }
  /** The notice has been shown. */
  | { type: "clearNotice" }
  /** Drop cursors and typing flags that have gone quiet. */
  | { type: "prune"; now: number };

/** A cursor older than this is no longer shown. */
export const CURSOR_TTL_MS = 4_000;
/** "… is typing" disappears this long after the last keystroke. */
export const TYPING_TTL_MS = 3_000;

export function initialRoomState(
  me: Participant,
  seedMessages: ChatMessage[] = [],
): RoomState {
  return {
    me: me.name,
    status: "connecting",
    participants: [me],
    messages: sortMessages(seedMessages),
    cursors: [],
    typing: {},
    browserStarted: false,
    notice: null,
  };
}

/** Oldest first; ties broken by id so every peer reaches the same order. */
function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
}

/**
 * Adds a message unless its id is already present. A message we sent optimistically
 * keeps its place and is marked delivered rather than appearing twice.
 */
function addMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const existing = messages.findIndex((message) => message.id === incoming.id);
  if (existing !== -1) {
    const merged = [...messages];
    merged[existing] = { ...incoming, status: "sent" };
    return merged;
  }
  return sortMessages([...messages, incoming]);
}

function upsertParticipant(participants: Participant[], incoming: Participant): Participant[] {
  const index = participants.findIndex((person) => person.name === incoming.name);
  if (index === -1) return [...participants, incoming];
  const merged = [...participants];
  // Keep the role we already know: a peer announcing itself does not get to
  // claim a role, only the host's "role" event changes one.
  merged[index] = { ...incoming, role: participants[index].role };
  return merged;
}

function setRole(participants: Participant[], name: string, role: RoomRole): Participant[] {
  return participants.map((person) => (person.name === name ? { ...person, role } : person));
}

export function roomReducer(state: RoomState, action: RoomAction): RoomState {
  switch (action.type) {
    case "status":
      return { ...state, status: action.status };

    case "clearNotice":
      return state.notice === null ? state : { ...state, notice: null };

    case "send":
      return { ...state, messages: sortMessages([...state.messages, action.message]) };

    case "delivered":
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === action.id ? { ...message, status: "sent" } : message,
        ),
      };

    case "failed":
      return {
        ...state,
        messages: state.messages.map((message) =>
          message.id === action.id ? { ...message, status: "failed" } : message,
        ),
      };

    case "prune": {
      const cursors = state.cursors.filter((cursor) => action.now - cursor.at < CURSOR_TTL_MS);
      const typing = Object.fromEntries(
        Object.entries(state.typing).filter(([, at]) => action.now - at < TYPING_TTL_MS),
      );
      // Keep the same object when nothing expired, so React can skip the render
      if (cursors.length === state.cursors.length && Object.keys(typing).length === Object.keys(state.typing).length) {
        return state;
      }
      return { ...state, cursors, typing };
    }

    case "event":
      return applyEvent(state, action.event);

    default:
      return state;
  }
}

function applyEvent(state: RoomState, event: RoomEvent): RoomState {
  switch (event.kind) {
    case "chat":
      return { ...state, messages: addMessage(state.messages, { ...event.message, status: "sent" }) };

    case "cursor": {
      const others = state.cursors.filter((cursor) => cursor.name !== event.name);
      return {
        ...state,
        cursors: [...others, { name: event.name, x: event.x, y: event.y, at: Date.now() }],
      };
    }

    case "presence":
      return {
        ...state,
        participants: event.participants.reduce(upsertParticipant, state.participants),
      };

    case "join":
      return { ...state, participants: upsertParticipant(state.participants, event.participant) };

    case "leave":
      return {
        ...state,
        participants: state.participants.filter((person) => person.name !== event.name),
        cursors: state.cursors.filter((cursor) => cursor.name !== event.name),
      };

    case "browser-controller":
      return {
        ...state,
        participants: state.participants.map((person) =>
          person.role === "host" ? person : {
            ...person,
            role: person.userId === event.userId ? "controller" : "spectator",
          }),
      };

    case "member-kicked":
      return { ...state, participants: state.participants.filter((person) => person.userId !== event.userId) };

    case "role": {
      const participants = setRole(state.participants, event.name, event.role);
      if (event.name !== state.me) return { ...state, participants };

      // Control changing hands is not obvious from the screen alone
      const was = myRole(state, state.me);
      const notice =
        event.role === "controller" && was !== "controller"
          ? "You can now control the browser"
          : was === "controller" && event.role !== "controller"
            ? "Your control of the browser was revoked"
            : state.notice;
      return { ...state, participants, notice };
    }

    case "typing":
      return { ...state, typing: { ...state.typing, [event.name]: Date.now() } };

    case "browser":
      return { ...state, browserStarted: event.started };

    default:
      return state;
  }
}

/** Names that are typing right now, excluding ourselves. */
export function typingNames(state: RoomState, me: string, now: number = Date.now()): string[] {
  return Object.entries(state.typing)
    .filter(([name, at]) => name !== me && now - at < TYPING_TTL_MS)
    .map(([name]) => name);
}

/** What the local user may do in this room. */
export function myRole(state: RoomState, me: string): RoomRole {
  return state.participants.find((person) => person.name === me)?.role ?? "spectator";
}

/** Only the host hands control out. */
export function canGrantControl(role: RoomRole): boolean {
  return role === "host";
}

/** Host and controllers drive the remote browser; spectators watch. */
export function canControlBrowser(role: RoomRole): boolean {
  return role === "host" || role === "controller";
}
