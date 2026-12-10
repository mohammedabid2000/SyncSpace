import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { RoomsService } from './rooms.service.js';
import { RoomInvitationsController } from './room-invitations.controller.js';
import { RoomsController } from './rooms.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NekoControlClient } from './neko-control.client.js';
import { OrchestratorClient } from './orchestrator.client.js';

@Module({
  imports: [PrismaModule, RealtimeModule],
  providers: [RoomsService, OrchestratorClient, NekoControlClient],
  controllers: [RoomsController, RoomInvitationsController],
  exports: [RoomsService],
})
export class RoomsModule {}
