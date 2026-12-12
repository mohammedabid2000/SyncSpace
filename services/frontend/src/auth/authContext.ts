import { createContext, useContext } from "react";
import type { Account } from "../data/types";


export interface AuthValue {
  account: Account | null;
  signedIn: boolean;
  loading: boolean;
  signIn: (credentials: { username: string; password: string }) => Promise<Account>;
  signUp: (details: { username: string; email: string; password: string }) => Promise<Account>;
  signOut: () => Promise<void>;
  updateAccount: (changes: Pick<Account, "name" | "photo">) => Promise<void>;
  refreshAccount?: () => Promise<Account | null>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

export function useAccount(): Account {
  const { account } = useAuth();
  if (!account) throw new Error("useAccount must be used inside <RequireAuth>");
  return account;
}
