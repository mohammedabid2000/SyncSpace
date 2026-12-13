import { describe, expect, it } from "vitest";
import {
  CURSOR_TTL_MS,
  canControlBrowser,
  canGrantControl,
  initialRoomState,
  myRole,
  roomReducer,
  typingNames,
} from "./roomReducer";
import type { RoomState } from "./roomReducer";
import type { Participant } from "../data/types";

const me: Participant = { name: "Yasser", online: true, role: "host" };
const lina: Participant = { name: "Lina", online: true, role: "spectator" };

const start = (): RoomState => initialRoomState(me);

describe("messages", () => {
  it("shows our own message immediately, as pending", () => {
    const state = roomReducer(start(), {
      type: "send",
      message: { id: "m1", author: "Yasser", text: "hi", sentAt: 10, status: "pending" },
    });
    expect(state.messages).toHaveLength(1);
    expect(state.messages[0].status).toBe("pending");
  });

  it("does not duplicate a message when the echo comes back", () => {
    let state = roomReducer(start(), {
      type: "send",
      message: { id: "m1", author: "Yasser", text: "hi", sentAt: 10, status: "pending" },
    });
    state = roomReducer(state, {
      type: "event",
      event: { kind: "chat", message: { id: "m1", author: "Yasser", text: "hi", sentAt: 10 } },
    });

    expect(state.messages).toHaveLength(1);
    expect(state.messages[0].status).toBe("sent");
  });

  it("orders by time, however the messages arrive", () => {
    let state = start();
    for (const [id, sentAt] of [["c", 30], ["a", 10], ["b", 20]] as const) {
      state = roomReducer(state, {
        type: "event",
        event: { kind: "chat", message: { id, author: "Lina", text: id, sentAt } },
      });
    }
    expect(state.messages.map((message) => message.id)).toEqual(["a", "b", "c"]);
  });

  it("breaks ties by id, so every peer reaches the same order", () => {
    let state = start();
    for (const id of ["z", "m", "a"]) {
      state = roomReducer(state, {
        type: "event",
        event: { kind: "chat", message: { id, author: "Lina", text: id, sentAt: 100 } },
      });
    }
    expect(state.messages.map((message) => message.id)).toEqual(["a", "m", "z"]);
  });

  it("marks a message failed, then recoverable by re-sending under the same id", () => {
    let state = roomReducer(start(), {
      type: "send",
      message: { id: "m1", author: "Yasser", text: "hi", sentAt: 10, status: "pending" },
    });
    state = roomReducer(state, { type: "failed", id: "m1" });
    expect(state.messages[0].status).toBe("failed");

    state = roomReducer(state, { type: "delivered", id: "m1" });
    expect(state.messages[0].status).toBe("sent");
    expect(state.messages).toHaveLength(1);
  });
});

describe("participants", () => {
  it("adds someone who joins", () => {
    const state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    expect(state.participants.map((person) => person.name)).toEqual(["Yasser", "Lina"]);
  });

  it("does not add the same person twice when they re-announce", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    state = roomReducer(state, { type: "event", event: { kind: "join", participant: lina } });
    expect(state.participants).toHaveLength(2);
  });

  it("will not let a peer claim a role by re-announcing itself", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    state = roomReducer(state, { type: "event", event: { kind: "role", name: "Lina", role: "controller" } });
    state = roomReducer(state, {
      type: "event",
      event: { kind: "join", participant: { ...lina, role: "host" } },
    });

    expect(myRole(state, "Lina")).toBe("controller");
  });

  it("removes someone who leaves, along with their cursor", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    state = roomReducer(state, { type: "event", event: { kind: "cursor", name: "Lina", x: 0.5, y: 0.5 } });
    expect(state.cursors).toHaveLength(1);

    state = roomReducer(state, { type: "event", event: { kind: "leave", name: "Lina" } });
    expect(state.participants.map((person) => person.name)).toEqual(["Yasser"]);
    expect(state.cursors).toHaveLength(0);
  });

  it("merges a presence list without losing who is already here", () => {
    const state = roomReducer(start(), {
      type: "event",
      event: { kind: "presence", participants: [lina, { name: "Adam", online: true, role: "spectator" }] },
    });
    expect(state.participants.map((person) => person.name)).toEqual(["Yasser", "Lina", "Adam"]);
  });
});

