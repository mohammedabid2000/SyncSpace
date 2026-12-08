import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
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

  /** Admins see full profiles; everyone else gets them without email. */
  @Get()
  async findAll(@CurrentUser() user: AuthenticatedUser) {
    return isAdmin(user)
      ? this.usersService.findAllUsers()
      : this.usersService.findAllPublicUsers();
  }

  /** Your own profile and admins include email; other profiles do not. */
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
    return this.usersService.updateUser(id, updateUserDto);
  }

  @Delete(':id')
  async removeOne(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    assertSelfOrAdmin(user, id);
    return this.usersService.removeUserById(id);
  }
}
