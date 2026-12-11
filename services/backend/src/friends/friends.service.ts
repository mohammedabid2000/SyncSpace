import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { FriendshipStatus, User } from '@prisma/client';
import { SendFriendRequestDto } from './dto/send-friend-request.dto.js';

@Injectable()
export class FriendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly presence: PresenceService,
  ) {}

  async sendRequest(requesterId: string, dto: SendFriendRequestDto) {
    if (!dto.targetUserId && !dto.targetUsername) {
      throw new BadRequestException('Either targetUserId or targetUsername must be provided');
    }

    let targetUser: User | null = null;
    if (dto.targetUserId) {
      targetUser = await this.prisma.user.findUnique({
        where: { id: dto.targetUserId },
      });
    } else if (dto.targetUsername) {
      targetUser = await this.prisma.user.findUnique({
        where: { username: dto.targetUsername },
      });
    }

    if (!targetUser) {
      throw new NotFoundException('Target user not found');
    }

    if (targetUser.id === requesterId) {
      throw new BadRequestException('You cannot send a friend request to yourself');
    }

    const existing = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId, addresseeId: targetUser.id },
          { requesterId: targetUser.id, addresseeId: requesterId },
        ],
      },
    });

    if (existing) {
      if (existing.status === FriendshipStatus.ACCEPTED) {
        throw new ConflictException('You are already friends with this user');
      }
      if (existing.status === FriendshipStatus.PENDING) {
        throw new ConflictException(
          'A friend request is already pending between you and this user',
        );
      }
      if (existing.status === FriendshipStatus.BLOCKED) {
        throw new ForbiddenException('Cannot send friend request to this user');
      }
    }

    return this.prisma.friendship.create({
      data: {
        requesterId,
        addresseeId: targetUser.id,
        status: FriendshipStatus.PENDING,
      },
      include: {
        addressee: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
    });
  }

  async getFriends(userId: string) {
    const friendships = await this.prisma.friendship.findMany({
      where: {
        status: FriendshipStatus.ACCEPTED,
        OR: [{ requesterId: userId }, { addresseeId: userId }],
      },
      include: {
        requester: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        addressee: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const onlineUsernames = this.presence.getOnlineUsernames();

    return friendships.map((f) => {
      const friend = f.requesterId === userId ? f.addressee : f.requester;
      const isOnline =
        this.presence.isUserIdOnline(friend.id) ||
        onlineUsernames.has(friend.username.toLowerCase()) ||
        (friend.displayName
          ? onlineUsernames.has(friend.displayName.toLowerCase())
          : false);

      return {
        friendshipId: f.id,
        user: friend,
        online: isOnline,
        since: f.updatedAt,
      };
    });
  }

  async getRequests(userId: string) {
    const [incoming, outgoing] = await Promise.all([
      this.prisma.friendship.findMany({
        where: { addresseeId: userId, status: FriendshipStatus.PENDING },
        include: {
          requester: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.friendship.findMany({
        where: { requesterId: userId, status: FriendshipStatus.PENDING },
        include: {
          addressee: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      incoming: incoming.map((f) => ({
        id: f.id,
        user: f.requester,
        createdAt: f.createdAt,
      })),
      outgoing: outgoing.map((f) => ({
        id: f.id,
        user: f.addressee,
        createdAt: f.createdAt,
      })),
    };
  }

  async acceptRequest(friendshipId: string, userId: string) {
    const friendship = await this.prisma.friendship.findUnique({
      where: { id: friendshipId },
    });

    if (!friendship) {
      throw new NotFoundException('Friend request not found');
    }

    if (friendship.addresseeId !== userId) {
      throw new ForbiddenException('Only the recipient can accept a friend request');
    }

    if (friendship.status === FriendshipStatus.ACCEPTED) {
      return friendship;
    }

    return this.prisma.friendship.update({
      where: { id: friendshipId },
      data: { status: FriendshipStatus.ACCEPTED },
    });
  }

  async removeFriendship(friendshipId: string, userId: string) {
    const friendship = await this.prisma.friendship.findUnique({
      where: { id: friendshipId },
    });

    if (!friendship) {
      throw new NotFoundException('Friendship record not found');
    }

    if (friendship.requesterId !== userId && friendship.addresseeId !== userId) {
      throw new ForbiddenException('You are not a part of this friendship');
    }

    return this.prisma.friendship.delete({
      where: { id: friendshipId },
    });
  }

  async blockUser(friendshipId: string, userId: string) {
    const friendship = await this.prisma.friendship.findUnique({
      where: { id: friendshipId },
    });

    if (!friendship) {
      throw new NotFoundException('Friendship record not found');
    }

    if (friendship.requesterId !== userId && friendship.addresseeId !== userId) {
      throw new ForbiddenException('You cannot block this user through this relationship');
    }

    return this.prisma.friendship.update({
      where: { id: friendshipId },
      data: { status: FriendshipStatus.BLOCKED },
    });
  }

  async searchUsers(query: string, currentUserId: string) {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }

    return this.prisma.user.findMany({
      where: {
        id: { not: currentUserId },
        OR: [
          { username: { contains: trimmed, mode: 'insensitive' } },
          { displayName: { contains: trimmed, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
      },
      take: 20,
    });
  }
}
