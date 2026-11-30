import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { FriendsService } from './friends.service.js';
import { SendFriendRequestDto } from './dto/send-friend-request.dto.js';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

@Controller('friends')
@UseGuards(AuthGuard)
export class FriendsController {
  constructor(private readonly friendsService: FriendsService) {}

  @Post('request')
  async sendRequest(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SendFriendRequestDto,
  ) {
    return this.friendsService.sendRequest(user.sub, dto);
  }

  @Get()
  async getFriends(@CurrentUser() user: AuthenticatedUser) {
    return this.friendsService.getFriends(user.sub);
  }

  @Get('requests')
  async getRequests(@CurrentUser() user: AuthenticatedUser) {
    return this.friendsService.getRequests(user.sub);
  }

  @Get('search')
  async searchUsers(
    @CurrentUser() user: AuthenticatedUser,
    @Query('q') query = '',
  ) {
    return this.friendsService.searchUsers(query, user.sub);
  }

  @Patch(':id/accept')
  async acceptRequest(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.friendsService.acceptRequest(id, user.sub);
  }

  @Patch(':id/block')
  async blockUser(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.friendsService.blockUser(id, user.sub);
  }

  @Delete(':id')
  async removeFriendship(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.friendsService.removeFriendship(id, user.sub);
  }
}
