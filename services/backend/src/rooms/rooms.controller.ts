import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RoomsService } from './rooms.service.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { UpdateMemberRoleDto } from './dto/update-member-role.dto.js';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { RoomRoleGuard } from '../common/guards/room-role.guard.js';
import { Roles } from '../common/decorators/roles.decorator.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { RoomRole } from '@prisma/client';

@Controller('rooms')
@UseGuards(AuthGuard, RoomRoleGuard)
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() createRoomDto: CreateRoomDto,
  ) {
    return this.roomsService.create(user, createRoomDto);
  }

  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.roomsService.findAll(user.sub);
  }

  @Get(':id')
  async findOne(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.roomsService.findOne(id);
  }

  @Get(':id/neko-connection')
  @Header('Cache-Control', 'no-store')
  async getNekoConnection(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.roomsService.getNekoConnection(id, user.sub);
  }

  @Get(':id/messages')
  async getMessages(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.roomsService.getRoomMessages(id);
  }

  @Patch(':id')
  @Roles(RoomRole.OWNER)
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() updateRoomDto: UpdateRoomDto,
  ) {
    return this.roomsService.update(id, updateRoomDto);
  }

  @Delete(':id')
  @Roles(RoomRole.OWNER)
  async remove(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.roomsService.remove(id);
  }

  @Post(':id/join')
  async join(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.roomsService.joinRoom(id, user);
  }

  @Get(':id/viewers')
  @Roles(RoomRole.OWNER)
  viewers(@Param('id', new ParseUUIDPipe()) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.roomsService.viewers(id, user.sub);
  }

  @Post(':id/leave')
  async leave(
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body('successorUserId', new ParseUUIDPipe({ optional: true })) successorUserId?: string,
  ) {
    return this.roomsService.leaveRoom(id, user.sub, successorUserId);
  }

  @Patch(':id/members/:userId/role')
  @Roles(RoomRole.OWNER)
  async updateMemberRole(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) targetUserId: string,
    @Body() updateRoleDto: UpdateMemberRoleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.roomsService.updateMemberRole(
      id,
      targetUserId,
      updateRoleDto.role,
      user.sub,
    );
  }

  @Delete(':id/members/:userId')
  @Roles(RoomRole.OWNER, RoomRole.MODERATOR)
  async kickMember(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) targetUserId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.roomsService.kickMember(id, targetUserId, user.sub);
  }
}
