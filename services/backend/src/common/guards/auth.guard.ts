import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { bearerToken, verifyAccessToken } from '../auth/verify-token.js';
import { ProfileSyncService } from '../auth/profile-sync.service.js';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly profileSync: ProfileSyncService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const token = bearerToken(request.headers['authorization']);
    const user = await verifyAccessToken(token);
    await this.profileSync.sync(user);
    request.user = user;
    return true;
  }
}
