import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { api, authRequest, endSession, refreshSession, sessionEvents, signInWithPassword } from "../api/client";
import type { ApiUser } from "../api/client";
import type { Account } from "../data/types";
import { AuthContext } from "./authContext";
import type { AuthValue } from "./authContext";
import { readAccessToken } from "./session";

function toAccount(user: ApiUser): Account {
  return {
    id: user.id,
    username: user.username,
    name: user.displayName || user.username,
    email: user.email,
    photo: user.avatar ?? undefined,
    globalRole: user.globalRole,
  };
}

async function loadAccount(user: ApiUser) {
  try {
    return toAccount({ ...user, ...await api<ApiUser>(`/users/${user.id}`) });
  } catch {
    return toAccount(user);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const expire = () => setAccount(null);
    sessionEvents.addEventListener("expired", expire);
    refreshSession()
      .then((session) => session ? loadAccount(session.user) : null)
      .then((restored) => { if (active) setAccount(readAccessToken() ? restored : null); })
      .catch(() => { if (active) setAccount(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      sessionEvents.removeEventListener("expired", expire);
    };
  }, []);

  const signIn = useCallback<AuthValue["signIn"]>(async ({ username, password }) => {
    const next = await loadAccount(await signInWithPassword(username.trim(), password));
    setAccount(next);
    return next;
  }, []);

  const signUp = useCallback<AuthValue["signUp"]>(async ({ username, email, password }) => {
    await authRequest("register", { username: username.trim(), email: email.trim(), password });
    return signIn({ username, password });
  }, [signIn]);

  const signOut = useCallback<AuthValue["signOut"]>(async () => {
    await endSession();
    setAccount(null);
  }, []);

  const updateAccount = useCallback<AuthValue["updateAccount"]>(async ({ name, photo }) => {
    if (!account?.id) return;
    let user: ApiUser;
    if (photo !== account.photo && photo?.startsWith("data:image/jpeg;base64,")) {
      const form = new FormData();
      form.set("displayName", name);
      form.set("avatar", await (await fetch(photo)).blob(), "avatar.jpg");
      user = await api<ApiUser>(`/users/${account.id}/avatar`, { method: "PATCH", body: form });
    } else {
      user = await api<ApiUser>(`/users/${account.id}`, {
        method: "PATCH",
        body: JSON.stringify({ displayName: name, ...(photo !== account.photo ? { avatar: photo } : {}) }),
      });
    }
    setAccount(toAccount({ ...user, globalRole: account.globalRole }));
  }, [account]);

  const value = useMemo<AuthValue>(
    () => ({ account, loading, signedIn: account !== null, signIn, signUp, signOut, updateAccount }),
    [account, loading, signIn, signUp, signOut, updateAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
