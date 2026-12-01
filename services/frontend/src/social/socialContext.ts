import { createContext, useContext } from "react";
import type { DirectMessage, FriendshipStatus, Person } from "../data/types";

export interface SocialValue {
  relationships: Map<string, FriendshipStatus>;
  /** Friends, resolved to people. */
  friends: Person[];
  /** Incoming requests waiting for an answer. */
  requests: Person[];
  threads: Record<string, DirectMessage[]>;
  /** Sets a status, or removes the relationship entirely with null. */
  setRelationship: (name: string, status: FriendshipStatus | null) => void;
  sendMessage: (name: string, text: string) => void;
  /** Incoming messages in this thread since it was last opened. */
  unreadCount: (name: string) => number;
  markRead: (name: string) => void;
}

export const SocialContext = createContext<SocialValue | null>(null);

export function useSocial(): SocialValue {
  const value = useContext(SocialContext);
  if (!value) throw new Error("useSocial must be used inside <SocialProvider>");
  return value;
}
