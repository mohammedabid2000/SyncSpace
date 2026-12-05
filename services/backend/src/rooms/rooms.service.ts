import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma, RoomRole } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { OrchestratorClient } from './orchestrator.client.js';

@Injectable()
export class RoomsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orchestratorClient: OrchestratorClient,
  ) {}

  /**
   * Creates or refreshes the caller's profile from their verified access
   * token, so the backend's users row carries the same username and email as
   * auth.users. Overwrites the generated placeholders older rows may still have.
   * displayName and avatar are left alone: the token does not carry them.
   */
  private async syncUserProfile(user: AuthenticatedUser) {
    try {
      await this.prisma.user.upsert({
        where: { id: user.sub },
        update: { username: user.username, email: user.email },
        create: { id: user.sub, username: user.username, email: user.email },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'Your username or email is already used by another SyncSpace profile',
        );
      }
      throw error;
    }
  }

  async create(user: AuthenticatedUser, data: CreateRoomDto) {
    await this.syncUserProfile(user);
    const userId = user.sub;
    const session = await this.orchestratorClient.createSession();
    try {
      return await this.prisma.room.create({
        data: {
          name: data.name,
          description: data.description,
          isPrivate: data.isPrivate ?? false,
          members: {
            create: {
              userId,
              role: RoomRole.OWNER,
            },
          },
          nekoSession: {
            create: {
              sessionId: session.id,
              httpPort: session.httpPort,
              udpPort: session.udpPort,
              ownerPassword: session.credentials.ownerPassword,
              viewerPassword: session.credentials.viewerPassword,
            },
          },
        },
        include: {
          members: {
            include: {
              user: {
                select: {
                  id: true,
                  username: true,
                  displayName: true,
                  avatar: true,
                },
              },
            },
          },
          _count: {
            select: {
              members: true,
              messages: true,
            },
          },
        },
      });
    } catch (error) {
      await this.orchestratorClient.deleteSession(session.id);
      throw error;
    }
  }

  async findAll(userId: string) {
    return this.prisma.room.findMany({
      where: {
        OR: [
          { isPrivate: false },
          { members: { some: { userId } } },
        ],
      },
      include: {
        members: {
          select: {
            userId: true,
            role: true,
          },
        },
        _count: {
          select: {
            members: true,
            messages: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const room = await this.prisma.room.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true,
                username: true,
                displayName: true,
                avatar: true,
              },
            },
          },
        },
        _count: {
          select: {
            members: true,
            messages: true,
          },
        },
      },
    });

    if (!room) {
      throw new NotFoundException(`Room with ID ${id} not found`);
    }

    return room;
  }

  async getNekoConnection(roomId: string, userId: string) {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { role: true },
    });
    if (!member) {
      throw new ForbiddenException('Join the room before connecting to Neko');
    }

    const session = await this.prisma.roomNekoSession.findUnique({
      where: { roomId },
      select: {
        sessionId: true,
        ownerPassword: true,
        viewerPassword: true,
      },
    });
    if (!session) {
      throw new NotFoundException('Neko session not found for this room');
    }

    const isOwner = member.role === RoomRole.OWNER;
    return {
      path: `/neko/${session.sessionId}/`,
      role: isOwner ? 'owner' : 'viewer',
      password: isOwner ? session.ownerPassword : session.viewerPassword,
    };
  }

  async update(id: string, data: UpdateRoomDto) {
    return this.prisma.room.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isPrivate !== undefined ? { isPrivate: data.isPrivate } : {}),
      },
    });
  }

  private async stopNekoForRoom(roomId: string): Promise<void> {
    const saved = await this.prisma.roomNekoSession.findUnique({
      where: { roomId },
      select: { sessionId: true },
    });
    if (saved) {
      await this.orchestratorClient.deleteSession(saved.sessionId);
    }
  }

  async remove(id: string) {
    await this.stopNekoForRoom(id);
    return this.prisma.room.delete({
      where: { id },
    });
  }

  async joinRoom(roomId: string, user: AuthenticatedUser) {
    await this.syncUserProfile(user);
    const userId = user.sub;

    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      include: {
        members: { where: { userId } },
      },
    });

    if (!room) {
      throw new NotFoundException(`Room with ID ${roomId} not found`);
    }

    if (room.members.length > 0) {
      throw new ConflictException('You are already a member of this room');
    }

    if (room.isPrivate) {
      throw new ForbiddenException('Cannot directly join a private room');
    }

    return this.prisma.roomMember.create({
      data: {
        roomId,
        userId,
        role: RoomRole.MEMBER,
      },
      include: {
        user: {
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

  async leaveRoom(roomId: string, userId: string) {
    const membership = await this.prisma.roomMember.findUnique({
      where: {
        roomId_userId: {
          roomId,
          userId,
        },
      },
    });

    if (!membership) {
      throw new NotFoundException('You are not a member of this room');
    }

    if (membership.role === RoomRole.OWNER) {
      const memberCount = await this.prisma.roomMember.count({
        where: { roomId },
      });

      if (memberCount > 1) {
        throw new BadRequestException(
          'Room owner cannot leave without transferring ownership to another member',
        );
      }

      // If owner is the only member left, deleting the room
      await this.stopNekoForRoom(roomId);
      return this.prisma.room.delete({
        where: { id: roomId },
      });
    }

    return this.prisma.roomMember.delete({
      where: { id: membership.id },
    });
  }

  async updateMemberRole(
    roomId: string,
    targetUserId: string,
    newRole: RoomRole,
    requesterId: string,
  ) {
    const target = await this.prisma.roomMember.findUnique({
      where: {
        roomId_userId: {
          roomId,
          userId: targetUserId,
        },
      },
    });

    if (!target) {
      throw new NotFoundException('Target member not found in this room');
    }

    // Ownership transfer
    if (newRole === RoomRole.OWNER) {
      return this.prisma.$transaction(async (tx) => {
        // Demote previous owner to MODERATOR
        await tx.roomMember.update({
          where: {
            roomId_userId: {
              roomId,
              userId: requesterId,
            },
          },
          data: { role: RoomRole.MODERATOR },
        });

        // Promote target to OWNER
        return tx.roomMember.update({
          where: { id: target.id },
          data: { role: RoomRole.OWNER },
        });
      });
    }

    return this.prisma.roomMember.update({
      where: { id: target.id },
      data: { role: newRole },
    });
  }

  async kickMember(roomId: string, targetUserId: string, requesterId: string) {
    if (targetUserId === requesterId) {
      throw new BadRequestException('Cannot kick yourself; use leave room instead');
    }

    const target = await this.prisma.roomMember.findUnique({
      where: {
        roomId_userId: {
          roomId,
          userId: targetUserId,
        },
      },
    });

    if (!target) {
      throw new NotFoundException('Target user is not a member of this room');
    }

    if (target.role === RoomRole.OWNER) {
      throw new ForbiddenException('Cannot kick the room owner');
    }

    return this.prisma.roomMember.delete({
      where: { id: target.id },
    });
  }

  async getRoomMessages(roomId: string, limit = 50) {
    const messages = await this.prisma.message.findMany({
      where: { roomId },
      include: {
        sender: {
          select: {
            username: true,
            displayName: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    return messages.map((m) => ({
      id: m.id,
      author: m.sender.displayName || m.sender.username,
      text: m.content,
      sentAt: m.createdAt.getTime(),
      status: 'sent' as const,
    }));
  }
}

