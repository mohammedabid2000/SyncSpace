import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from './auth.guard.js';
import { ProfileSyncService } from '../auth/profile-sync.service.js';

describe('AuthGuard', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  let profileSync: { sync: ReturnType<typeof vi.fn> };
  let guard: AuthGuard;

  const verifiedUser = {
    sub: 'user-123',
    username: 'alice',
    email: 'alice@example.com',
    globalRole: 'USER',
  };

  /** Same shape as the auth service's /internal/verify response. */
  const authServiceAccepts = () =>
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: verifiedUser.sub, ...verifiedUser }),
    });

  beforeEach(() => {
    process.env = { ...originalEnv, AUTH_SERVICE_URL: 'http://auth:4000' };
    vi.restoreAllMocks();
    profileSync = { sync: vi.fn().mockResolvedValue(undefined) };
    guard = new AuthGuard(profileSync as unknown as ProfileSyncService);
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  const createMockContext = (headers: Record<string, string> = {}) => {
    const request: { headers: Record<string, string>; user?: unknown } = {
      headers,
    };
    return {
      request,
      ctx: {
        switchToHttp: () => ({
          getRequest: () => request,
        }),
      } as unknown as ExecutionContext,
    };
  };

  it('sends an empty JSON body to /internal/verify', async () => {
    const fetchMock = authServiceAccepts();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const { ctx, request } = createMockContext({ authorization: 'Bearer test-token' });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('http://auth:4000/internal/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-token',
      },
      body: '{}',
    });
    expect(request.user).toEqual(verifiedUser);
  });

  it('creates or refreshes the profile of the verified user', async () => {
    globalThis.fetch = authServiceAccepts() as unknown as typeof fetch;
    const { ctx } = createMockContext({ authorization: 'Bearer test-token' });

    await guard.canActivate(ctx);
    expect(profileSync.sync).toHaveBeenCalledWith(verifiedUser);
  });

  it('fails the request when the profile cannot be synced', async () => {
    globalThis.fetch = authServiceAccepts() as unknown as typeof fetch;
    profileSync.sync.mockRejectedValue(new Error('db down'));
    const { ctx, request } = createMockContext({ authorization: 'Bearer test-token' });

    await expect(guard.canActivate(ctx)).rejects.toThrow('db down');
    expect(request.user).toBeUndefined();
  });

  it('throws UnauthorizedException when auth service returns non-ok response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
    const { ctx } = createMockContext({ authorization: 'Bearer bad-token' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(profileSync.sync).not.toHaveBeenCalled();
  });

  it('rejects a request with no token, even with x-mock-* headers or AUTH_MOCK=true', async () => {
    process.env.AUTH_MOCK = 'true';
    process.env.NODE_ENV = 'development';
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { ctx } = createMockContext({ 'x-mock-user-id': 'attacker', 'x-mock-role': 'ADMIN' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not trust an unsigned JWT', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
    const forged = `x.${Buffer.from(JSON.stringify({ sub: 'admin', globalRole: 'ADMIN' })).toString('base64')}.x`;

    const { ctx } = createMockContext({ authorization: `Bearer ${forged}` });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('fails closed with 503 when the auth service is unreachable', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;

    const { ctx, request } = createMockContext({ authorization: 'Bearer test-token' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ServiceUnavailableException);
    expect(request.user).toBeUndefined();
  });
});
