import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSocketTransport } from "./socketTransport";
import type { Participant } from "../data/types";
import type { TransportHandlers } from "./types";

const me: Participant = { name: "Alice", online: true, role: "host" };

/** Records every socket the transport opens instead of connecting anywhere. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static instances: FakeSocket[] = [];
  readyState = FakeSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
}

function handlers(): TransportHandlers & { statuses: string[] } {
  const statuses: string[] = [];
  return { statuses, onEvent: vi.fn(), onStatus: (s) => statuses.push(s) };
}

describe("createSocketTransport", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("passes the access token as ?token= on the room URL", () => {
    const create = createSocketTransport("/ws", () => "jwt.abc");
    create({ roomId: "room 1", me }, handlers());

    const url = new URL(FakeSocket.instances[0].url);
    expect(url.protocol).toBe("ws:");
    expect(url.pathname).toBe("/ws/rooms/room%201");
    expect(url.searchParams.get("token")).toBe("jwt.abc");
  });

  it("reads the token again on every connect, so a refreshed one is used", () => {
    let token = "first";
    const create = createSocketTransport("/ws", () => token);
    create({ roomId: "r", me }, handlers());
    token = "second";
    create({ roomId: "r", me }, handlers());

    expect(FakeSocket.instances.map((s) => new URL(s.url).searchParams.get("token"))).toEqual([
      "first",
      "second",
    ]);
  });

  it("uses the access token stored in the session by default", () => {
    window.localStorage.setItem(
      "syncspace.session",
      JSON.stringify({ account: {}, accessToken: "stored.jwt" }),
    );
    createSocketTransport("/ws")({ roomId: "r", me }, handlers());

    expect(new URL(FakeSocket.instances[0].url).searchParams.get("token")).toBe("stored.jwt");
  });

  it("does not open a socket without a token, and reports the attempt as closed", async () => {
    const h = handlers();
    createSocketTransport("/ws", () => null)({ roomId: "r", me }, h);

    expect(FakeSocket.instances).toHaveLength(0);
    await Promise.resolve();
    expect(h.statuses).toEqual(["connecting", "closed"]);
  });

  it("stays quiet if closed before the missing-token report fires", async () => {
    const h = handlers();
    const transport = createSocketTransport("/ws", () => null)({ roomId: "r", me }, h);
    transport.close();

    await Promise.resolve();
    expect(h.statuses).toEqual(["connecting"]);
  });

  it("joins the room as soon as the socket opens", () => {
    createSocketTransport("/ws", () => "t")({ roomId: "r", me }, handlers());
    const socket = FakeSocket.instances[0];
    socket.readyState = FakeSocket.OPEN;
    socket.onopen?.();

    expect(JSON.parse(socket.sent[0])).toMatchObject({ kind: "join" });
  });
});
