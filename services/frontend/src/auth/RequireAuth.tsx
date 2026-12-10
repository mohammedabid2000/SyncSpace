import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./authContext";
import { LoadingStatus } from "../components/Skeleton";
import { safeNext } from "./safeNext";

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

export function RedirectIfSignedIn() {
  const { account, signedIn, loading } = useAuth();
  const params = new URLSearchParams(useLocation().search);

  if (loading) return <LoadingStatus label="Checking your session" />;
  if (signedIn) return <Navigate to={account?.globalRole === "ADMIN" ? "/admin" : safeNext(params.get("next"))} replace />;
  return <Outlet />;
}
