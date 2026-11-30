import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { WorkspacesService } from './workspaces.service.js';
import { CreateWorkspaceDto } from './dto/create-workspace.dto.js';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto.js';
import { CreateWorkspaceRoomDto } from './dto/create-workspace-room.dto.js';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

@Controller('workspaces')
@UseGuards(AuthGuard)
export class WorkspacesController {
  constructor(private readonly workspacesService: WorkspacesService) {}

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkspaceDto,
  ) {
    return this.workspacesService.create(user.sub, dto);
  }

  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.workspacesService.findAll(user.sub);
  }

  @Get(':idOrSlug')
  async findOne(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.workspacesService.findOne(idOrSlug, user.sub);
  }

  @Patch(':id')
  async update(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateWorkspaceDto,
  ) {
    return this.workspacesService.update(id, user.sub, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.workspacesService.remove(id, user.sub);
  }

  @Get(':idOrSlug/rooms')
  async getWorkspaceRooms(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.workspacesService.getWorkspaceRooms(idOrSlug, user.sub);
  }

  @Post(':idOrSlug/rooms')
  async createWorkspaceRoom(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWorkspaceRoomDto,
  ) {
    return this.workspacesService.createWorkspaceRoom(
      idOrSlug,
      user.sub,
      dto,
    );
  }

  @Get(':idOrSlug/invite')
  async getInvite(
    @Param('idOrSlug') idOrSlug: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.workspacesService.getInvite(idOrSlug, user.sub);
  }
}
