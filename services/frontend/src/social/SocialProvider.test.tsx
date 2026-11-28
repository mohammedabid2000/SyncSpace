import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SocialProvider } from "./SocialProvider";
import { useSocial } from "./socialContext";

// Unread counts drive a badge in the nav, so "what counts as unread" is worth
// pinning: our own messages never do, and opening a thread clears it.

function Probe() {
  const { friends, requests, threads, unreadCount, markRead, sendMessage, setRelationship } = useSocial();
  return (
    <div>
      <p data-testid="friends">{friends.map((friend) => friend.name).join(",")}</p>
      <p data-testid="requests">{requests.map((person) => person.name).join(",")}</p>
      <p data-testid="unread-lina">{unreadCount("Lina")}</p>
      <p data-testid="thread-lina">{(threads.Lina ?? []).length}</p>
      <button type="button" onClick={() => markRead("Lina")}>read lina</button>
      <button type="button" onClick={() => sendMessage("Lina", "on my way")}>message lina</button>
      <button type="button" onClick={() => setRelationship("Nadia", "friend")}>accept nadia</button>
    </div>
  );
}

const renderProbe = () =>
  render(
    <SocialProvider>
      <Probe />
    </SocialProvider>,
  );

describe("SocialProvider", () => {
  it("splits relationships into friends and incoming requests", () => {
    renderProbe();
    expect(screen.getByTestId("friends").textContent).toBe("Lina,Adam,Sara,Omar");
    expect(screen.getByTestId("requests").textContent).toBe("Nadia,Karim");
  });

  it("counts the incoming messages a thread arrived with", () => {
    renderProbe();
    // Two of Lina's three fixture messages are incoming
    expect(screen.getByTestId("unread-lina").textContent).toBe("2");
  });

  it("clears the count when the thread is opened", async () => {
    renderProbe();
    await act(() => userEvent.click(screen.getByText("read lina")));
    expect(screen.getByTestId("unread-lina").textContent).toBe("0");
  });

  it("does not count our own messages as unread", async () => {
    renderProbe();
    await act(() => userEvent.click(screen.getByText("read lina")));
    await act(() => userEvent.click(screen.getByText("message lina")));

    expect(screen.getByTestId("thread-lina").textContent).toBe("4");
    expect(screen.getByTestId("unread-lina").textContent).toBe("0");
  });

  it("moves an accepted request into the friends list", async () => {
    renderProbe();
    await act(() => userEvent.click(screen.getByText("accept nadia")));

    expect(screen.getByTestId("friends").textContent).toContain("Nadia");
    expect(screen.getByTestId("requests").textContent).toBe("Karim");
  });
});
