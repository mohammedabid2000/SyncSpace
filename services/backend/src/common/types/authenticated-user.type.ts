/**
 * Claims the auth service (services/auth) signs into every access JWT.
 * Source of truth: `fastify.jwt.sign({ sub, username, email, role })` in
 * services/auth/src/routes/auth.js (login + refresh). Keep in sync.
 */
export interface AccessTokenPayload {
  /** auth.users.id (UUID) — also the backend users.id. */
  sub: string;
  /** auth.users.username */
  username: string;
  /** auth.users.email */
  email: string;
  /** auth.users.global_role */
  role: GlobalRole;
  iat: number;
  exp: number;
}

export type GlobalRole = 'USER' | 'ADMIN';

/**
 * Body returned by POST /internal/verify on the auth service
 * (services/auth/src/routes/internal.js). `globalRole` is the token's `role`
 * claim and `userId` duplicates `sub`.
 */
export type InternalVerifyResponse =
  | {
      valid: true;
      sub: string;
      userId: string;
      username: string;
      email: string;
      globalRole: GlobalRole;
    }
  | { valid: false; error: string };

/** The caller as the backend sees it, built from a verified access token. */
export interface AuthenticatedUser {
  sub: string;
  username: string;
  email: string;
  globalRole: string;
}
