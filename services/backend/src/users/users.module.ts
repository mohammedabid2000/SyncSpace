import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { DirectMessagesModule } from '../direct-messages/direct-messages.module.js';

@Module({
  imports: [RealtimeModule, DirectMessagesModule],
  controllers: [UsersController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
