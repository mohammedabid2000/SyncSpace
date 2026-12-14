import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import RoomSidebar from "./RoomSidebar";
import type { RoomChannel } from "../realtime/useRoomChannel";

const ROOM_RESPONSE = {
  id: "room-1",
  name: "Movie night",
  description: null,
  isPrivate: false,
  maxMembers: null,
  createdAt: "2026-12-12T12:00:00.000Z",
  members: [
    { userId: "owner-1", role: "OWNER", user: { username: "alice", displayName: "alice", avatar: null } },
    { userId: "mod-1", role: "MODERATOR", user: { username: "bob", displayName: "bob", avatar: null } },
    { userId: "mod-2", role: "MODERATOR", user: { username: "carol", displayName: "carol", avatar: null } },
    { userId: "mem-1", role: "MEMBER", user: { username: "dave", displayName: "dave", avatar: null } },
  ],
};

function makeChannel(): RoomChannel {
  return {
    state: {
      me: "bob",
      meUserId: "mod-1",
      status: "open",
      participants: [
        { userId: "owner-1", name: "alice", online: true, role: "host" },
        { userId: "mod-1", name: "bob", online: true, role: "spectator" },
        { userId: "mod-2", name: "carol", online: true, role: "spectator" },
        { userId: "mem-1", name: "dave", online: true, role: "spectator" },
      ],
      messages: [],
      cursors: [],
      typing: {},
      browserStarted: false,
      notice: null,
    },
    role: "spectator",
    canControl: false,
    canGrant: false,
    typing: [],
    sendChat: vi.fn(),
    retryChat: vi.fn(),
    sendCursor: vi.fn(),
    notifyTyping: vi.fn(),
    notice: null,
    clearNotice: vi.fn(),
    grantRole: vi.fn(),
  };
}

describe("RoomSidebar moderator permissions", () => {
  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets a moderator kick a regular member without exposing owner-only controls", async () => {
    const fetchStub = vi.fn(async (input: string) => {
      if (input === "/api/rooms/room-1") return Response.json(ROOM_RESPONSE);
      return Response.json({ id: "removed" });
    });
    vi.stubGlobal("fetch", fetchStub);

    render(<RoomSidebar channel={makeChannel()} roomId="room-1" accountId="mod-1" isOwner={false} />);

    await userEvent.click(screen.getByRole("tab", { name: /People/i }));
    await userEvent.click(screen.getByRole("button", { name: "View dave's profile" }));

    const kickButton = await screen.findByRole("button", { name: "Kick" });
    expect(kickButton).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Give control/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Make moderator/i })).not.toBeInTheDocument();

    await userEvent.click(kickButton);
    await userEvent.click(screen.getByRole("button", { name: "Remove dave" }));

    expect(fetchStub).toHaveBeenCalledWith(
      "/api/rooms/room-1/members/mem-1",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("does not allow a moderator to kick the owner or another moderator", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(ROOM_RESPONSE)));

    render(<RoomSidebar channel={makeChannel()} roomId="room-1" accountId="mod-1" isOwner={false} />);
    await userEvent.click(screen.getByRole("tab", { name: /People/i }));

    await userEvent.click(screen.getByRole("button", { name: "View alice's profile" }));
    expect(await screen.findByText("@alice")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kick" })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await userEvent.click(screen.getByRole("button", { name: "View carol's profile" }));
    expect(await screen.findByText("@carol")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Kick" })).not.toBeInTheDocument();
  });

  it("keeps full management controls for the owner", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(ROOM_RESPONSE)));

    render(<RoomSidebar channel={makeChannel()} roomId="room-1" accountId="owner-1" isOwner />);
    await userEvent.click(screen.getByRole("tab", { name: /People/i }));
    await userEvent.click(screen.getByRole("button", { name: "View dave's profile" }));

    expect(await screen.findByRole("button", { name: "Kick" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Give control" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Make moderator" })).toBeInTheDocument();
  });
});
