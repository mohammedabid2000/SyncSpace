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
import { RoomsService } from '../rooms/rooms.service.js';
import { CreateUserDto } from './dto/create_user.dto.js';
import { UpdateUserDto } from './dto/update_user.dto.js';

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
    @Optional() private readonly rooms?: RoomsService,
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

    let updated: Awaited<ReturnType<typeof this.prisma.user.update>>;
    try {
      updated = await this.prisma.user.update({
        where: { id },
        data: {
          username: data.username,
          email: data.email,
          displayName: data.displayName,
          // An empty string removes the avatar.
          avatar: data.avatar === '' ? null : data.avatar,
        },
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
        updated.displayName,
      );
    }

    return updated;
  }

  async notifyProfileUpdated(
    userId: string,
    oldUsername: string,
    newUsername: string,
    avatar?: string | null,
    displayName?: string | null,
  ): Promise<void> {
    let resolvedAvatar = avatar;
    let resolvedDisplayName = displayName;
    if (resolvedAvatar === undefined || resolvedDisplayName === undefined) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { avatar: true, displayName: true },
      });
      if (resolvedAvatar === undefined) resolvedAvatar = user?.avatar ?? null;
      if (resolvedDisplayName === undefined) resolvedDisplayName = user?.displayName ?? null;
    }

    const shownName = resolvedDisplayName?.trim() || newUsername;

    this.dmGateway?.notify(userId, {
      kind: 'profile-updated',
      username: newUsername,
      displayName: resolvedDisplayName ?? null,
      avatar: resolvedAvatar ?? null,
    });

    this.presence?.updateParticipantProfile(
      userId,
      shownName,
      resolvedAvatar,
    );

    if (this.dmGateway) {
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
          displayName: resolvedDisplayName ?? null,
          avatar: resolvedAvatar ?? null,
        });
      }
    }
  }

  async removeUserById(id: string) {
    await this.findUserById(id);
    const [removed] = await this.prisma.$transaction([
      this.prisma.user.delete({ where: { id } }),
      this.prisma.deletedUser.upsert({ where: { id }, update: {}, create: { id } }),
    ]);
    this.profiles?.invalidate(id);
    this.presence?.disconnectUser(id);
    await this.rooms?.removeOwnerlessRooms();
    return removed;
  }
}
