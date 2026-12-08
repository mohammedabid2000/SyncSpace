import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { DirectMessagesController } from './direct-messages.controller.js';
import { DirectMessagesService } from './direct-messages.service.js';

@Module({
  imports: [PrismaModule],
  providers: [DirectMessagesService],
  controllers: [DirectMessagesController],
})
export class DirectMessagesModule {}
