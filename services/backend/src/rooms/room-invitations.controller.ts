import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { RoomsService } from './rooms.service.js';

@Controller('room-invitations')
@UseGuards(AuthGuard)
export class RoomInvitationsController {
  constructor(private readonly rooms: RoomsService) {}

  @Get('unread')
  unread(@CurrentUser() user: AuthenticatedUser) {
    return this.rooms.hasUnreadInvitations(user.sub);
  }

  @Post('read')
  @HttpCode(200)
  read(@CurrentUser() user: AuthenticatedUser) {
    return this.rooms.readInvitations(user.sub);
  }

  @Post(':roomId/recipients/:recipientId')
  @HttpCode(204)
  send(
    @Param('roomId', new ParseUUIDPipe()) roomId: string,
    @Param('recipientId', new ParseUUIDPipe()) recipientId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.rooms.inviteFriend(roomId, user.sub, recipientId);
  }

  @Post(':roomId/join')
  @HttpCode(204)
  async join(
    @Param('roomId', new ParseUUIDPipe()) roomId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.rooms.joinRoom(roomId, user, true);
  }
}
