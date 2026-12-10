import { createContext, useContext } from "react";
import type { FriendshipStatus, Person } from "../data/types";

export interface SocialValue {
  relationships: Map<string, FriendshipStatus>;
  friends: Person[];
  requests: Person[];
  loading: boolean;
  error: string;
  reload: () => void;
  setRelationship: (name: string, status: FriendshipStatus | null) => Promise<void>;
}

export const SocialContext = createContext<SocialValue | null>(null);

export function useSocial(): SocialValue {
  const value = useContext(SocialContext);
  if (!value) throw new Error("useSocial must be used inside <SocialProvider>");
  return value;
}
