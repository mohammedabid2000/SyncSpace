import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { AuthContext } from "../auth/authContext";
import AdminUsers from "./AdminUsers";

const adminAccount = {
  id: "admin-1",
  username: "admin_user",
  name: "Admin User",
  email: "admin@example.com",
  globalRole: "ADMIN" as const,
};

const sampleUsers = [
  {
    id: "admin-1",
    username: "admin_user",
    displayName: "Admin User",
    email: "admin@example.com",
    globalRole: "ADMIN",
  },
  {
    id: "user-2",
    username: "alice",
    displayName: "Alice",
    email: "alice@example.com",
    globalRole: "USER",
  },
];

describe("AdminUsers username editing", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let refreshAccount: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    refreshAccount = vi.fn().mockResolvedValue(adminAccount);
    fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/api/rooms/admin/overview") return Response.json([]);
      if (url === "/api/rbac/admin/users" && !init?.method) return Response.json({ users: sampleUsers });
      if (url === "/api/users" && !init?.method) return Response.json(sampleUsers);
      if (url.startsWith("/api/rbac/admin/users/") && init?.method === "PATCH") {
        const id = url.split("/").pop()!;
        const body = JSON.parse(String(init.body));
        const base = sampleUsers.find((entry) => entry.id === id)!;
        return Response.json({ user: { ...base, ...body } });
      }
      if (url.startsWith("/api/users/") && init?.method === "PATCH") {
        const id = url.split("/").pop()!;
        const body = JSON.parse(String(init.body));
        const base = sampleUsers.find((entry) => entry.id === id)!;
        return Response.json({ ...base, ...body });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderAdmin() {
    return render(
      <MemoryRouter>
        <AuthContext.Provider value={{
          account: adminAccount,
          signedIn: true,
          loading: false,
          signIn: vi.fn(),
          signUp: vi.fn(),
          signOut: vi.fn(),
          updateAccount: vi.fn(),
          refreshAccount: refreshAccount as unknown as () => Promise<null>,
        }}>
          <AdminUsers />
        </AuthContext.Provider>
      </MemoryRouter>,
    );
  }

  it("lets an admin edit both username and display name for another user", async () => {
    const user = userEvent.setup();
    renderAdmin();

    expect(await screen.findByText("@alice · alice@example.com")).toBeInTheDocument();

    const editButtons = screen.getAllByRole("button", { name: "Edit" });
    await user.click(editButtons[1]);

    const usernameInput = screen.getByLabelText("Username");
    const displayNameInput = screen.getByLabelText("Display name");
    await user.clear(usernameInput);
    await user.type(usernameInput, "alice_new");
    await user.clear(displayNameInput);
    await user.type(displayNameInput, "Alice New");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/rbac/admin/users/user-2",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ username: "alice_new", displayName: "Alice New", globalRole: "USER" }),
      }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/users/user-2",
      expect.objectContaining({
        method: "PATCH",
        body: JSON.stringify({ username: "alice_new", displayName: "Alice New" }),
      }),
    );
    expect(screen.getByText("Alice New")).toBeInTheDocument();
    expect(screen.getByText("@alice_new · alice@example.com")).toBeInTheDocument();
    expect(refreshAccount).not.toHaveBeenCalled();
  });

  it("rejects invalid usernames before sending requests", async () => {
    const user = userEvent.setup();
    renderAdmin();

    await screen.findByText("@alice · alice@example.com");
    await user.click(screen.getAllByRole("button", { name: "Edit" })[1]);

    const usernameInput = screen.getByLabelText("Username");
    await user.clear(usernameInput);
    await user.type(usernameInput, "bad name!");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Use 3 to 32 letters, numbers, or underscores");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  });

  it("refreshes the current admin session when editing own username", async () => {
    const user = userEvent.setup();
    renderAdmin();

    await screen.findByText("@admin_user · admin@example.com");
    await user.click(screen.getAllByRole("button", { name: "Edit" })[0]);

    const usernameInput = screen.getByLabelText("Username");
    await user.clear(usernameInput);
    await user.type(usernameInput, "admin_renamed");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(refreshAccount).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText("@admin_renamed · admin@example.com")).toBeInTheDocument();
  });

  it("refreshes the rooms overview after deleting a user", async () => {
    const user = userEvent.setup();
    let userDeleted = false;
    fetchMock.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "/api/rooms/admin/overview") {
        return Response.json(userDeleted ? [] : [{ id: "room-1", name: "Alice Room", isPrivate: false, onlineCount: 0 }]);
      }
      if (url === "/api/rbac/admin/users" && !init?.method) return Response.json({ users: sampleUsers });
      if (url === "/api/users" && !init?.method) return Response.json(sampleUsers);
      if (url === "/api/rbac/admin/users/user-2" && init?.method === "DELETE") {
        return Response.json({ message: "User deleted", deletedUserId: "user-2" });
      }
      if (url === "/api/users/user-2" && init?.method === "DELETE") {
        userDeleted = true;
        return Response.json(sampleUsers[1]);
      }
      return new Response(null, { status: 404 });
    });

    renderAdmin();

    expect(await screen.findByText("Alice Room")).toBeInTheDocument();
    expect(await screen.findByText("@alice · alice@example.com")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    await user.click(screen.getByRole("button", { name: "Delete user" }));

    await waitFor(() => {
      expect(screen.queryByText("@alice · alice@example.com")).not.toBeInTheDocument();
      expect(screen.queryByText("Alice Room")).not.toBeInTheDocument();
    });
  });
});
