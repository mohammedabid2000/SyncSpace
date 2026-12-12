import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { errorMessage } from "../api/client";
import { changeRelationship, listRelationships, sendFriendRequest } from "./friendsApi";
import type { Relationship } from "./friendsApi";
import { SocialContext } from "./socialContext";
import type { SocialValue } from "./socialContext";

export function SocialProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<Relationship[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ attempt: number; error: string } | null>(null);
  const reload = useCallback(() => setAttempt((previous) => previous + 1), []);

  useEffect(() => {
    let active = true;
    listRelationships().then((list) => {
      if (!active) return;
      setEntries(list);
      setLoaded({ attempt, error: "" });
    }).catch((error) => {
      if (active) setLoaded({ attempt, error: errorMessage(error, "Could not load friends. Try again.") });
    });
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    window.addEventListener("friend-updated", reload);
    return () => window.removeEventListener("friend-updated", reload);
  }, [reload]);

  const setRelationship = useCallback<SocialValue["setRelationship"]>(async (name, status) => {
    const existing = entries.find((entry) => entry.person.name === name);
    if (status === "outgoing") {
      const created = await sendFriendRequest(name);
      setEntries((previous) => [...previous.filter((entry) => entry.person.name !== name), created]);
      return;
    }
    if (!existing) return;
    await changeRelationship(existing.id, status === "friend");
    setEntries((previous) => previous.flatMap((entry) => {
      if (entry.id !== existing.id) return [entry];
      return status ? [{ ...entry, status }] : [];
    }));
  }, [entries]);

  const value = useMemo<SocialValue>(() => ({
    relationships: new Map(entries.map(({ person, status }) => [person.name, status])),
    friends: entries.filter(({ status }) => status === "friend").map(({ person }) => person),
    requests: entries.filter(({ status }) => status === "incoming").map(({ person }) => person),
    loading: loaded?.attempt !== attempt,
    error: loaded?.attempt === attempt ? loaded.error : "",
    reload,
    setRelationship,
  }), [entries, loaded, attempt, reload, setRelationship]);

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}
