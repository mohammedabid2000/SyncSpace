import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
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

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => verifiedUser,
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
});
