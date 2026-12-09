import { Module } from '@nestjs/common';
import { RoomGateway } from './room.gateway.js';
import { PresenceService } from './presence.service.js';
import { RoomEventBus } from './room-event-bus.js';
import { PrismaModule } from '../prisma/prisma.module.js';

@Module({
  imports: [PrismaModule],
  providers: [RoomGateway, PresenceService, RoomEventBus],
  exports: [PresenceService, RoomGateway, RoomEventBus],
})
export class RealtimeModule {}
