import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { FriendshipStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { DirectMessagesGateway } from '../direct-messages/direct-messages.gateway.js';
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
export class UsersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly profiles?: UserProfileSyncService,
    @Optional() private readonly presence?: PresenceService,
    @Optional() private readonly dmGateway?: DirectMessagesGateway,
  ) {}

  onModuleInit(): void {
    this.profiles?.onProfileChanged(({ userId, oldUsername, newUsername }) => {
      void this.notifyProfileUpdated(userId, oldUsername, newUsername);
    });
  }

  async createUser(data: CreateUserDto) {
    return this.prisma.user.create({
      data: {
        ...(data.id ? { id: data.id } : {}),
        username: data.username,
        email: data.email,
        displayName: data.displayName ?? data.username,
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
    const existing = await this.findUserById(id);
    const updateData: UpdateUserDto = {
      ...data,
      ...(data.username !== undefined ? { displayName: data.username } : {}),
    };

    let updated: Awaited<ReturnType<typeof this.prisma.user.update>>;
    try {
      updated = await this.prisma.user.update({
        where: { id },
        data: updateData,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Username or email already exists');
      }
      throw error;
    }

    this.profiles?.invalidate(id);

    if (
      updated.username !== existing.username ||
      updated.displayName !== existing.displayName ||
      updated.avatar !== existing.avatar
    ) {
      await this.notifyProfileUpdated(
        id,
        existing.username,
        updated.username,
        updated.avatar,
      );
    }

    return updated;
  }

  async notifyProfileUpdated(
    userId: string,
    oldUsername: string,
    newUsername: string,
    avatar?: string | null,
  ): Promise<void> {
    let resolvedAvatar = avatar;
    if (resolvedAvatar === undefined) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { avatar: true },
      });
      resolvedAvatar = user?.avatar ?? null;
    }

    this.dmGateway?.notify(userId, {
      kind: 'profile-updated',
      username: newUsername,
      avatar: resolvedAvatar ?? null,
    });

    this.presence?.updateParticipantProfile(
      userId,
      newUsername,
      resolvedAvatar,
    );

    if (oldUsername !== newUsername && this.dmGateway) {
      const friendships = await this.prisma.friendship.findMany({
        where: {
          status: FriendshipStatus.ACCEPTED,
          OR: [{ requesterId: userId }, { addresseeId: userId }],
        },
        select: { requesterId: true, addresseeId: true },
      });
      for (const friendship of friendships) {
        const friendId =
          friendship.requesterId === userId
            ? friendship.addresseeId
            : friendship.requesterId;
        this.dmGateway.notify(friendId, {
          kind: 'friend-updated',
          userId,
          oldUsername,
          username: newUsername,
          avatar: resolvedAvatar ?? null,
        });
      }
    }
  }

  async removeUserById(id: string) {
    await this.findUserById(id);
    return this.prisma.user.delete({
      where: { id },
    });
  }
}
