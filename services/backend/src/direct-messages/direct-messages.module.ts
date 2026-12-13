import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { DirectMessagesController } from './direct-messages.controller.js';
import { DirectMessagesGateway } from './direct-messages.gateway.js';
import { DirectMessagesService } from './direct-messages.service.js';

@Module({
  imports: [PrismaModule, RealtimeModule],
  providers: [DirectMessagesService, DirectMessagesGateway],
  controllers: [DirectMessagesController],
  exports: [DirectMessagesGateway],
})
export class DirectMessagesModule {}
