import { describe, expect, it } from "vitest";
import { listPublicRooms, roomIdFor, roomIdFromInvite } from "./rooms";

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

describe("roomIdFor", () => {
  it("builds a readable id from the room name", () => {
    expect(roomIdFor("Friday movie night")).toMatch(/^friday-movie-night-[a-z0-9]{4}$/);
  });

  it("gives two rooms with the same name different ids", () => {
    expect(roomIdFor("Movie night")).not.toBe(roomIdFor("Movie night"));
  });

  it("strips accents and punctuation", () => {
    expect(roomIdFor("Soirée ciné !")).toMatch(/^soiree-cine-[a-z0-9]{4}$/);
  });

  it("still produces an id when the name has nothing usable in it", () => {
    expect(roomIdFor("!!!")).toMatch(/^room-[a-z0-9]{4}$/);
  });
});

describe("listPublicRooms", () => {
  it("returns only public rooms, newest first", async () => {
    const rooms = await listPublicRooms();
    expect(rooms.length).toBeGreaterThan(0);
    expect(rooms.every((room) => room.visibility === "public")).toBe(true);

    const times = rooms.map((room) => room.createdAt);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });
});
