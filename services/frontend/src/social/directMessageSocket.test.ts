import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, DirectMessage, DmUser } from "./directMessagesApi";

vi.mock("../api/client", () => ({
  ensureAccessToken: vi.fn(async () => "tok-1"),
  sessionEvents: new EventTarget(),
}));

import { sessionEvents } from "../api/client";

import {
  applyEventToConversations,
  applyEventToMessages,
  directMessageSocketUrl,
  useDirectMessageSocket,
} from "./directMessageSocket";

const bob: DmUser = { id: "u2", username: "bob", displayName: null, avatar: null };
const carol: DmUser = { id: "u3", username: "carol", displayName: null, avatar: null };

const msg = (id: string, sentAt: number, mine = false): DirectMessage => ({
  id, sentAt, mine, text: id, senderId: mine ? "me" : "them", recipientId: mine ? "them" : "me", readAt: null,
});

describe("directMessageSocketUrl", () => {
  it("turns the realtime base into a ws(s) URL carrying the token", () => {
    expect(directMessageSocketUrl("/ws", "abc")).toBe(`ws://${window.location.host}/ws/direct-messages?token=abc`);
    expect(directMessageSocketUrl("https://example.com/ws/", "a b")).toBe("wss://example.com/ws/direct-messages?token=a+b");
  });
});

describe("applyEventToConversations", () => {
  const list: Conversation[] = [
    { user: carol, lastMessage: msg("c1", 20), unread: 0 },
    { user: bob, lastMessage: msg("b1", 10, true), unread: 0 },
  ];

  it("moves the conversation to the top and counts the new message as unread", () => {
    const next = applyEventToConversations(list, { kind: "dm", with: bob, message: msg("b2", 30) }, null)!;
    expect(next.map((c) => [c.user.username, c.lastMessage.id, c.unread])).toEqual([
      ["bob", "b2", 1],
      ["carol", "c1", 0],
    ]);
  });

  it("does not count messages in the conversation being viewed, or my own", () => {
    const viewed = applyEventToConversations(list, { kind: "dm", with: bob, message: msg("b2", 30) }, "bob")!;
    expect(viewed[0].unread).toBe(0);
    const mine = applyEventToConversations(list, { kind: "dm", with: carol, message: msg("c2", 30, true) }, null)!;
    expect(mine[0].unread).toBe(0);
  });

  it("adds a conversation with someone new and ignores a repeated event", () => {
    const dave = { ...bob, id: "u4", username: "dave" };
    const once = applyEventToConversations(list, { kind: "dm", with: dave, message: msg("d1", 40) }, null)!;
    expect(once[0]).toMatchObject({ user: { username: "dave" }, unread: 1 });
    const twice = applyEventToConversations(once, { kind: "dm", with: dave, message: msg("d1", 40) }, null);
    expect(twice).toBe(once);
  });

  it("clears unread when I read elsewhere and marks my last message seen when they read", () => {
    const unread = [{ ...list[0], unread: 3 }, list[1]];
    const cleared = applyEventToConversations(unread, { kind: "dm-read", with: "carol", ids: ["c1"], readAt: 99, byMe: true }, null)!;
    expect(cleared[0].unread).toBe(0);
    const seen = applyEventToConversations(list, { kind: "dm-read", with: "bob", ids: ["b1"], readAt: 99, byMe: false }, null)!;
    expect(seen[1].lastMessage.readAt).toBe(99);
  });

  it("leaves a list that has not loaded yet alone", () => {
    expect(applyEventToConversations(null, { kind: "dm", with: bob, message: msg("b2", 30) }, null)).toBeNull();
  });
});

describe("applyEventToMessages", () => {
  const thread = [msg("b1", 10, true)];

  it("appends a message for this conversation only", () => {
    expect(applyEventToMessages(thread, "bob", { kind: "dm", with: bob, message: msg("b2", 20) }).map((m) => m.id)).toEqual(["b1", "b2"]);
    expect(applyEventToMessages(thread, "bob", { kind: "dm", with: carol, message: msg("c1", 20) })).toBe(thread);
  });

  it("applies their read receipt to my messages", () => {
    const next = applyEventToMessages(thread, "bob", { kind: "dm-read", with: "bob", ids: ["b1"], readAt: 50, byMe: false });
    expect(next[0].readAt).toBe(50);
    expect(applyEventToMessages(thread, "bob", { kind: "dm-read", with: "bob", ids: ["b1"], readAt: 50, byMe: true })).toBe(thread);
  });
});

class FakeSocket {
  static instances: FakeSocket[] = [];
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  receive(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

describe("useDirectMessageSocket", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("connects, reports ready, forwards events and closes on unmount", async () => {
    const onEvent = vi.fn();
    const onReady = vi.fn();
    const { result, unmount } = renderHook(() => useDirectMessageSocket(onEvent, onReady, "/ws"));

    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    const socket = FakeSocket.instances[0];
    expect(socket.url).toContain("/ws/direct-messages?token=tok-1");
    expect(result.current).toBe("connecting");

    act(() => socket.receive({ kind: "ready" }));
    expect(result.current).toBe("open");
    expect(onReady).toHaveBeenCalledTimes(1);

    const onFriendUpdated = vi.fn();
    const onProfileUpdated = vi.fn();
    window.addEventListener("friend-updated", onFriendUpdated);
    sessionEvents.addEventListener("profile-updated", onProfileUpdated);
    try {
      const event = { kind: "dm", with: bob, message: msg("b2", 20) };
      act(() => socket.receive(event));
      act(() => socket.receive({ kind: "friend-updated", userId: "u2", oldUsername: "bob", username: "bobby", avatar: null }));
      act(() => socket.receive({ kind: "profile-updated", username: "me2", avatar: null }));
      act(() => socket.receive({ kind: "something-else" }));
      expect(onEvent).toHaveBeenCalledTimes(1);
      expect(onEvent).toHaveBeenCalledWith(event);
      expect(onFriendUpdated).toHaveBeenCalledTimes(1);
      expect(onProfileUpdated).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("friend-updated", onFriendUpdated);
      sessionEvents.removeEventListener("profile-updated", onProfileUpdated);
    }

    unmount();
    expect(socket.closed).toBe(true);
  });

  it("reconnects after the socket drops and runs onReady again", async () => {
    const onReady = vi.fn();
    const { result } = renderHook(() => useDirectMessageSocket(vi.fn(), onReady, "/ws"));
    await waitFor(() => expect(FakeSocket.instances).toHaveLength(1));
    act(() => FakeSocket.instances[0].receive({ kind: "ready" }));

    act(() => FakeSocket.instances[0].onclose?.());
    expect(result.current).toBe("reconnecting");

    await waitFor(() => expect(FakeSocket.instances).toHaveLength(2), { timeout: 2000 });
    act(() => FakeSocket.instances[1].receive({ kind: "ready" }));
    expect(result.current).toBe("open");
    expect(onReady).toHaveBeenCalledTimes(2);
  });
});
