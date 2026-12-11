import { useCallback, useEffect, useState } from "react";
import Toast from "./Toast";
import { NavLink, useNavigate } from "react-router";
import { LogOut } from "lucide-react";
import { hasUnreadRoomInvitations, roomInvitationsRead } from "../data/roomInvitations";
import { listConversations } from "../social/directMessagesApi";
import { useDirectMessageSocket } from "../social/directMessageSocket";
import { friendRequestsChanged, listFriendRequests } from "../social/friendsApi";
import Logo from "./Logo";
import { useAuth } from "../auth/authContext";

function UnreadDot({ label }: { label: string }) {
  return (
    <>
      <span className="absolute -end-2 -top-0.5 size-1.5 rounded-full bg-primary" aria-hidden="true" />
      <span className="sr-only">, {label}</span>
    </>
  );
}

function LiveMessageUnreadDot() {
  const [unread, setUnread] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useDirectMessageSocket((event) => {
    if (event.kind === "dm" ? !event.message.mine : event.byMe) refresh();
  }, refresh);

  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    void listConversations(controller.signal).then((conversations) => {
      if (!controller.signal.aborted) setUnread(conversations.some(({ unread }) => unread > 0));
    }).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  return unread ? <UnreadDot label="unread messages" /> : null;
}

function AppNav({ hasUnreadMessages }: { hasUnreadMessages?: boolean }) {
  const navigate = useNavigate();
  const { account, signOut } = useAuth();
  const isAdmin = account?.globalRole === "ADMIN";
  const [unreadInvitations, setUnreadInvitations] = useState(false);
  const [pendingFriendRequests, setPendingFriendRequests] = useState(false);
  useEffect(() => {
    if (isAdmin) return;
    let request: AbortController | undefined;
    const refresh = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void hasUnreadRoomInvitations(controller.signal).then(({ unread }) => {
        if (!controller.signal.aborted) setUnreadInvitations(unread);
      }).catch(() => {});
      void listFriendRequests(controller.signal).then(({ incoming }) => {
        if (!controller.signal.aborted) setPendingFriendRequests(incoming.length > 0);
      }).catch(() => {});
    };
    refresh();
    const timer = window.setInterval(refresh, 10_000);
    window.addEventListener("focus", refresh);
    window.addEventListener(roomInvitationsRead, refresh);
    window.addEventListener(friendRequestsChanged, refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener(roomInvitationsRead, refresh);
      window.removeEventListener(friendRequestsChanged, refresh);
    };
  }, [isAdmin]);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState("");
  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      navigate("/");
    } catch {
      setError("Could not sign out. Try again.");
      setSigningOut(false);
    }
  }

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex h-16 items-center border-b-2 text-sm font-medium transition-colors duration-150 ${
      isActive ? "border-secondary text-secondary" : "border-transparent text-muted-foreground hover:text-secondary"
    }`;

  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 md:gap-4 md:px-6">
        <Logo to={isAdmin ? "/admin" : "/home"} compact />

        <nav aria-label="Main navigation" className="flex items-center gap-3 sm:gap-6">
          {isAdmin ? (
            <NavLink to="/admin" end className={linkClass}>Dashboard</NavLink>
          ) : (
            <>
              <NavLink to="/home" end className={linkClass}>Home</NavLink>
              <NavLink to="/rooms" className={linkClass}>
                <span className="relative">
                  Rooms
                  {unreadInvitations && <UnreadDot label="unread invitations" />}
                </span>
              </NavLink>
              <NavLink to="/friends" className={linkClass}>
                <span className="relative">
                  Friends
                  {pendingFriendRequests && <UnreadDot label="pending friend requests" />}
                </span>
              </NavLink>
              <NavLink to="/messages" className={linkClass}>
                <span className="relative">
                  Messages
                  {hasUnreadMessages === undefined
                    ? <LiveMessageUnreadDot />
                    : hasUnreadMessages && <UnreadDot label="unread messages" />}
                </span>
              </NavLink>
            </>
          )}
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            disabled={signingOut}
            onClick={handleSignOut}
            className="grid h-16 w-8 cursor-pointer place-items-center border-b-2 border-transparent text-muted-foreground transition-colors hover:text-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <LogOut className="size-4" aria-hidden="true" />
          </button>
        </nav>
      </div>
      <Toast message={error} onDone={() => setError("")} />
    </header>
  );
}

export default AppNav;
