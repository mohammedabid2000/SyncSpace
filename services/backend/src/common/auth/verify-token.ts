import {
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type {
  AuthenticatedUser,
  InternalVerifyResponse,
} from '../types/authenticated-user.type.js';

const logger = new Logger('verifyAccessToken');

/**
 * Mock auth is for local development only: it must be asked for explicitly
 * (AUTH_MOCK=true) and is never honoured when NODE_ENV=production.
 */
export function isAuthMockEnabled(): boolean {
  return (
    process.env.AUTH_MOCK === 'true' && process.env.NODE_ENV !== 'production'
  );
}

function mockUser(headers: Record<string, unknown>): AuthenticatedUser {
  return {
    sub:
      (headers['x-mock-user-id'] as string) ||
      '00000000-0000-0000-0000-000000000001',
    username: (headers['x-mock-username'] as string) || 'flex',
    email: (headers['x-mock-email'] as string) || 'flex@syncspace.local',
    globalRole: (headers['x-mock-role'] as string) || 'USER',
  };
}

/**
 * Resolves the caller from a bearer token by asking the auth service.
 * Fails closed: a missing/invalid token is 401, an unreachable auth service is 503.
 */
export async function verifyAccessToken(
  token: string | null | undefined,
  headers: Record<string, unknown> = {},
): Promise<AuthenticatedUser> {
  if (isAuthMockEnabled()) {
    return mockUser(headers);
  }

  if (!token) {
    throw new UnauthorizedException('Missing authentication token');
  }

  const authServiceUrl = process.env.AUTH_SERVICE_URL || 'http://auth:4000';
  let response: Response;
  try {
    response = await fetch(`${authServiceUrl}/internal/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: '{}',
    });
  } catch (error) {
    logger.error(
      `Auth service unreachable at ${authServiceUrl}: ${String(error)}`,
    );
    throw new ServiceUnavailableException('Authentication service unavailable');
  }

  if (!response.ok) {
    throw new UnauthorizedException('Invalid or expired authentication token');
  }

  const body = (await response
    .json()
    .catch(() => null)) as InternalVerifyResponse | null;
  const user = toAuthenticatedUser(body);
  if (!user) {
    throw new UnauthorizedException('Invalid or expired authentication token');
  }
  return user;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Maps the auth service's /internal/verify body to the backend's user. The
 * profile is synced from these values, so a body without a real username and
 * email is rejected rather than filled in with defaults.
 */
export function toAuthenticatedUser(
  body: InternalVerifyResponse | null | undefined,
): AuthenticatedUser | null {
  if (!body || body.valid !== true) return null;
  const { sub, username, email, globalRole } = body;
  if (
    !isNonEmptyString(sub) ||
    !isNonEmptyString(username) ||
    !isNonEmptyString(email)
  ) {
    return null;
  }
  return {
    sub,
    username,
    email,
    globalRole: globalRole === 'ADMIN' ? 'ADMIN' : 'USER',
  };
}

export function bearerToken(header: unknown): string | null {
  return typeof header === 'string' && header.startsWith('Bearer ')
    ? header.slice(7)
    : null;
}
