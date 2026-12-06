import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateUserDto } from './dto/create_user.dto.js';
import { UpdateUserDto } from './dto/update_user.dto.js';

/**
 * Fields any signed-in user may see about another user. Email is left out on
 * purpose: only the user themself and admins get it (see UsersController).
 */
export const PUBLIC_USER_SELECT = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
  createdAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async createUser(data: CreateUserDto) {
    return this.prisma.user.create({
      data: {
        ...(data.id ? { id: data.id } : {}),
        username: data.username,
        email: data.email,
        displayName: data.displayName,
        avatar: data.avatar,
      },
    });
  }

  async upsertUser(data: {
    id: string;
    username: string;
    email: string;
    displayName?: string;
    avatar?: string;
  }) {
    return this.prisma.user.upsert({
      where: { id: data.id },
      update: {
        username: data.username,
        email: data.email,
        ...(data.displayName !== undefined ? { displayName: data.displayName } : {}),
        ...(data.avatar !== undefined ? { avatar: data.avatar } : {}),
      },
      create: {
        id: data.id,
        username: data.username,
        email: data.email,
        displayName: data.displayName,
        avatar: data.avatar,
      },
    });
  }

  async findAllUsers() {
    return this.prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Every user, without private fields such as email. */
  async findAllPublicUsers() {
    return this.prisma.user.findMany({
      select: PUBLIC_USER_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
    });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  /** One user, without private fields such as email. */
  async findPublicUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: PUBLIC_USER_SELECT,
    });
    if (!user) {
      throw new NotFoundException(`User with ID ${id} not found`);
    }
    return user;
  }

  async updateUser(id: string, data: UpdateUserDto) {
    await this.findUserById(id);
    return this.prisma.user.update({
      where: { id },
      data,
    });
  }

  async removeUserById(id: string) {
    await this.findUserById(id);
    return this.prisma.user.delete({
      where: { id },
    });
  }
}
