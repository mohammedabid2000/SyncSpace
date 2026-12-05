import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { bearerToken, verifyAccessToken } from '../auth/verify-token.js';

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = bearerToken(request.headers['authorization']);
    request.user = await verifyAccessToken(token, request.headers);
    return true;
  }
}
