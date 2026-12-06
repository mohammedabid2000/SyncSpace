import { Global, Module } from '@nestjs/common';
import { ProfileSyncService } from './profile-sync.service.js';

/** Global so AuthGuard can get ProfileSyncService in every module that uses it. */
@Global()
@Module({
  providers: [ProfileSyncService],
  exports: [ProfileSyncService],
})
export class AuthModule {}