describe("cursors", () => {
  it("keeps one cursor per person, at their latest position", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "cursor", name: "Lina", x: 0.1, y: 0.1 } });
    state = roomReducer(state, { type: "event", event: { kind: "cursor", name: "Lina", x: 0.9, y: 0.8 } });

    expect(state.cursors).toHaveLength(1);
    expect(state.cursors[0]).toMatchObject({ name: "Lina", x: 0.9, y: 0.8 });
  });

  it("drops cursors that have gone quiet", () => {
    const state = roomReducer(start(), { type: "event", event: { kind: "cursor", name: "Lina", x: 0.5, y: 0.5 } });
    const swept = roomReducer(state, { type: "prune", now: Date.now() + CURSOR_TTL_MS + 1 });
    expect(swept.cursors).toHaveLength(0);
  });

  it("returns the same state when a sweep finds nothing to drop", () => {
    const state = roomReducer(start(), { type: "event", event: { kind: "cursor", name: "Lina", x: 0.5, y: 0.5 } });
    expect(roomReducer(state, { type: "prune", now: Date.now() })).toBe(state);
  });
});

describe("typing", () => {
  it("lists other people typing, never ourselves", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "typing", name: "Lina" } });
    state = roomReducer(state, { type: "event", event: { kind: "typing", name: "Yasser" } });
    expect(typingNames(state, "Yasser")).toEqual(["Lina"]);
  });
});

describe("roles", () => {
  it("lets the host grant and revoke control", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    state = roomReducer(state, { type: "event", event: { kind: "role", name: "Lina", role: "controller" } });
    expect(canControlBrowser(myRole(state, "Lina"))).toBe(true);

    state = roomReducer(state, { type: "event", event: { kind: "role", name: "Lina", role: "spectator" } });
    expect(canControlBrowser(myRole(state, "Lina"))).toBe(false);
  });

  it("treats an unknown person as a spectator", () => {
    expect(myRole(start(), "Nobody")).toBe("spectator");
  });

  it("gives the browser to the host and controllers only", () => {
    expect(canControlBrowser("host")).toBe(true);
    expect(canControlBrowser("controller")).toBe(true);
    expect(canControlBrowser("spectator")).toBe(false);
  });

  it("lets only the host hand control out", () => {
    expect(canGrantControl("host")).toBe(true);
    expect(canGrantControl("controller")).toBe(false);
    expect(canGrantControl("spectator")).toBe(false);
  });
});

describe("the virtual browser", () => {
  it("follows the start and stop events", () => {
    expect(start().browserStarted).toBe(false);
    const state = roomReducer(start(), { type: "event", event: { kind: "browser", started: true } });
    expect(state.browserStarted).toBe(true);
  });
});

describe("the control notice", () => {
  it("tells us when control is granted to us", () => {
    const state = roomReducer(start(), {
      type: "event",
      event: { kind: "role", name: "Yasser", role: "controller" },
    });
    expect(state.notice).toBe("You can now control the browser");
  });

  it("tells us when it is taken away again", () => {
    let state = roomReducer(start(), {
      type: "event",
      event: { kind: "role", name: "Yasser", role: "controller" },
    });
    state = roomReducer(state, { type: "clearNotice" });
    state = roomReducer(state, {
      type: "event",
      event: { kind: "role", name: "Yasser", role: "spectator" },
    });
    expect(state.notice).toBe("Your control of the browser was revoked");
  });

  it("says nothing about other people's roles", () => {
    let state = roomReducer(start(), { type: "event", event: { kind: "join", participant: lina } });
    state = roomReducer(state, { type: "event", event: { kind: "role", name: "Lina", role: "controller" } });
    expect(state.notice).toBeNull();
  });

  it("clears once shown, and clearing again changes nothing", () => {
    let state = roomReducer(start(), {
      type: "event",
      event: { kind: "role", name: "Yasser", role: "controller" },
    });
    state = roomReducer(state, { type: "clearNotice" });
    expect(state.notice).toBeNull();
    expect(roomReducer(state, { type: "clearNotice" })).toBe(state);
  });
});

