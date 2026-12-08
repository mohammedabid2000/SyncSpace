import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { DirectMessagesService } from './direct-messages.service.js';
import { SendDirectMessageDto } from './dto/send-direct-message.dto.js';
import { ReadDirectMessagesQuery } from './dto/read-direct-messages.query.js';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

@Controller('direct-messages')
@UseGuards(AuthGuard)
export class DirectMessagesController {
  constructor(private readonly directMessages: DirectMessagesService) {}

  /** The signed-in user's conversations, most recent first, with unread counts. */
  @Get()
  async listConversations(@CurrentUser() user: AuthenticatedUser) {
    return this.directMessages.conversations(user.sub);
  }

  /** Read the conversation with `username`; marks their messages as read. */
  @Get(':username')
  async read(
    @CurrentUser() user: AuthenticatedUser,
    @Param('username') username: string,
    @Query() query: ReadDirectMessagesQuery,
  ) {
    return this.directMessages.read(user.sub, username, query);
  }

  /** Send a direct message to `username` (must be an accepted friend). */
  @Post(':username')
  async send(
    @CurrentUser() user: AuthenticatedUser,
    @Param('username') username: string,
    @Body() dto: SendDirectMessageDto,
  ) {
    return this.directMessages.send(user.sub, username, dto.content);
  }
}
