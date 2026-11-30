import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { getAccount } from "../data/people";
import type { Account } from "../data/types";
import { AuthContext } from "./authContext";
import type { AuthValue } from "./authContext";
import { readSession, writeSession } from "./session";

// Who is signed in, for the whole app.
//
// The session survives a refresh. Each method is where one call to Dev 4's auth
// service will go; the components above never learn the difference.

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(() => readSession()?.account ?? null);

  const start = useCallback((next: Account) => {
    setAccount(next);
    writeSession({ account: next });
    return next;
  }, []);

  const signIn = useCallback<AuthValue["signIn"]>(
    async ({ username }) => {
      // TODO(backend): POST /auth/login, then start the session with the response
      const base = getAccount();
      return start({ ...base, name: username || base.name });
    },
    [start],
  );

  const signUp = useCallback<AuthValue["signUp"]>(
    async ({ username, email }) => {
      // TODO(backend): POST /auth/register
      const base = getAccount();
      return start({ ...base, name: username || base.name, email: email || base.email });
    },
    [start],
  );

  const signOut = useCallback(() => {
    // TODO(backend): POST /auth/logout so the refresh token is revoked
    setAccount(null);
    writeSession(null);
  }, []);

  const updateAccount = useCallback((changes: Partial<Account>) => {
    setAccount((previous) => {
      if (!previous) return previous;
      const next = { ...previous, ...changes };
      writeSession({ account: next });
      return next;
    });
  }, []);

  const value = useMemo<AuthValue>(
    () => ({ account, signedIn: account !== null, signIn, signUp, signOut, updateAccount }),
    [account, signIn, signUp, signOut, updateAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
