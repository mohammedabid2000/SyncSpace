import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FriendshipStatus, Prisma, RoomRole } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { CreateRoomDto } from './dto/create-room.dto.js';
import { UpdateRoomDto } from './dto/update-room.dto.js';
import { PresenceService } from '../realtime/presence.service.js';
import { NekoControlClient } from './neko-control.client.js';
import { OrchestratorClient } from './orchestrator.client.js';

@Injectable()
export class RoomsService implements OnModuleInit {
  private readonly logger = new Logger(RoomsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orchestratorClient: OrchestratorClient,
    @Optional() private readonly presence?: PresenceService,
    @Optional() private readonly neko?: NekoControlClient,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.removeOwnerlessRooms();
    } catch (error) {
      this.logger.warn(`Could not clean up ownerless rooms on startup: ${String(error)}`);
    }
  }

  async create(user: AuthenticatedUser, data: CreateRoomDto) {
    const userId = user.sub;
    return this.prisma.room.create({
      data: {
        name: data.name,
        description: data.description,
        isPrivate: data.isPrivate ?? false,
        members: { create: { userId, role: RoomRole.OWNER } },
      },
      include: {
        members: {
          include: { user: { select: { id: true, username: true, displayName: true, avatar: true } } },
        },
        _count: { select: { members: true, messages: true } },
      },
    });
  }

  async startBrowser(roomId: string, userId: string): Promise<void> {
    let allocatedId: number | undefined;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} FOR UPDATE`;
        const owner = await tx.roomMember.findUnique({
          where: { roomId_userId: { roomId, userId } },
          select: { role: true },
        });
        if (owner?.role !== RoomRole.OWNER) {
          throw new ForbiddenException('Only the host can start the browser.');
        }
        const existing = await tx.roomNekoSession.findUnique({ where: { roomId }, select: { roomId: true } });
        if (existing) return;

        const session = await this.orchestratorClient.createSession();
        allocatedId = session.id;
        await tx.roomNekoSession.create({
          data: {
            roomId,
            sessionId: session.id,
            httpPort: session.httpPort,
            udpPort: session.udpPort,
            ownerPassword: session.credentials.ownerPassword,
            viewerPassword: session.credentials.viewerPassword,
          },
        });
      }, { timeout: 60_000 });
    } catch (error) {
      if (allocatedId !== undefined) await this.orchestratorClient.deleteSession(allocatedId);
      throw error;
    }
    this.presence?.broadcast(roomId, { kind: 'browser', started: true });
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

  async adminOverview() {
    const rooms = await this.prisma.room.findMany({
      select: { id: true, name: true, isPrivate: true },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rooms.map(async (room) => ({
      ...room,
      onlineCount: (await this.presence?.viewers(room.id))?.length ?? 0,
    })));
  }

  async findOne(id: string) {
    const room = await this.prisma.room.findUnique({
      where: { id },
      include: {
        nekoSession: { select: { roomId: true } },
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

    const { nekoSession, ...details } = room;
    return { ...details, browserStarted: Boolean(nekoSession) };
  }

  async getNekoConnection(roomId: string, userId: string) {
    const member = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId } },
      select: { role: true, user: { select: { username: true } } },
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
    const password = isOwner ? session.ownerPassword : session.viewerPassword;
    let token: string | null | undefined;
    try {
      token = await this.neko?.login(session.sessionId, member.user.username, password);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) return { status: 'starting' as const };
      throw error;
    }
    return {
      path: `/neko/${session.sessionId}/`,
      role: isOwner ? 'owner' : 'viewer',
      ...(token ? { token } : { password }),
    };
  }

  async giveBrowserControl(roomId: string, ownerId: string, targetId: string, onlyIfVacant: boolean) {
    const [owner, target, session] = await Promise.all([
      this.prisma.roomMember.findUnique({ where: { roomId_userId: { roomId, userId: ownerId } } }),
      this.prisma.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId: targetId } },
        include: { user: { select: { username: true } } },
      }),
      this.prisma.roomNekoSession.findUnique({ where: { roomId }, select: { sessionId: true } }),
    ]);
    if (owner?.role !== RoomRole.OWNER) throw new ForbiddenException('Only the host can assign browser control.');
    if (!target || !session || !this.neko) throw new NotFoundException('Room member or browser session not found.');
    if (await this.neko.give(session.sessionId, target.user.username, onlyIfVacant)) {
      this.presence?.broadcast(roomId, { kind: 'browser-controller', userId: targetId });
    }
  }

  async update(id: string, data: UpdateRoomDto) {
    return this.prisma.room.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isPrivate !== undefined ? { isPrivate: data.isPrivate } : {}),
        ...(data.maxMembers !== undefined ? { maxMembers: data.maxMembers } : {}),
      },
    });
  }

  async remove(id: string) {
    const room = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM rooms WHERE id = ${id} FOR UPDATE`;
      if (locked.length === 0) throw new NotFoundException(`Room with ID ${id} not found`);
      const saved = await tx.roomNekoSession.findUnique({
        where: { roomId: id },
        select: { sessionId: true },
      });
      if (saved) await this.orchestratorClient.deleteSession(saved.sessionId);
      return tx.room.delete({ where: { id } });
    }, { timeout: 60_000 });
    this.presence?.broadcast(id, { kind: 'room-closed' });
    return room;
  }

  async removeOwnerlessRooms(): Promise<void> {
    const rooms = await this.prisma.room.findMany({
      where: { members: { none: { role: RoomRole.OWNER } } },
      select: { id: true },
    });
    for (const { id } of rooms) {
      try {
        await this.remove(id);
      } catch (error) {
        if (error instanceof NotFoundException) continue;
        this.logger.warn(`Could not delete ownerless room ${id}: ${String(error)}`);
      }
    }
  }

  async inviteFriend(roomId: string, senderId: string, recipientId: string) {
    const sender = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: senderId } },
      select: { role: true, room: { select: { isPrivate: true } } },
    });
    if (!sender || (sender.room.isPrivate && sender.role !== RoomRole.OWNER)) {
      throw new ForbiddenException('You cannot send invitations for this room.');
    }

    const friendship = await this.prisma.friendship.findFirst({
      where: {
        status: FriendshipStatus.ACCEPTED,
        OR: [
          { requesterId: senderId, addresseeId: recipientId },
          { requesterId: recipientId, addresseeId: senderId },
        ],
      },
      select: { id: true },
    });
    if (!friendship) throw new ForbiddenException('You can only invite friends.');

    const recipient = await this.prisma.roomMember.findUnique({
      where: { roomId_userId: { roomId, userId: recipientId } },
    });
    if (recipient) throw new ConflictException('Your friend is already in this room.');

    await this.prisma.roomInvitation.upsert({
      where: { roomId_recipientId: { roomId, recipientId } },
      create: { roomId, recipientId, senderId },
      update: sender.room.isPrivate ? { senderId, seenAt: null } : { roomId },
    });
  }

  async hasUnreadInvitations(recipientId: string) {
    const invitation = await this.prisma.roomInvitation.findFirst({
      where: { recipientId, seenAt: null },
      select: { roomId: true },
    });
    return { unread: invitation !== null };
  }

  async readInvitations(recipientId: string) {
    const invitations = await this.prisma.roomInvitation.findMany({
      where: { recipientId },
      orderBy: { createdAt: 'desc' },
      select: {
        roomId: true,
        room: { select: { name: true, isPrivate: true } },
        sender: { select: { username: true, displayName: true } },
      },
    });
    if (invitations.length) {
      await this.prisma.roomInvitation.updateMany({
        where: { recipientId, seenAt: null, roomId: { in: invitations.map(({ roomId }) => roomId) } },
        data: { seenAt: new Date() },
      });
    }
    return invitations;
  }

  async joinRoom(roomId: string, user: AuthenticatedUser, fromInvitation = false) {
    const userId = user.sub;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const room = await tx.room.findUnique({
            where: { id: roomId },
            include: {
              members: { where: { userId } },
              _count: { select: { members: true } },
            },
          });

          if (!room) {
            throw new NotFoundException(`Room with ID ${roomId} not found`);
          }

          if (room.members.length > 0) {
            throw new ConflictException('You are already a member of this room');
          }

          if (fromInvitation) {
            const invitation = await tx.roomInvitation.findUnique({
              where: { roomId_recipientId: { roomId, recipientId: userId } },
            });
            if (!invitation) throw new NotFoundException('This room invitation is no longer available.');
            if (room.isPrivate) {
              const sender = await tx.roomMember.findUnique({
                where: { roomId_userId: { roomId, userId: invitation.senderId } },
                select: { role: true },
              });
              if (sender?.role !== RoomRole.OWNER) {
                throw new ForbiddenException('Ask the current host for a private room invitation.');
              }
            }
          } else if (room.isPrivate) {
            throw new ForbiddenException('Cannot directly join a private room');
          }

          if (room.maxMembers != null && room._count.members >= room.maxMembers) {
            throw new ForbiddenException("This room has reached its member limit.");
          }

          await tx.roomInvitation.deleteMany({ where: { roomId, recipientId: userId } });
          return tx.roomMember.create({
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
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
        if (error.code === 'P2002') {
          throw new ConflictException('You are already a member of this room');
        }
        if (error.code !== 'P2034') throw error;
      }
    }
    throw new ServiceUnavailableException('The room is busy. Try joining again.');
  }

  async viewers(roomId: string, ownerId: string) {
    const viewers = await this.presence?.viewers(roomId) ?? [];
    const members = await this.prisma.roomMember.findMany({
      where: { roomId, userId: { in: viewers.filter((viewer) => viewer.userId !== ownerId).map((viewer) => viewer.userId) } },
      select: { userId: true },
    });
    const memberIds = new Set(members.map((member) => member.userId));
    return viewers.filter((viewer) => memberIds.has(viewer.userId));
  }

  async leaveRoom(roomId: string, userId: string, successorUserId?: string) {
    const departed = await this.prisma.$transaction(async (tx) => {
      const membership = await tx.roomMember.findUnique({
        where: { roomId_userId: { roomId, userId } },
      });
      if (!membership) {
        throw new NotFoundException('You are not a member of this room');
      }

      if (membership.role === RoomRole.OWNER) {
        if (!successorUserId || successorUserId === userId) {
          throw new BadRequestException('Select a viewer to become host, or close the room.');
        }
        const online = await this.presence?.viewers(roomId) ?? [];
        const successor = await tx.roomMember.findUnique({
          where: { roomId_userId: { roomId, userId: successorUserId } },
        });
        if (!successor || !online.some((viewer) => viewer.userId === successorUserId)) {
          throw new ConflictException('That viewer is no longer available.');
        }

        await tx.roomMember.update({
          where: { id: successor.id },
          data: { role: RoomRole.OWNER },
        });
      }

      const removed = await tx.roomMember.delete({ where: { id: membership.id } });
      return { removed, transferred: membership.role === RoomRole.OWNER };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      .catch((error: unknown) => {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
          throw new ConflictException('Room membership changed. Try leaving again.');
        }
        throw error;
      });

    if (departed.transferred && successorUserId) {
      this.presence?.broadcast(roomId, { kind: 'host-changed', userId: successorUserId });
    }
    return departed.removed;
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

    if (target.role === RoomRole.OWNER && newRole !== RoomRole.OWNER) {
      throw new BadRequestException(
        'The room needs an owner: transfer ownership to another member first',
      );
    }

    if (newRole === RoomRole.OWNER) {
      return this.prisma.$transaction(async (tx) => {
        await tx.roomMember.update({
          where: {
            roomId_userId: {
              roomId,
              userId: requesterId,
            },
          },
          data: { role: RoomRole.MODERATOR },
        });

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
      include: { user: { select: { username: true } } },
    });

    if (!target) {
      throw new NotFoundException('Target user is not a member of this room');
    }

    if (target.role === RoomRole.OWNER) {
      throw new ForbiddenException('Cannot kick the room owner');
    }

    if (target.role === RoomRole.MODERATOR) {
      const requester = await this.prisma.roomMember.findUnique({
        where: {
          roomId_userId: {
            roomId,
            userId: requesterId,
          },
        },
        select: { role: true },
      });
      if (requester?.role === RoomRole.MODERATOR) {
        throw new ForbiddenException('Moderators cannot kick other moderators');
      }
    }

    // Remove the member first: a virtual browser that is still starting or
    // unreachable must not keep someone in the room. Their browser session is
    // revoked afterwards, as far as Neko can be reached.
    const removed = await this.prisma.roomMember.delete({ where: { id: target.id } });
    this.presence?.broadcast(roomId, { kind: 'member-kicked', userId: targetUserId });

    if (this.neko) {
      try {
        const session = await this.prisma.roomNekoSession.findUnique({ where: { roomId }, select: { sessionId: true } });
        if (session) await this.neko.disconnect(session.sessionId, target.user.username);
      } catch (error) {
        this.logger.warn(
          `Removed ${targetUserId} from room ${roomId}, but could not end their browser session: ${String(error)}`,
        );
      }
    }
    return removed;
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
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    return messages.reverse().map((m) => ({
      id: m.id,
      authorId: m.senderId,
      author: m.sender.displayName?.trim() || m.sender.username,
      text: m.content,
      sentAt: m.createdAt.getTime(),
      status: 'sent' as const,
    }));
  }
}

