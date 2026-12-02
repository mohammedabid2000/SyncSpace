import { Module } from '@nestjs/common';
import { RoomsService } from './rooms.service.js';
import { RoomsController } from './rooms.controller.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { OrchestratorClient } from './orchestrator.client.js';

@Module({
  imports: [PrismaModule],
  providers: [RoomsService, OrchestratorClient],
  controllers: [RoomsController],
  exports: [RoomsService],
})
export class RoomsModule {}
