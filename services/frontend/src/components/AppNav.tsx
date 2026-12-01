import { NavLink, useNavigate } from "react-router";
import { LogOut } from "lucide-react";
import Logo from "./Logo";
import { useAuth } from "../auth/authContext";
import { useSocial } from "../social/socialContext";

function AppNav() {
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const { unreadCount, threads } = useSocial();

  // Unread across every conversation, for the badge on Messages
  const unread = Object.keys(threads).reduce((total, name) => total + unreadCount(name), 0);

  function handleSignOut() {
    signOut();
    navigate("/");
  }

  // NavLink knows if its page is the current one (isActive) and sets aria-current="page" for us
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex h-16 items-center border-b-2 text-sm font-medium transition-colors duration-150 ${
      isActive ? "border-secondary text-secondary" : "border-transparent text-muted-foreground hover:text-secondary"
    }`;

  return (
    <header className="border-b border-border bg-card">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 md:gap-4 md:px-6">
        <Logo to="/home" compact />

        <nav aria-label="Main navigation" className="flex items-center gap-3 sm:gap-6">
          <NavLink to="/home" end className={linkClass}>Home</NavLink>
          <NavLink to="/rooms" className={linkClass}>Rooms</NavLink>
          <NavLink to="/friends" className={linkClass}>Friends</NavLink>
          <NavLink to="/messages" className={linkClass}>
            Messages
            {unread > 0 && (
              <span className="ms-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-medium tabular-nums text-white">
                <span className="sr-only">, </span>
                {unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </NavLink>
          <button
            type="button"
            aria-label="Sign out"
            title="Sign out"
            onClick={handleSignOut}
            className="grid h-16 w-8 cursor-pointer place-items-center border-b-2 border-transparent text-muted-foreground transition-colors hover:text-secondary focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            <LogOut className="size-4" aria-hidden="true" />
          </button>
        </nav>
      </div>
    </header>
  );
}

export default AppNav;
