import { describe, expect, it, vi } from "vitest";
import { listPublicRooms, openRoom, roomIdFromInvite } from "./rooms";

describe("roomIdFromInvite", () => {
  it("reads the id out of a full invite link", () => {
    expect(roomIdFromInvite("https://syncspace.app/room/abc123")).toBe("abc123");
  });

  it("reads it out of a path, with or without a trailing query", () => {
    expect(roomIdFromInvite("/room/friday-movie-night")).toBe("friday-movie-night");
    expect(roomIdFromInvite("https://syncspace.app/room/abc123?from=lina")).toBe("abc123");
  });

  it("accepts a bare code", () => {
    expect(roomIdFromInvite("abc123")).toBe("abc123");
    expect(roomIdFromInvite("  abc123  ")).toBe("abc123");
  });

  it("rejects anything that is not a link or a code", () => {
    expect(roomIdFromInvite("")).toBeNull();
    expect(roomIdFromInvite("   ")).toBeNull();
    expect(roomIdFromInvite("not a code")).toBeNull();
    expect(roomIdFromInvite("https://syncspace.app/home")).toBeNull();
  });
});

describe("room API", () => {
  it("returns only public rooms, newest first", async () => {
    const fetchStub = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([
      { id: "old", name: "Old", isPrivate: false, createdAt: "2026-12-01" },
      { id: "private", name: "Private", isPrivate: true, createdAt: "2026-12-05" },
      { id: "new", name: "New", isPrivate: false, createdAt: "2026-12-04" },
    ]));
    try {
      const rooms = await listPublicRooms();
      expect(rooms.map(({ id }) => id)).toEqual(["new", "old"]);
    } finally {
      fetchStub.mockRestore();
    }
  });

  it("joins a public room before loading chat history", async () => {
    const fetchStub = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ id: "room", name: "Room", members: [] }))
      .mockResolvedValueOnce(Response.json({ userId: "user" }, { status: 201 }))
      .mockResolvedValueOnce(Response.json([{ id: "message", text: "Hi" }]));
    try {
      const result = await openRoom("room", "user");
      expect(fetchStub.mock.calls.map(([path, init]) => [path, init?.method])).toEqual([
        ["/api/rooms/room", undefined],
        ["/api/rooms/room/join", "POST"],
        ["/api/rooms/room/messages", undefined],
      ]);
      expect(result.messages).toEqual([{ id: "message", text: "Hi" }]);
    } finally {
      fetchStub.mockRestore();
    }
  });
});
