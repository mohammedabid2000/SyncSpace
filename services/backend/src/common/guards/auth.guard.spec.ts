import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthGuard } from './auth.guard.js';

function context(headers: Record<string, string>) {
  const request: { headers: Record<string, string>; user?: unknown } = { headers };
  const executionContext = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as ExecutionContext;
  return { request, executionContext };
}

describe('AuthGuard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('allows a mock user only when mock mode is enabled', async () => {
    vi.stubEnv('AUTH_MOCK', 'true');
    const { request, executionContext } = context({ 'x-mock-user-id': 'local-user' });

    await expect(new AuthGuard().canActivate(executionContext)).resolves.toBe(true);
    expect(request.user).toMatchObject({ sub: 'local-user' });
  });

  it('rejects a missing token in real authentication mode', async () => {
    vi.stubEnv('AUTH_MOCK', 'false');
    const { request, executionContext } = context({ 'x-mock-user-id': 'fake-owner' });

    await expect(new AuthGuard().canActivate(executionContext)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });

  it('rejects a mock identity when mock mode is not explicitly enabled', async () => {
    vi.stubEnv('AUTH_MOCK', '');
    const { request, executionContext } = context({ 'x-mock-user-id': 'fake-owner' });

    await expect(new AuthGuard().canActivate(executionContext)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });

  it('rejects a token the auth service does not verify', async () => {
    vi.stubEnv('AUTH_MOCK', 'false');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401 }));
    const { request, executionContext } = context({ authorization: 'Bearer invalid' });

    await expect(new AuthGuard().canActivate(executionContext)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });

  it('rejects an unreachable auth service instead of using a mock user', async () => {
    vi.stubEnv('AUTH_MOCK', 'false');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('connection refused')));
    const { request, executionContext } = context({
      authorization: 'Bearer token',
      'x-mock-user-id': 'fake-owner',
    });

    await expect(new AuthGuard().canActivate(executionContext)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });

  it('accepts the identity returned by the auth service', async () => {
    vi.stubEnv('AUTH_MOCK', 'false');
    const verified = { valid: true, userId: 'verified-user', username: 'alice', globalRole: 'USER' };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => verified });
    vi.stubGlobal('fetch', fetchMock);
    const { request, executionContext } = context({ authorization: 'Bearer valid' });

    await expect(new AuthGuard().canActivate(executionContext)).resolves.toBe(true);
    expect(request.user).toEqual({ sub: 'verified-user', username: 'alice', globalRole: 'USER' });
    expect(fetchMock).toHaveBeenCalledWith('http://auth:4000/internal/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid' },
      body: '{}',
    });
  });

  it('rejects a successful response without a verified user ID', async () => {
    vi.stubEnv('AUTH_MOCK', 'false');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ valid: true, username: 'alice', globalRole: 'USER' }),
    }));
    const { request, executionContext } = context({ authorization: 'Bearer token' });

    await expect(new AuthGuard().canActivate(executionContext)).rejects.toThrow(UnauthorizedException);
    expect(request.user).toBeUndefined();
  });
});
