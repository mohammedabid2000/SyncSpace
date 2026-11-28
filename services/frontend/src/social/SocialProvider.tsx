import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { fixtureRelationships, fixtureThreads } from "../data/fixtures";
import { findPerson } from "../data/people";
import { newId } from "../realtime/types";
import type { DirectMessage, FriendshipStatus, Person } from "../data/types";
import { SocialContext } from "./socialContext";
import type { SocialValue } from "./socialContext";

// Friends and direct messages, for the signed-in pages.
//
// This replaces the old PreviewSocialLayout: the same state, but a named provider
// rather than a route element, so Friends and Messages can be rendered — and
// tested — without standing up a router around them.

/** Someone in a relationship we have no profile for still has to render. */
function resolve(name: string): Person {
  return findPerson(name) ?? { name, online: false };
}

export function SocialProvider({ children }: { children: ReactNode }) {
  const [relationships, setRelationships] = useState<Map<string, FriendshipStatus>>(
    () => new Map(fixtureRelationships),
  );
  const [threads, setThreads] = useState<Record<string, DirectMessage[]>>(() => fixtureThreads);
  /** Thread name → epoch ms it was last opened. */
  const [lastRead, setLastRead] = useState<Record<string, number>>({});

  const setRelationship = useCallback((name: string, status: FriendshipStatus | null) => {
    // TODO(backend): POST /friends (request / accept), DELETE /friends/:name
    // (decline / remove), then reconcile with the response
    setRelationships((previous) => {
      const next = new Map(previous);
      if (status) next.set(name, status);
      else next.delete(name);
      return next;
    });
  }, []);

  const sendMessage = useCallback((name: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // TODO(backend): POST the message, then reconcile with the response
    setThreads((previous) => ({
      ...previous,
      [name]: [
        ...(previous[name] ?? []),
        { id: newId(), text: trimmed, sentAt: Date.now(), outgoing: true },
      ],
    }));
  }, []);

  const markRead = useCallback((name: string) => {
    setLastRead((previous) => ({ ...previous, [name]: Date.now() }));
  }, []);

  const unreadCount = useCallback(
    (name: string) => {
      const since = lastRead[name] ?? 0;
      return (threads[name] ?? []).filter((message) => !message.outgoing && message.sentAt > since).length;
    },
    [lastRead, threads],
  );

  const { friends, requests } = useMemo(() => {
    const friendList: Person[] = [];
    const requestList: Person[] = [];
    for (const [name, status] of relationships) {
      if (status === "friend") friendList.push(resolve(name));
      if (status === "incoming") requestList.push(resolve(name));
    }
    return { friends: friendList, requests: requestList };
  }, [relationships]);

  const value = useMemo<SocialValue>(
    () => ({
      relationships,
      friends,
      requests,
      threads,
      setRelationship,
      sendMessage,
      unreadCount,
      markRead,
    }),
    [relationships, friends, requests, threads, setRelationship, sendMessage, unreadCount, markRead],
  );

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}
