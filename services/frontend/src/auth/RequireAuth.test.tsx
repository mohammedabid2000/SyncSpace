import { describe, expect, it, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import RequireAuth from "./RequireAuth";
import { safeNext } from "./safeNext";
import { AuthProvider } from "./AuthProvider";

// The gate is the only thing standing between a visitor and the signed-in pages,
// and `?next=` is a redirect built from the URL bar — both worth testing.

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/signin" element={<p>sign in page</p>} />
          <Route element={<RequireAuth />}>
            <Route path="/home" element={<p>home page</p>} />
            <Route path="/room/:roomId" element={<p>room page</p>} />
          </Route>
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("RequireAuth", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("sends a visitor to the sign-in page instead of a protected one", () => {
    renderAt("/home");
    expect(screen.getByText("sign in page")).toBeInTheDocument();
    expect(screen.queryByText("home page")).not.toBeInTheDocument();
  });

  it("keeps a room out of reach until you are signed in", () => {
    renderAt("/room/friday-movie-night");
    expect(screen.queryByText("room page")).not.toBeInTheDocument();
  });

  it("lets a signed-in user through", () => {
    window.localStorage.setItem(
      "syncspace.session",
      JSON.stringify({ account: { name: "Yasser", email: "yasser@example.com" } }),
    );
    renderAt("/home");
    expect(screen.getByText("home page")).toBeInTheDocument();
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
