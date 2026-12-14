import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Navigate } from "react-router";
import { validateUsername } from "../account/validation";
import { api, ApiError, errorMessage } from "../api/client";
import { useAccount, useAuth } from "../auth/authContext";
import AppNav from "../components/AppNav";
import LegalFooter from "../components/LegalFooter";
import Button from "../components/Button";
import Card from "../components/Card";
import PopUp from "../components/PopUp";
import { TextField } from "../components/TextField";

type Role = "USER" | "ADMIN";
interface AdminUser {
  id: string;
  username: string;
  displayName: string | null;
  email: string;
  globalRole: Role;
}
interface AdminRoom {
  id: string;
  name: string;
  isPrivate: boolean;
  onlineCount: number;
}

const usersPath = "/rbac/admin/users";

export default function AdminDashboard() {
  const account = useAccount();
  const { refreshAccount } = useAuth();
  const [roomsVersion, setRoomsVersion] = useState(0);
  if (account.globalRole !== "ADMIN") return <Navigate to="/home" replace />;
  return (
    <>
      <AppNav />
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        <h1 className="text-[32px] font-medium text-secondary">Admin dashboard</h1>
        <div className="mt-6 grid gap-8">
          <RoomOverview refreshKey={roomsVersion} />
          <UserManagement
            accountId={account.id}
            refreshAccount={refreshAccount}
            onUserDeleted={() => setRoomsVersion((value) => value + 1)}
          />
        </div>
      </main>
      <LegalFooter />
    </>
  );
}

function RoomOverview({ refreshKey = 0 }: { refreshKey?: number }) {
  const [rooms, setRooms] = useState<AdminRoom[] | null>(null);
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<AdminRoom | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (deleting) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const rooms = await api<AdminRoom[]>("/rooms/admin/overview", { signal: controller.signal });
        if (!controller.signal.aborted) {
          setRooms(rooms);
          setError("");
        }
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error, "Could not load rooms."));
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [deleting, refreshKey]);

  async function removeRoom() {
    if (!deleting || busy) return;
    setBusy(true);
    setActionError("");
    try {
      await api<void>(`/rooms/admin/${encodeURIComponent(deleting.id)}`, { method: "DELETE" });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        setActionError(errorMessage(error, "Could not delete the room."));
        return;
      }
    } finally {
      setBusy(false);
    }
    setRooms((previous) => previous?.filter(({ id }) => id !== deleting.id) ?? null);
    setDeleting(null);
  }

  return (
    <section aria-labelledby="admin-rooms">
      <h2 id="admin-rooms" className="text-xl font-medium text-secondary">Rooms</h2>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      {rooms === null ? (
        !error && <p role="status" className="mt-3 text-sm text-muted-foreground">Loading rooms…</p>
      ) : rooms.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">No rooms yet.</p>
      ) : (
        <Card className="mt-3 overflow-x-auto">
          <table aria-labelledby="admin-rooms" className="w-full text-left text-sm">
            <thead className="border-b border-border text-secondary">
              <tr>
                <th scope="col" className="p-4">Room</th>
                <th scope="col" className="p-4">Connected users</th>
                <th scope="col" className="p-4">Status</th>
                <th scope="col" className="p-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rooms.map((room) => (
                <tr key={room.id}>
                  <td className="p-4">
                    <p className="font-medium">{room.name}</p>
                    <p className="text-muted-foreground">{room.isPrivate ? "Private" : "Public"}</p>
                  </td>
                  <td className="p-4 tabular-nums">{room.onlineCount}</td>
                  <td className="p-4">
                    {room.onlineCount > 0 ? <span className="text-success">Online</span> : <span className="text-muted-foreground">Offline</span>}
                  </td>
                  <td className="p-4">
                    <Button size="sm" variant="dangerOutline" aria-label={`Delete room ${room.name}`} onClick={() => {
                      setActionError("");
                      setDeleting(room);
                    }}>Delete</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <PopUp title="Delete room?" showPopUp={deleting !== null} closePopUp={() => { if (!busy) setDeleting(null); }}>
        {deleting && <div className="mt-4 grid gap-4">
          <p>Permanently delete <strong>{deleting.name}</strong> and disconnect everyone in it?</p>
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
          <Button variant="danger" disabled={busy} onClick={removeRoom}>{busy ? "Deleting…" : "Delete room"}</Button>
        </div>}
      </PopUp>
    </section>
  );
}

