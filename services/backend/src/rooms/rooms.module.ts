import { Module } from '@nestjs/common';
import { RealtimeModule } from '../realtime/realtime.module.js';
import { RoomsService } from './rooms.service.js';
import { RoomInvitationsController } from './room-invitations.controller.js';
import { RoomsController } from './rooms.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OrchestratorClient } from './orchestrator.client.js';

@Module({
  imports: [PrismaModule, RealtimeModule],
  providers: [RoomsService, OrchestratorClient],
  controllers: [RoomsController, RoomInvitationsController],
  exports: [RoomsService],
})
export class RoomsModule {}
