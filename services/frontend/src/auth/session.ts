import type { Account } from "../data/types";

// Where the session is kept between page loads.
//
// The access token lives in this object; the refresh token stays in an HttpOnly
// cookie, out of reach of any script, which is the point of putting it there
// rather than here.

const SESSION_KEY = "syncspace.session";

export interface Session {
  account: Account;
  /** Short-lived access JWT from the auth service; absent until login is wired. */
  accessToken?: string;
}

export function readSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    // Private windows and blocked site data both throw here
    return null;
  }
}

export function writeSession(session: Session | null) {
  try {
    if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Not being able to persist is no reason to fail the sign-in
  }
}

/** The current access token, read fresh each call so a refreshed one is picked up. */
export function readAccessToken(): string | null {
  return readSession()?.accessToken ?? null;
}
