import { useState } from "react";
import Toast from "./Toast";
import { NavLink, useNavigate } from "react-router";
import { LogOut } from "lucide-react";
import Logo from "./Logo";
import { useAuth } from "../auth/authContext";

function AppNav() {
  const navigate = useNavigate();
  const { signOut } = useAuth();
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
          <NavLink to="/messages" className={linkClass}>Messages</NavLink>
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
