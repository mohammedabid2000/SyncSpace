import { readAccessToken, writeAccessToken } from "../auth/session";

export const API_URL = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");

export interface ApiUser {
  id: string;
  username: string;
  email: string;
  displayName: string | null;
  avatar?: string | null;
  globalRole?: "USER" | "ADMIN";
}

interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: ApiUser;
}

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit, token: string | null = null): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_URL}${path}`, { ...init, headers, credentials: "include" });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    const message = body?.message ?? body?.error;
    throw new ApiError(response.status, Array.isArray(message) ? message.join(". ") : typeof message === "string" ? message : "Request failed");
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>;
}

const signedOutKey = "syncspace-signed-out";
let knownSignedOut = false;
try { knownSignedOut = localStorage.getItem(signedOutKey) === "1"; } catch { /* Storage is optional. */ }

export function allowSessionRestore() {
  knownSignedOut = false;
  try { localStorage.removeItem(signedOutKey); } catch { /* Continue in memory. */ }
}

function markSignedOut() {
  knownSignedOut = true;
  writeAccessToken(null);
  accessExpiresAt = 0;
  try { localStorage.setItem(signedOutKey, "1"); } catch { /* Continue in memory. */ }
}

let accessExpiresAt = 0;
let signingOut = false;
let refreshing: Promise<AuthResponse | null> | null = null;
export const sessionEvents = new EventTarget();

export function refreshSession() {
  if (signingOut || knownSignedOut) return Promise.resolve(null);
  refreshing ??= request<AuthResponse>("/auth/refresh", { method: "POST" })
    .then((session) => {
      writeAccessToken(session.accessToken);
      accessExpiresAt = Date.now() + session.expiresIn * 1000;
      return session;
    })
    .catch((error: unknown) => {
      if (!(error instanceof ApiError && error.status === 401)) throw error;
      markSignedOut();
      sessionEvents.dispatchEvent(new Event("expired"));
      return null;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

export function authRequest<T>(path: string, body?: object): Promise<T> {
  return request<T>(`/auth/${path}`, { method: "POST", body: body && JSON.stringify(body) }, readAccessToken());
}

export async function signInWithPassword(identifier: string, password: string) {
  const session = await authRequest<AuthResponse>("login", { identifier, password });
  allowSessionRestore();
  writeAccessToken(session.accessToken);
  accessExpiresAt = Date.now() + session.expiresIn * 1000;
  return session.user;
}

export async function ensureAccessToken() {
  const current = readAccessToken();
  if (current && accessExpiresAt > Date.now() + 10_000) return current;
  return (await refreshSession())?.accessToken ?? null;
}

export async function endSession() {
  signingOut = true;
  try {
    // Finish any pending rotation so logout revokes the cookie the browser actually holds.
    await refreshing?.catch(() => null);
    await authRequest("logout");
    markSignedOut();
    sessionEvents.dispatchEvent(new Event("expired"));
  } finally {
    signingOut = false;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = readAccessToken();
  try {
    return await request<T>(path, init, token);
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error;
    if (token === readAccessToken() && !await refreshSession()) throw error;
    const current = readAccessToken();
    if (!current) throw error;
    return request<T>(path, init, current);
  }
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}
