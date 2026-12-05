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
  private readonly useMock =
    process.env.AUTH_MOCK !== 'false'; // Default to mock enabled until auth service is deployed

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const authHeader = request.headers['authorization'];

    // 1. If real Auth Service integration is enabled and token is present
    if (!this.useMock && authHeader?.startsWith('Bearer ')) {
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
          throw new UnauthorizedException('Invalid or expired authentication token');
        }

        const user = (await response.json()) as AuthenticatedUser;
        request.user = user;
        return true;
      } catch (error) {
        if (error instanceof UnauthorizedException) {
          throw error;
        }
        this.logger.warn(
          `Auth service unreachable at ${this.authServiceUrl}, falling back to mock mode: ${String(error)}`,
        );
      }
    }

    // 2. Mock mode for local development (during ~4 days wait)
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
