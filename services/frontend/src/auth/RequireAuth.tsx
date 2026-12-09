import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./authContext";
import { LoadingStatus } from "../components/Skeleton";
import { safeNext } from "./safeNext";

/**
 * Gate in front of every signed-in page. Visitors are sent to /signin with the
 * page they wanted in `?next=`, so signing in lands them where they were going
 * instead of dumping everyone on /home.
 */
export default function RequireAuth() {
  const { signedIn, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingStatus label="Checking your session" />;

  if (!signedIn) {
    const next = `${location.pathname}${location.search}`;
    const target = next === "/home" ? "/signin" : `/signin?next=${encodeURIComponent(next)}`;
    return <Navigate to={target} replace />;
  }

  return <Outlet />;
}

export function RedirectAdmin() {
  const { account } = useAuth();
  return account?.globalRole === "ADMIN" ? <Navigate to="/admin" replace /> : <Outlet />;
}

/**
 * Keeps someone who is already signed in out of /signin and /signup — following
 * an old link to either should not look like being signed out.
 */
export function RedirectIfSignedIn() {
  const { account, signedIn, loading } = useAuth();
  const params = new URLSearchParams(useLocation().search);

  if (loading) return <LoadingStatus label="Checking your session" />;
  if (signedIn) return <Navigate to={account?.globalRole === "ADMIN" ? "/admin" : safeNext(params.get("next"))} replace />;
  return <Outlet />;
}
