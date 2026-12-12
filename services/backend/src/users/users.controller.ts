import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseFilePipeBuilder,
  ParseUUIDPipe,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UsersService } from './users.service.js';
import { CreateUserDto } from './dto/create_user.dto.js';
import { UpdateUserDto } from './dto/update_user.dto.js';
import { AuthGuard } from '../common/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

function isAdmin(user: AuthenticatedUser): boolean {
  return user.globalRole === 'ADMIN';
}

function assertAdmin(user: AuthenticatedUser): void {
  if (!isAdmin(user)) {
    throw new ForbiddenException('Admin role required');
  }
}

function assertSelfOrAdmin(user: AuthenticatedUser, targetId: string): void {
  if (user.sub !== targetId && !isAdmin(user)) {
    throw new ForbiddenException('You can only modify your own account');
  }
}

@Controller('users')
@UseGuards(AuthGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  async create(@CurrentUser() user: AuthenticatedUser, @Body() createUserDto: CreateUserDto) {
    assertAdmin(user);
    return this.usersService.createUser(createUserDto);
  }

  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    return isAdmin(user)
      ? this.usersService.findAllUsers()
      : this.usersService.findAllPublicUsers();
  }

  @Get(':id')
  async findOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return user.sub === id || isAdmin(user)
      ? this.usersService.findUserById(id)
      : this.usersService.findPublicUserById(id);
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() updateUserDto: UpdateUserDto,
  ) {
    assertSelfOrAdmin(user, id);
    if (!isAdmin(user) && (updateUserDto.username !== undefined || updateUserDto.email !== undefined)) {
      throw new ForbiddenException('Only an admin can change a username or email');
    }
    return this.usersService.updateUser(id, updateUserDto);
  }

  @Patch(':id/avatar')
  @UseInterceptors(FileInterceptor('avatar', { limits: { files: 1, fields: 1, fileSize: 256 * 1024 } }))
  async uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body('displayName') displayName: unknown,
    @UploadedFile(new ParseFilePipeBuilder().addFileTypeValidator({ fileType: 'image/jpeg' }).build())
    file: { buffer: Buffer },
  ) {
    assertSelfOrAdmin(user, id);
    if (typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 100) {
      throw new BadRequestException('Enter a display name of up to 100 characters.');
    }
    return this.usersService.updateUser(id, {
      displayName: displayName.trim(),
      avatar: `data:image/jpeg;base64,${file.buffer.toString('base64')}`,
    });
  }

  @Delete(':id')
  async removeOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    assertAdmin(user);
    return this.usersService.removeUserById(id);
  }
}
