import { Global, Module } from '@nestjs/common';
import { UserProfileSyncService } from './user-profile-sync.service.js';

/**
 * Global so the AuthGuard (used through @UseGuards in several modules) and the
 * WebSocket gateway share one UserProfileSyncService and therefore one cache.
 */
@Global()
@Module({
  providers: [UserProfileSyncService],
  exports: [UserProfileSyncService],
})
export class AuthModule {}
