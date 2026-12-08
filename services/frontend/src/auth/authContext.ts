import { createContext, useContext } from "react";
import type { Account } from "../data/types";

// The context and its hooks live apart from the provider component so that every
// file either exports components or does not — which is what keeps Vite's fast
// refresh working while editing.

export interface AuthValue {
  account: Account | null;
  signedIn: boolean;
  loading: boolean;
  signIn: (credentials: { username: string; password: string }) => Promise<Account>;
  signUp: (details: { username: string; email: string; password: string }) => Promise<Account>;
  signOut: () => Promise<void>;
  /** Profile edits from the account page. */
  updateAccount: (changes: Pick<Account, "name" | "photo">) => Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside <AuthProvider>");
  return value;
}

/**
 * The signed-in account, for screens that only ever render behind <RequireAuth>
 * and would otherwise have to null-check on every line.
 */
export function useAccount(): Account {
  const { account } = useAuth();
  if (!account) throw new Error("useAccount must be used inside <RequireAuth>");
  return account;
}
