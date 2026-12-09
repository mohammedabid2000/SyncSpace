import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import RequireAuth, { RedirectAdmin } from "./RequireAuth";
import { safeNext } from "./safeNext";
import { AuthProvider } from "./AuthProvider";
import { allowSessionRestore } from "../api/client";
import { writeAccessToken } from "./session";

// The gate is the only thing standing between a visitor and the signed-in pages,
// and `?next=` is a redirect built from the URL bar — both worth testing.

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/signin" element={<p>sign in page</p>} />
          <Route element={<RequireAuth />}>
            <Route path="/admin" element={<p>admin dashboard</p>} />
            <Route element={<RedirectAdmin />}>
              <Route path="/home" element={<p>home page</p>} />
              <Route path="/room/:roomId" element={<p>room page</p>} />
            </Route>
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("RequireAuth", () => {
  beforeEach(() => {
    allowSessionRestore();
    writeAccessToken(null);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Missing refresh token" }, { status: 401 })));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends a visitor to the sign-in page instead of a protected one", async () => {
    renderAt("/home");
    expect(await screen.findByText("sign in page")).toBeInTheDocument();
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
  });

  it("keeps a room out of reach until you are signed in", async () => {
    renderAt("/room/friday-movie-night");
    await screen.findByText("sign in page");
    expect(screen.queryByText("room page")).not.toBeInTheDocument();
  });

  it("does not retry refresh after the visitor is known to be signed out", async () => {
    const first = renderAt("/home");
    await screen.findByText("sign in page");
    first.unmount();
    vi.mocked(fetch).mockClear();

    renderAt("/home");
    await screen.findByText("sign in page");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("restores a signed-in user from the refresh cookie", async () => {
    const user = { id: "a", username: "yasser", displayName: "Yasser", email: "yasser@example.com" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ user, accessToken: "test-token", expiresIn: 900 }))
      .mockResolvedValueOnce(Response.json(user));
    renderAt("/home");
    expect(await screen.findByText("home page")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/auth/refresh", expect.objectContaining({ credentials: "include" }));
    const profileHeaders = vi.mocked(fetch).mock.calls[1][1]?.headers as Headers;
    expect(profileHeaders.get("Authorization")).toBe("Bearer test-token");
  });

  it("sends an admin following a room link to the dashboard", async () => {
    const user = { id: "a", username: "admin", email: "admin@example.com", globalRole: "ADMIN" };
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json({ user, accessToken: "test-token", expiresIn: 900 }))
      .mockResolvedValueOnce(Response.json(user));

    renderAt("/room/friday-movie-night");
    expect(await screen.findByText("admin dashboard")).toBeInTheDocument();
    expect(screen.queryByText("room page")).not.toBeInTheDocument();
  });
});

describe("safeNext", () => {
  it("keeps an in-app path", () => {
    expect(safeNext("/room/abc123")).toBe("/room/abc123");
    expect(safeNext("/messages?with=Lina")).toBe("/messages?with=Lina");
  });

  it("falls back to /home when there is nothing to go back to", () => {
    expect(safeNext(null)).toBe("/home");
    expect(safeNext("")).toBe("/home");
  });

  it("refuses to redirect off this site", () => {
    // An absolute URL or a protocol-relative one would be an open redirect
    expect(safeNext("https://evil.example.com")).toBe("/home");
    expect(safeNext("//evil.example.com")).toBe("/home");
    expect(safeNext("javascript:alert(1)")).toBe("/home");
  });
});
