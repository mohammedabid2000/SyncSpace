import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { toAuthenticatedUser, verifyAccessToken } from './verify-token.js';

/** Exactly what services/auth/src/routes/internal.js returns for a valid token. */
const authServiceBody = {
  valid: true as const,
  sub: '3c3c6263-0000-4000-8000-000000000000',
  userId: '3c3c6263-0000-4000-8000-000000000000',
  username: 'flex',
  email: 'flex@gmail.test',
  globalRole: 'USER' as const,
};

describe('toAuthenticatedUser', () => {
  it('maps the auth service verify body to the real username and email', () => {
    expect(toAuthenticatedUser(authServiceBody)).toEqual({
      sub: authServiceBody.sub,
      username: 'flex',
      email: 'flex@gmail.test',
      globalRole: 'USER',
    });
  });

  it('keeps the ADMIN role', () => {
    expect(
      toAuthenticatedUser({ ...authServiceBody, globalRole: 'ADMIN' })
        ?.globalRole,
    ).toBe('ADMIN');
  });

  it.each([
    ['missing username', { ...authServiceBody, username: undefined }],
    ['blank username', { ...authServiceBody, username: '  ' }],
    ['missing email', { ...authServiceBody, email: undefined }],
    ['missing sub', { ...authServiceBody, sub: undefined }],
    ['valid: false', { valid: false, error: 'Invalid or expired token' }],
  ])('rejects a body with %s', (_label, body) => {
    expect(toAuthenticatedUser(body as never)).toBeNull();
  });
});

describe('verifyAccessToken', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.AUTH_MOCK = 'false';
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
  });

  it('returns the token owner from the auth service', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(authServiceBody))),
    );
    await expect(verifyAccessToken('tok')).resolves.toMatchObject({
      username: 'flex',
      email: 'flex@gmail.test',
    });
  });

  it('rejects a verified token that carries no email instead of inventing one', async () => {
    const { email: _email, ...withoutEmail } = authServiceBody;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify(withoutEmail))),
    );
    await expect(verifyAccessToken('tok')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
