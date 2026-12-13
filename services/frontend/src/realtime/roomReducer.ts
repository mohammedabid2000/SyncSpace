import type { ChatMessage, Participant, RemoteCursor, RoomRole } from "../data/types";
import type { ConnectionStatus, RoomEvent } from "./types";


export interface RoomState {
  me: string;
  meUserId?: string;
  status: ConnectionStatus;
  participants: Participant[];
  messages: ChatMessage[];
  cursors: RemoteCursor[];
  typing: Record<string, number>;
  browserStarted: boolean;
  notice: string | null;
}

export type RoomAction =
  | { type: "status"; status: ConnectionStatus }
  | { type: "event"; event: RoomEvent }
  | { type: "send"; message: ChatMessage }
  | { type: "delivered"; id: string }
  | { type: "failed"; id: string }
  | { type: "clearNotice" }
  | { type: "prune"; now: number };

export const CURSOR_TTL_MS = 4_000;
export const TYPING_TTL_MS = 3_000;

export function initialRoomState(
  me: Participant,
  seedMessages: ChatMessage[] = [],
): RoomState {
  return {
    me: me.name,
    meUserId: me.userId,
    status: "connecting",
    participants: [me],
    messages: sortMessages(seedMessages),
    cursors: [],
    typing: {},
    browserStarted: false,
    notice: null,
  };
}

function sortMessages(messages: ChatMessage[]): ChatMessage[] {
  return [...messages].sort((a, b) => a.sentAt - b.sentAt || a.id.localeCompare(b.id));
}

function addMessage(messages: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const existing = messages.findIndex((message) => message.id === incoming.id);
  if (existing !== -1) {
    const merged = [...messages];
    merged[existing] = { ...incoming, status: "sent" };
    return merged;
  }
  return sortMessages([...messages, incoming]);
}

/**
 * True when two entries are the same person: by user ID when both have one
 * (display names are not unique), otherwise by name.
 */
export function samePerson(
  a: { userId?: string; name: string },
  b: { userId?: string; name: string },
): boolean {
  return a.userId && b.userId ? a.userId === b.userId : a.name === b.name;
}

function upsertParticipant(participants: Participant[], incoming: Participant): Participant[] {
  const index = participants.findIndex((person) => samePerson(person, incoming));
  if (index === -1) return [...participants, incoming];
  const merged = [...participants];
  merged[index] = { ...incoming, role: participants[index].role };
  return merged;
}

function setRole(
  participants: Participant[],
  target: { userId?: string; name: string },
  role: RoomRole,
): Participant[] {
  return participants.map((person) => (samePerson(person, target) ? { ...person, role } : person));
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
        participants: state.participants.filter((person) => !samePerson(person, event)),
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
      const participants = setRole(state.participants, event, event.role);
      if (!samePerson({ userId: state.meUserId, name: state.me }, event)) return { ...state, participants };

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

    case "profile-updated": {
      const oldNames = new Set(
        state.participants
          .filter((person) => person.userId === event.userId)
          .map((person) => person.name),
      );
      const isMe = (state.meUserId !== undefined && event.userId === state.meUserId) || oldNames.has(state.me);
      if (isMe) oldNames.add(state.me);

      const participants = state.participants.map((person) => {
        if (person.userId !== event.userId && !(isMe && person.name === state.me)) return person;
        return {
          ...person,
          name: event.name,
          ...(event.photo !== undefined ? { photo: event.photo ?? undefined } : {}),
        };
      });

      const messages = state.messages.map((message) =>
        (message.authorId ? message.authorId === event.userId : oldNames.has(message.author))
          ? { ...message, author: event.name }
          : message,
      );

      const cursors = oldNames.size
        ? state.cursors.map((cursor) =>
            oldNames.has(cursor.name) ? { ...cursor, name: event.name } : cursor,
          )
        : state.cursors;

      let typing = state.typing;
      if (oldNames.size) {
        const nextTyping: Record<string, number> = {};
        for (const [name, at] of Object.entries(state.typing)) {
          const target = oldNames.has(name) ? event.name : name;
          nextTyping[target] = Math.max(nextTyping[target] ?? 0, at);
        }
        typing = nextTyping;
      }

      return {
        ...state,
        me: isMe ? event.name : state.me,
        participants,
        messages,
        cursors,
        typing,
      };
    }

    default:
      return state;
  }
}

export function typingNames(state: RoomState, me: string, now: number = Date.now()): string[] {
  return Object.entries(state.typing)
    .filter(([name, at]) => name !== me && now - at < TYPING_TTL_MS)
    .map(([name]) => name);
}

export function myRole(state: RoomState, me: string): RoomRole {
  const target = { name: me, userId: me === state.me ? state.meUserId : undefined };
  return state.participants.find((person) => samePerson(person, target))?.role ?? "spectator";
}

export function canGrantControl(role: RoomRole): boolean {
  return role === "host";
}

export function canControlBrowser(role: RoomRole): boolean {
  return role === "host" || role === "controller";
}