function UserManagement({ accountId, refreshAccount, onUserDeleted }: { accountId?: string; refreshAccount?: () => Promise<unknown>; onUserDeleted?: () => void }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<AdminUser | null>(null);
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      api<{ users: AdminUser[] }>(usersPath, { signal: controller.signal }),
      api<{ id: string; displayName: string | null }[]>("/users", { signal: controller.signal }).catch(() => []),
    ])
      .then(([{ users }, backendUsers]) => {
        if (controller.signal.aborted) return;
        const displayById = new Map(backendUsers.map((entry) => [entry.id, entry.displayName]));
        setUsers(users.map((entry) => ({
          ...entry,
          displayName: displayById.has(entry.id) ? (displayById.get(entry.id) ?? entry.displayName) : entry.displayName,
        })));
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(errorMessage(error, "Could not load users."));
      });
    return () => controller.abort();
  }, [attempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    const username = draft.username.trim();
    const displayName = (draft.displayName ?? "").trim();
    const usernameError = validateUsername(username);
    if (usernameError) {
      setActionError(usernameError);
      return;
    }
    if (!displayName || displayName.length > 100) {
      setActionError("Enter a display name of up to 100 characters.");
      return;
    }
    setBusy(true);
    setActionError("");
    try {
      const { user } = await api<{ user: AdminUser }>(`${usersPath}/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          username,
          displayName,
          ...(draft.id !== accountId ? { globalRole: draft.globalRole } : {}),
        }),
      });
      setUsers((previous) => previous?.map((entry) => entry.id === user.id ? user : entry) ?? null);
      await api(`/users/${draft.id}`, {
        method: "PATCH",
        body: JSON.stringify({ username, displayName }),
      }).catch((error) => {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      });
      if (user.id === accountId) {
        await refreshAccount?.();
      }
      setDraft(null);
    } catch (error) {
      setActionError(errorMessage(error, "Could not update the user."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!deleting || busy) return;
    setBusy(true);
    setActionError("");
    try {
      await api(`${usersPath}/${deleting.id}`, { method: "DELETE" });
      await api(`/users/${deleting.id}`, { method: "DELETE" }).catch(() => null);
      setUsers((previous) => previous?.filter((entry) => entry.id !== deleting.id) ?? null);
      onUserDeleted?.();
      setDeleting(null);
    } catch (error) {
      setActionError(errorMessage(error, "Could not delete the user."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section aria-labelledby="admin-users">
        <h2 id="admin-users" className="text-xl font-medium text-secondary">Users</h2>
        {error ? (
          <div className="mt-4 flex items-center gap-3">
            <p role="alert" className="text-destructive">{error}</p>
            <Button variant="outline" onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Try again</Button>
          </div>
        ) : users === null ? <p role="status" className="mt-3 text-sm text-muted-foreground">Loading users…</p> : (
          <Card className="mt-3 overflow-x-auto">
            <table aria-labelledby="admin-users" className="w-full text-left text-sm">
              <thead className="border-b border-border text-secondary">
                <tr><th className="p-4">User</th><th className="p-4">Role</th><th className="p-4">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((user) => (
                  <tr key={user.id}>
                    <td className="p-4">
                      <p className="font-medium">{user.displayName?.trim() || user.username}</p>
                      <p className="text-muted-foreground">@{user.username} · {user.email}</p>
                    </td>
                    <td className="p-4">{user.globalRole === "ADMIN" ? "Admin" : "User"}</td>
                    <td className="p-4">
                      <div className="flex gap-2">
                        <Button size="sm" variant="outline" onClick={() => { setActionError(""); setDraft({ ...user, displayName: user.displayName?.trim() || user.username }); }}>Edit</Button>
                        {user.id !== accountId && (
                          <Button size="sm" variant="dangerOutline" onClick={() => { setActionError(""); setDeleting(user); }}>Delete</Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <PopUp title="Edit user" showPopUp={draft !== null} closePopUp={() => { if (!busy) setDraft(null); }}>
        {draft && <form onSubmit={save} noValidate className="mt-5 grid gap-4">
          <p className="text-sm text-muted-foreground">{draft.email}</p>
          <TextField
            id="admin-username"
            label="Username"
            value={draft.username}
            onChange={(username) => setDraft({ ...draft, username })}
            hint="3 to 32 letters, numbers, or underscores"
            maxLength={32}
          />
          <TextField id="admin-display-name" label="Display name" value={draft.displayName ?? ""} onChange={(displayName) => setDraft({ ...draft, displayName })} maxLength={100} />
          {draft.id !== accountId && (
            <label className="grid gap-1 text-sm font-medium text-secondary">
              Role
              <select className="rounded-lg border border-input bg-background p-2" value={draft.globalRole} onChange={(event) => setDraft({ ...draft, globalRole: event.target.value as Role })}>
                <option value="USER">User</option>
                <option value="ADMIN">Admin</option>
              </select>
            </label>
          )}
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
          <Button type="submit" disabled={busy}>Save changes</Button>
        </form>}
      </PopUp>

      <PopUp title="Delete user?" showPopUp={deleting !== null} closePopUp={() => { if (!busy) setDeleting(null); }}>
        {deleting && <div className="mt-4 grid gap-4">
          <p>Permanently delete @{deleting.username} and revoke their sessions?</p>
          {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
          <Button variant="danger" disabled={busy} onClick={remove}>Delete user</Button>
        </div>}
      </PopUp>
    </>
  );
}
