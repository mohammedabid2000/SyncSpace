import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api, applyAuthSession, authRequest, endSession, refreshSession, sessionEvents, signInWithPassword } from "../api/client";
import type { ApiUser, AuthResponse } from "../api/client";
import type { Account } from "../data/types";
import { AuthContext } from "./authContext";
import type { AuthValue } from "./authContext";
import { readAccessToken } from "./session";

function toAccount(user: ApiUser): Account {
  return {
    id: user.id,
    username: user.username,
    name: user.username,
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
  const accountRef = useRef<Account | null>(null);
  const selfUpdatingRef = useRef(false);

  useEffect(() => {
    accountRef.current = account;
  }, [account]);

  const refreshAccount = useCallback(async () => {
    const current = accountRef.current;
    if (!current?.id || !readAccessToken()) return null;
    try {
      const { user } = await api<{ user: ApiUser }>("/auth/me");
      const next = await loadAccount(user);
      if (!readAccessToken()) return null;
      setAccount(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    const expire = () => setAccount(null);
    const onProfileUpdated = () => {
      if (!selfUpdatingRef.current && active) {
        void refreshAccount();
      }
    };
    sessionEvents.addEventListener("expired", expire);
    sessionEvents.addEventListener("profile-updated", onProfileUpdated);
    refreshSession()
      .then((session) => session ? loadAccount(session.user) : null)
      .then((restored) => { if (active) setAccount(readAccessToken() ? restored : null); })
      .catch(() => { if (active) setAccount(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => {
      active = false;
      sessionEvents.removeEventListener("expired", expire);
      sessionEvents.removeEventListener("profile-updated", onProfileUpdated);
    };
  }, [refreshAccount]);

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
    const nextUsername = name.trim();
    const currentUsername = account.username ?? account.name;
    const usernameChanged = nextUsername !== currentUsername;
    const photoChanged = photo !== account.photo;

    selfUpdatingRef.current = true;
    try {
      let user: ApiUser = {
        id: account.id,
        username: currentUsername,
        email: account.email,
        displayName: currentUsername,
        avatar: account.photo ?? null,
        globalRole: account.globalRole,
      };

      if (usernameChanged) {
        const session = await authRequest<AuthResponse>("me", { username: nextUsername }, "PATCH");
        user = applyAuthSession(session);
      }

      if (photoChanged && photo?.startsWith("data:image/jpeg;base64,")) {
        if (usernameChanged) {
          await api<ApiUser>(`/users/${account.id}`, {
            method: "PATCH",
            body: JSON.stringify({ username: nextUsername, displayName: nextUsername }),
          });
        }
        const form = new FormData();
        form.set("displayName", nextUsername);
        form.set("avatar", await (await fetch(photo)).blob(), "avatar.jpg");
        user = {
          ...user,
          ...await api<ApiUser>(`/users/${account.id}/avatar`, { method: "PATCH", body: form }),
        };
      } else if (usernameChanged || photoChanged) {
        user = {
          ...user,
          ...await api<ApiUser>(`/users/${account.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              ...(usernameChanged ? { username: nextUsername, displayName: nextUsername } : { displayName: nextUsername }),
              ...(photoChanged ? { avatar: photo } : {}),
            }),
          }),
        };
      }

      setAccount(toAccount({ ...user, username: nextUsername, globalRole: account.globalRole }));
    } finally {
      selfUpdatingRef.current = false;
    }
  }, [account]);

  const value = useMemo<AuthValue>(
    () => ({ account, loading, signedIn: account !== null, signIn, signUp, signOut, updateAccount, refreshAccount }),
    [account, loading, signIn, signUp, signOut, updateAccount, refreshAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
