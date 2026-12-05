import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import {
  ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from './auth.guard.js';

describe('AuthGuard', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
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

  it('sends an empty JSON body to /internal/verify when AUTH_MOCK=false', async () => {
    process.env.AUTH_MOCK = 'false';
    process.env.AUTH_SERVICE_URL = 'http://auth:4000';

    const verifiedUser = {
      sub: 'user-123',
      username: 'alice',
      email: 'alice@example.com',
      globalRole: 'USER',
    };

    // Same shape as the auth service's /internal/verify response.
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, userId: verifiedUser.sub, ...verifiedUser }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const guard = new AuthGuard();
    const { ctx, request } = createMockContext({
      authorization: 'Bearer test-token',
    });

    const allowed = await guard.canActivate(ctx);

    expect(allowed).toBe(true);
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

  it('throws UnauthorizedException when auth service returns non-ok response', async () => {
    process.env.AUTH_MOCK = 'false';
    process.env.AUTH_SERVICE_URL = 'http://auth:4000';

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
    }) as unknown as typeof fetch;

    const guard = new AuthGuard();
    const { ctx } = createMockContext({
      authorization: 'Bearer bad-token',
    });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('rejects a request with no token instead of using a mock user', async () => {
    delete process.env.AUTH_MOCK;
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { ctx } = createMockContext({ 'x-mock-user-id': 'attacker' });
    await expect(new AuthGuard().canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not trust an unsigned JWT', async () => {
    delete process.env.AUTH_MOCK;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
    const forged = `x.${Buffer.from(JSON.stringify({ sub: 'admin', globalRole: 'ADMIN' })).toString('base64')}.x`;

    const { ctx } = createMockContext({ authorization: `Bearer ${forged}` });
    await expect(new AuthGuard().canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('fails closed with 503 when the auth service is unreachable', async () => {
    process.env.AUTH_MOCK = 'false';
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;

    const { ctx, request } = createMockContext({ authorization: 'Bearer test-token' });
    await expect(new AuthGuard().canActivate(ctx)).rejects.toThrow(ServiceUnavailableException);
    expect(request.user).toBeUndefined();
  });

  it('uses the mock user only when AUTH_MOCK=true outside production', async () => {
    process.env.AUTH_MOCK = 'true';
    process.env.NODE_ENV = 'development';
    const { ctx, request } = createMockContext({ 'x-mock-user-id': 'dev-user' });

    await expect(new AuthGuard().canActivate(ctx)).resolves.toBe(true);
    expect(request.user).toMatchObject({ sub: 'dev-user' });
  });

  it('ignores AUTH_MOCK=true in production', async () => {
    process.env.AUTH_MOCK = 'true';
    process.env.NODE_ENV = 'production';
    const { ctx } = createMockContext({ 'x-mock-user-id': 'attacker' });

    await expect(new AuthGuard().canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });
});
