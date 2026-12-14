export interface AccessTokenPayload {
  sub: string;
  username: string;
  email: string;
  role: GlobalRole;
  iat: number;
  exp: number;
}

export type GlobalRole = 'USER' | 'ADMIN';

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

export interface AuthenticatedUser {
  sub: string;
  username: string;
  email: string;
  globalRole: string;
}
