import { vi } from 'vitest';
import type { AuthenticatedUser } from '../src/common/types/authenticated-user.type.js';

/**
 * e2e only. The app has no mock login: every token goes to the auth service.
 * This setup file (see vitest.config.e2e.ts) swaps token verification for a
 * stand-in that reads the caller out of a fake token made by `authAs`, so the
 * suite runs without the auth service. It is never loaded by the app.
 */
const PREFIX = 'e2e.';

export const ADMIN_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Headers that sign a request in as `sub`. Without a username/email, each id
 * gets its own, so two test users never clash on the unique columns.
 */
export function authAs(
  sub: string,
  extra: Partial<Omit<AuthenticatedUser, 'sub'>> = {},
): { Authorization: string } {
  const user: AuthenticatedUser = {
    sub,
    username: extra.username ?? `e2e_${sub}`,
    email: extra.email ?? `${sub}@e2e.test`,
    globalRole: extra.globalRole ?? 'USER',
  };
  return { Authorization: `Bearer ${PREFIX}${Buffer.from(JSON.stringify(user)).toString('base64url')}` };
}

vi.mock('../src/common/auth/verify-token.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/common/auth/verify-token.js')>();
  const { UnauthorizedException } = await import('@nestjs/common');
  return {
    ...real,
    verifyAccessToken: async (token: string | null | undefined): Promise<AuthenticatedUser> => {
      if (!token?.startsWith(PREFIX)) {
        throw new UnauthorizedException('Missing authentication token');
      }
      return JSON.parse(Buffer.from(token.slice(PREFIX.length), 'base64url').toString());
    },
  };
});
