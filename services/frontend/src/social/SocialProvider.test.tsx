import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SocialProvider } from "./SocialProvider";
import { useSocial } from "./socialContext";

function Probe() {
  const { friends, requests, setRelationship } = useSocial();
  return (
    <div>
      <p>Friends {friends.map((friend) => friend.name).join(",")}</p>
      <p>Requests {requests.map((person) => person.name).join(",")}</p>
      <button type="button" onClick={() => void setRelationship("nadia", "friend")}>Accept request</button>
    </div>
  );
}

describe("SocialProvider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads friends and requests and accepts using the server friendship ID", async () => {
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(Response.json([{ friendshipId: "friend-1", user: { username: "lina" }, online: true }]))
      .mockResolvedValueOnce(Response.json({ incoming: [{ id: "request-1", user: { username: "nadia" } }], outgoing: [] }))
      .mockResolvedValueOnce(Response.json({ id: "request-1", status: "ACCEPTED" }));
    vi.stubGlobal("fetch", fetchStub);
    render(<SocialProvider><Probe /></SocialProvider>);

    expect(await screen.findByText("Friends lina")).toBeInTheDocument();
    expect(screen.getByText("Requests nadia")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Accept request"));
    expect(await screen.findByText("Friends lina,nadia")).toBeInTheDocument();
    expect(fetchStub).toHaveBeenLastCalledWith("/api/friends/request-1/accept", expect.objectContaining({ method: "PATCH" }));
  });

  it("displays displayName while accepting friend requests by username", async () => {
    const fetchStub = vi.fn()
      .mockResolvedValueOnce(Response.json([{ friendshipId: "friend-1", user: { username: "lina", displayName: "Lina K" }, online: true }]))
      .mockResolvedValueOnce(Response.json({ incoming: [{ id: "request-1", user: { username: "nadia", displayName: "Nadia M" } }], outgoing: [] }))
      .mockResolvedValueOnce(Response.json({ id: "request-1", status: "ACCEPTED" }));
    vi.stubGlobal("fetch", fetchStub);
    render(<SocialProvider><Probe /></SocialProvider>);

    expect(await screen.findByText("Friends Lina K")).toBeInTheDocument();
    expect(screen.getByText("Requests Nadia M")).toBeInTheDocument();
    await userEvent.click(screen.getByText("Accept request"));
    expect(await screen.findByText("Friends Lina K,Nadia M")).toBeInTheDocument();
  });
});
