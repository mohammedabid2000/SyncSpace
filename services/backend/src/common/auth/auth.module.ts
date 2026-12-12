import { Global, Module } from '@nestjs/common';
import { UserProfileSyncService } from './user-profile-sync.service.js';

@Global()
@Module({
  providers: [UserProfileSyncService],
  exports: [UserProfileSyncService],
})
export class AuthModule {}