describe("profile updates", () => {
  it("renames participants, messages, cursors, typing, and me when a username changes", () => {
    let state = initialRoomState({ ...me, userId: "u1" });
    state = roomReducer(state, { type: "event", event: { kind: "join", participant: { ...lina, userId: "u2" } } });
    state = roomReducer(state, { type: "event", event: { kind: "chat", message: { id: "m1", author: "Lina", text: "hi", sentAt: 10 } } });
    state = roomReducer(state, { type: "event", event: { kind: "cursor", name: "Lina", x: 0.2, y: 0.4 } });
    state = roomReducer(state, { type: "event", event: { kind: "typing", name: "Lina" } });

    state = roomReducer(state, {
      type: "event",
      event: { kind: "profile-updated", userId: "u2", name: "lina_new", photo: null },
    });
    expect(state.participants.find((p) => p.userId === "u2")?.name).toBe("lina_new");
    expect(state.messages[0].author).toBe("lina_new");
    expect(state.cursors[0].name).toBe("lina_new");
    expect(state.typing["lina_new"]).toBeDefined();

    state = roomReducer(state, {
      type: "event",
      event: { kind: "profile-updated", userId: "u1", name: "yasser_new" },
    });
    expect(state.me).toBe("yasser_new");
    expect(state.participants.find((p) => p.userId === "u1")?.name).toBe("yasser_new");
  });
});

describe("people who share a display name", () => {
  const meWithId: Participant = { ...me, userId: "u1" };
  const bob: Participant = { name: "Bob", userId: "u2", online: true, role: "spectator" };
  const otherBob: Participant = { name: "Bob", userId: "u3", online: true, role: "spectator" };
  const withBobs = () => {
    let state = initialRoomState(meWithId);
    state = roomReducer(state, { type: "event", event: { kind: "join", participant: bob } });
    return roomReducer(state, { type: "event", event: { kind: "join", participant: otherBob } });
  };

  it("keeps both in the room", () => {
    expect(withBobs().participants.map((person) => person.userId)).toEqual(["u1", "u2", "u3"]);
  });

  it("removes only the one who leaves", () => {
    const state = roomReducer(withBobs(), { type: "event", event: { kind: "leave", name: "Bob", userId: "u3" } });
    expect(state.participants.map((person) => person.userId)).toEqual(["u1", "u2"]);
  });

  it("gives a role only to the one it names by user ID", () => {
    const state = roomReducer(withBobs(), {
      type: "event",
      event: { kind: "role", name: "Bob", userId: "u3", role: "controller" },
    });
    expect(state.participants.find((person) => person.userId === "u2")?.role).toBe("spectator");
    expect(state.participants.find((person) => person.userId === "u3")?.role).toBe("controller");
  });

  it("does not treat someone with my name as me", () => {
    let state = initialRoomState(meWithId);
    state = roomReducer(state, {
      type: "event",
      event: { kind: "join", participant: { name: "Yasser", userId: "u9", online: true, role: "spectator" } },
    });
    state = roomReducer(state, {
      type: "event",
      event: { kind: "role", name: "Yasser", userId: "u9", role: "controller" },
    });
    expect(state.participants).toHaveLength(2);
    expect(state.notice).toBeNull();
    expect(myRole(state, state.me)).toBe("host");
  });

  it("renames only the messages of the person whose profile changed", () => {
    let state = withBobs();
    state = roomReducer(state, { type: "event", event: { kind: "chat", message: { id: "a", authorId: "u2", author: "Bob", text: "hi", sentAt: 1 } } });
    state = roomReducer(state, { type: "event", event: { kind: "chat", message: { id: "b", authorId: "u3", author: "Bob", text: "yo", sentAt: 2 } } });

    state = roomReducer(state, { type: "event", event: { kind: "profile-updated", userId: "u3", name: "Robert" } });

    expect(state.messages.map((message) => message.author)).toEqual(["Bob", "Robert"]);
  });
});
