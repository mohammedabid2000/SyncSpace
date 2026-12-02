import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../types/authenticated-user.type.js';

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);
  private readonly authServiceUrl =
    process.env.AUTH_SERVICE_URL || 'http://auth:4000';
  private readonly useMock = process.env.AUTH_MOCK === 'true';

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers['authorization'];

    // Real authentication must never fall through to mock mode.
    if (!this.useMock) {
      if (
        typeof authHeader !== 'string' ||
        !authHeader.startsWith('Bearer ') ||
        !authHeader.slice(7).trim()
      ) {
        throw new UnauthorizedException('Bearer token required');
      }

      try {
        const response = await fetch(`${this.authServiceUrl}/internal/verify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: authHeader,
          },
          body: '{}',
        });

        if (!response.ok) {
          throw new UnauthorizedException('Invalid or expired token');
        }

        const verified = (await response.json()) as {
          valid?: boolean;
          userId?: string;
          username?: string;
          globalRole?: string;
        };
        if (
          verified?.valid !== true ||
          typeof verified.userId !== 'string' ||
          !verified.userId ||
          typeof verified.username !== 'string' ||
          typeof verified.globalRole !== 'string'
        ) {
          throw new UnauthorizedException('Invalid user identity');
        }

        const user: AuthenticatedUser = {
          sub: verified.userId,
          username: verified.username,
          globalRole: verified.globalRole,
        };
        request.user = user;
        return true;
      } catch (error) {
        if (error instanceof UnauthorizedException) throw error;

        this.logger.warn(`Auth verification failed: ${String(error)}`);
        throw new UnauthorizedException('Authentication could not be verified');
      }
    }

    // Mock mode is available only when explicitly enabled for local development.
    // Supports custom user id via header: x-mock-user-id
    const mockSub =
      (request.headers['x-mock-user-id'] as string) ||
      '00000000-0000-0000-0000-000000000001';
    const mockUsername =
      (request.headers['x-mock-username'] as string) || 'flex';
    const mockEmail =
      (request.headers['x-mock-email'] as string) || 'flex@syncspace.local';
    const mockRole =
      (request.headers['x-mock-role'] as string) || 'USER';

    // If Authorization header with simple JWT was passed, attempt lightweight decode
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const parts = token.split('.');
      if (parts.length === 3) {
        try {
          const payload = JSON.parse(
            Buffer.from(parts[1], 'base64').toString('utf8'),
          );
          if (payload.sub) {
            request.user = {
              sub: payload.sub,
              username: payload.username || mockUsername,
              email: payload.email || mockEmail,
              globalRole: payload.globalRole || mockRole,
            };
            return true;
          }
        } catch {
          // Fall through to default mock
        }
      }
    }

    request.user = {
      sub: mockSub,
      username: mockUsername,
      email: mockEmail,
      globalRole: mockRole,
    };

    return true;
  }
}
