import { Test, TestingModule } from '@nestjs/testing';
import { RoomsService } from './rooms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RoomRole } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { vi, describe, beforeEach, it, expect } from 'vitest';
import { PresenceService } from '../realtime/presence.service.js';
import { OrchestratorClient } from './orchestrator.client.js';

function caller(sub: string): AuthenticatedUser {
  return { sub, username: `real_${sub}`, email: `${sub}@mail.test`, globalRole: 'USER' };
}

describe('RoomsService', () => {
  let service: RoomsService;
  const presence = { viewers: vi.fn(), broadcast: vi.fn() };
  let fakeOrchestrator: {
    createSession: ReturnType<typeof vi.fn>;
    deleteSession: ReturnType<typeof vi.fn>;
  };
  let prisma: {
    room: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
    };
    roomInvitation: { deleteMany: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };
    friendship: { findFirst: ReturnType<typeof vi.fn> };
    roomNekoSession: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
    roomMember: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
    };
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    message: {
      findMany: ReturnType<typeof vi.fn>;
    };
    $queryRaw: ReturnType<typeof vi.fn>;
    $transaction: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    presence.viewers.mockReset();
    presence.broadcast.mockClear();
    prisma = {
      room: {
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      roomInvitation: { deleteMany: vi.fn(), upsert: vi.fn() },
      friendship: { findFirst: vi.fn() },
      roomNekoSession: {
        create: vi.fn(),
        findUnique: vi.fn(),
      },
      roomMember: {
        create: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
        upsert: vi.fn().mockResolvedValue({}),
      },
      message: {
        findMany: vi.fn(),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'room-1' }]),
      $transaction: vi.fn(async (cb) => {
        if (typeof cb === 'function') {
          return cb(prisma);
        }
        return Promise.all(cb);
      }),
    };
    fakeOrchestrator = {
      createSession: vi.fn().mockResolvedValue({
        id: 7,
        httpPort: 8180,
        udpPort: 55000,
        credentials: {
          ownerPassword: 'owner-test',
          viewerPassword: 'viewer-test',
        },
      }),
      deleteSession: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RoomsService,
        { provide: PresenceService, useValue: presence },
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: OrchestratorClient,
          useValue: fakeOrchestrator,
        },
      ],
    }).compile();

    service = module.get<RoomsService>(RoomsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    it('should create room and assign OWNER role to creator', async () => {
      const userId = 'user-123';
      const dto = { name: 'Gaming Room', description: 'Fun room', isPrivate: false };
      prisma.room.create.mockResolvedValue({
        id: 'room-1',
        name: dto.name,
        isPrivate: false,
        members: [{ userId, role: RoomRole.OWNER }],
      });

      const result = await service.create(caller(userId), dto);
      expect(prisma.room.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: dto.name,
            members: {
              create: {
                userId,
                role: RoomRole.OWNER,
              },
            },

          }),
        }),
      );
      expect(result.id).toBe('room-1');
      expect(fakeOrchestrator.createSession).not.toHaveBeenCalled();
    });

    it('leaves profile syncing to the auth layer', async () => {
      prisma.room.create.mockResolvedValue({ id: 'room-1' });

      await service.create(caller('user-123'), { name: 'Room' });

      expect(prisma.user.upsert).not.toHaveBeenCalled();
    });
  });

  describe('startBrowser', () => {
    it('starts Neko on the host’s request and announces the stream', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.OWNER });
      prisma.roomNekoSession.findUnique.mockResolvedValue(null);

      await service.startBrowser('room-1', 'owner');

      expect(fakeOrchestrator.createSession).toHaveBeenCalledTimes(1);
      expect(prisma.roomNekoSession.create).toHaveBeenCalledWith({
        data: { roomId: 'room-1', sessionId: 7, httpPort: 8180, udpPort: 55000, ownerPassword: 'owner-test', viewerPassword: 'viewer-test' },
      });
      expect(presence.broadcast).toHaveBeenCalledWith('room-1', { kind: 'browser', started: true });
    });

    it('reuses an existing session', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.OWNER });
      prisma.roomNekoSession.findUnique.mockResolvedValue({ roomId: 'room-1' });
      await service.startBrowser('room-1', 'owner');
      expect(fakeOrchestrator.createSession).not.toHaveBeenCalled();
    });

    it('keeps viewers from starting a session', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.MEMBER });
      await expect(service.startBrowser('room-1', 'viewer')).rejects.toThrow(ForbiddenException);
      expect(fakeOrchestrator.createSession).not.toHaveBeenCalled();
    });

    it('stops the new container if saving the session fails', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.OWNER });
      prisma.roomNekoSession.findUnique.mockResolvedValue(null);
      const failure = new Error('save failed');
      prisma.roomNekoSession.create.mockRejectedValue(failure);
      await expect(service.startBrowser('room-1', 'owner')).rejects.toBe(failure);
      expect(fakeOrchestrator.deleteSession).toHaveBeenCalledWith(7);
    });
  });

  describe('getNekoConnection', () => {
    const session = {
      sessionId: 7,
      ownerPassword: 'owner-secret',
      viewerPassword: 'viewer-secret',
    };

    it('returns only owner access to the room owner', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.OWNER, user: { username: 'owner' } });
      prisma.roomNekoSession.findUnique.mockResolvedValue(session);

      await expect(service.getNekoConnection('room-1', 'owner-1')).resolves.toEqual({
        path: '/neko/7/',
        role: 'owner',
        password: 'owner-secret',
      });
      expect(prisma.roomMember.findUnique).toHaveBeenCalledWith({
        where: { roomId_userId: { roomId: 'room-1', userId: 'owner-1' } },
        select: { role: true, user: { select: { username: true } } },
      });
    });

    it('returns only viewer access to a room member', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.MEMBER });
      prisma.roomNekoSession.findUnique.mockResolvedValue(session);

      await expect(service.getNekoConnection('room-1', 'viewer-1')).resolves.toEqual({
        path: '/neko/7/',
        role: 'viewer',
        password: 'viewer-secret',
      });
    });

    it('answers "starting" while the browser does not respond yet', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.MEMBER, user: { username: 'viewer' } });
      prisma.roomNekoSession.findUnique.mockResolvedValue(session);
      const neko = { login: vi.fn().mockRejectedValue(new ServiceUnavailableException('still starting')) };
      Object.assign(service, { neko });

      await expect(service.getNekoConnection('room-1', 'viewer-1')).resolves.toEqual({ status: 'starting' });
    });

    it('signs in to Neko with the username so cursors show it instead of the id', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.MEMBER, user: { username: 'lina' } });
      prisma.roomNekoSession.findUnique.mockResolvedValue(session);
      const neko = { login: vi.fn().mockResolvedValue('tok') };
      Object.assign(service, { neko });

      await expect(service.getNekoConnection('room-1', 'viewer-1')).resolves.toMatchObject({ token: 'tok' });
      expect(neko.login).toHaveBeenCalledWith(7, 'lina', 'viewer-secret');
    });

    it('rejects a non-member before reading session credentials', async () => {
      prisma.roomMember.findUnique.mockResolvedValue(null);

      await expect(service.getNekoConnection('room-1', 'outsider-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.roomNekoSession.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('stops the Neko session before deleting its room', async () => {
      prisma.roomNekoSession.findUnique.mockResolvedValue({ sessionId: 7 });
      prisma.room.delete.mockResolvedValue({ id: 'room-1' });

      await service.remove('room-1');

      expect(prisma.roomNekoSession.findUnique).toHaveBeenCalledWith({
        where: { roomId: 'room-1' },
        select: { sessionId: true },
      });
      expect(fakeOrchestrator.deleteSession).toHaveBeenCalledWith(7);
      expect(prisma.room.delete).toHaveBeenCalledWith({ where: { id: 'room-1' } });
      expect(fakeOrchestrator.deleteSession.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.room.delete.mock.invocationCallOrder[0],
      );
    });

    it('keeps the room when stopping Neko fails', async () => {
      prisma.roomNekoSession.findUnique.mockResolvedValue({ sessionId: 7 });
      fakeOrchestrator.deleteSession.mockRejectedValue(new Error('stop failed'));

      await expect(service.remove('room-1')).rejects.toThrow('stop failed');
      expect(prisma.room.delete).not.toHaveBeenCalled();
    });
  });

  describe('removeOwnerlessRooms', () => {
    it('deletes every room with no OWNER, stops Neko, and broadcasts room-closed', async () => {
      prisma.room.findMany.mockResolvedValue([{ id: 'room-1' }, { id: 'room-2' }]);
      prisma.roomNekoSession.findUnique
        .mockResolvedValueOnce({ sessionId: 7 })
        .mockResolvedValueOnce(null);
      prisma.room.delete
        .mockResolvedValueOnce({ id: 'room-1' })
        .mockResolvedValueOnce({ id: 'room-2' });

      await service.removeOwnerlessRooms();

      expect(prisma.room.findMany).toHaveBeenCalledWith({
        where: { members: { none: { role: RoomRole.OWNER } } },
        select: { id: true },
      });
      expect(fakeOrchestrator.deleteSession).toHaveBeenCalledWith(7);
      expect(prisma.room.delete).toHaveBeenCalledWith({ where: { id: 'room-1' } });
      expect(prisma.room.delete).toHaveBeenCalledWith({ where: { id: 'room-2' } });
      expect(presence.broadcast).toHaveBeenCalledWith('room-1', { kind: 'room-closed' });
      expect(presence.broadcast).toHaveBeenCalledWith('room-2', { kind: 'room-closed' });
    });

    it('keeps cleaning remaining rooms when one is already gone or fails to stop', async () => {
      prisma.room.findMany.mockResolvedValue([
        { id: 'room-gone' },
        { id: 'room-broken' },
        { id: 'room-ok' },
      ]);
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'room-broken' }])
        .mockResolvedValueOnce([{ id: 'room-ok' }]);
      prisma.roomNekoSession.findUnique
        .mockResolvedValueOnce({ sessionId: 9 })
        .mockResolvedValueOnce(null);
      fakeOrchestrator.deleteSession.mockRejectedValueOnce(new Error('orchestrator down'));
      prisma.room.delete.mockResolvedValueOnce({ id: 'room-ok' });

      await expect(service.removeOwnerlessRooms()).resolves.toBeUndefined();

      expect(prisma.room.delete).toHaveBeenCalledTimes(1);
      expect(prisma.room.delete).toHaveBeenCalledWith({ where: { id: 'room-ok' } });
      expect(presence.broadcast).toHaveBeenCalledWith('room-ok', { kind: 'room-closed' });
    });
  });

  describe('findOne', () => {
    it('should throw NotFoundException if room does not exist', async () => {
      prisma.room.findUnique.mockResolvedValue(null);
      await expect(service.findOne('invalid-id')).rejects.toThrow(NotFoundException);
    });

    it('should return room if found', async () => {
      const room = { id: 'room-1', name: 'Room 1' };
      prisma.room.findUnique.mockResolvedValue(room);
      const res = await service.findOne('room-1');
      expect(res).toEqual({ ...room, browserStarted: false });
    });
  });

  describe('joinRoom', () => {
    it('should reject joining private room without invite', async () => {
      prisma.room.findUnique.mockResolvedValue({
        id: 'room-priv',
        isPrivate: true,
        members: [],
      });

      await expect(service.joinRoom('room-priv', caller('user-1'))).rejects.toThrow(ForbiddenException);
    });

    it('should reject if already a member', async () => {
      prisma.room.findUnique.mockResolvedValue({
        id: 'room-pub',
        isPrivate: false,
        members: [{ userId: 'user-1', role: RoomRole.MEMBER }],
      });

      await expect(service.joinRoom('room-pub', caller('user-1'))).rejects.toThrow(ConflictException);
    });

    it('rejects a new member when the host fills the only slot', async () => {
      prisma.room.findUnique.mockResolvedValue({
        id: 'room-full',
        isPrivate: false,
        members: [],
        maxMembers: 1,
        _count: { members: 1 },
      });

      await expect(service.joinRoom('room-full', caller('viewer')))
        .rejects.toThrow('This room has reached its member limit.');
      expect(prisma.roomMember.create).not.toHaveBeenCalled();
    });

    it('should successfully join a public room', async () => {
      prisma.room.findUnique.mockResolvedValue({
        id: 'room-pub',
        isPrivate: false,
        members: [],
      });
      prisma.roomMember.create.mockResolvedValue({
        id: 'mem-1',
        roomId: 'room-pub',
        userId: 'user-2',
        role: RoomRole.MEMBER,
      });

      const res = await service.joinRoom('room-pub', caller('user-2'));
      expect(res.role).toBe(RoomRole.MEMBER);
      expect(prisma.user.upsert).not.toHaveBeenCalled();
    });
  });

  describe('inviteFriend', () => {
    it('lets public-room members invite accepted friends', async () => {
      prisma.roomMember.findUnique
        .mockResolvedValueOnce({ role: RoomRole.MEMBER, room: { isPrivate: false } })
        .mockResolvedValueOnce(null);
      prisma.friendship.findFirst.mockResolvedValue({ id: 'friendship' });

      await service.inviteFriend('room-1', 'member', 'friend');

      expect(prisma.roomInvitation.upsert).toHaveBeenCalledWith({
        where: { roomId_recipientId: { roomId: 'room-1', recipientId: 'friend' } },
        create: { roomId: 'room-1', senderId: 'member', recipientId: 'friend' },
        update: { roomId: 'room-1' },
      });
    });

    it('rejects private-room invitations from a member who is not the host', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.MEMBER, room: { isPrivate: true } });
      await expect(service.inviteFriend('room-1', 'member', 'friend')).rejects.toThrow(ForbiddenException);
      expect(prisma.roomInvitation.upsert).not.toHaveBeenCalled();
    });
  });

  describe('leaveRoom', () => {
    it('transfers ownership to the selected online member without stopping Neko', async () => {
      prisma.roomMember.findUnique
        .mockResolvedValueOnce({ id: 'mem-owner', role: RoomRole.OWNER })
        .mockResolvedValueOnce({ id: 'mem-successor', role: RoomRole.MEMBER });
      presence.viewers.mockResolvedValue([{ userId: 'successor-id', name: 'Viewer' }]);
      prisma.roomMember.delete.mockResolvedValue({ id: 'mem-owner' });

      await service.leaveRoom('room-1', 'owner-id', 'successor-id');

      expect(prisma.roomMember.update).toHaveBeenCalledWith({
        where: { id: 'mem-successor' }, data: { role: RoomRole.OWNER },
      });
      expect(prisma.roomMember.delete).toHaveBeenCalledWith({ where: { id: 'mem-owner' } });
      expect(presence.broadcast).toHaveBeenCalledWith('room-1', { kind: 'host-changed', userId: 'successor-id' });
      expect(fakeOrchestrator.deleteSession).not.toHaveBeenCalled();
    });

    it('requires owners to select a successor or explicitly close', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ id: 'mem-owner', role: RoomRole.OWNER });
      await expect(service.leaveRoom('room-1', 'owner-id')).rejects.toThrow(BadRequestException);
      expect(prisma.roomMember.delete).not.toHaveBeenCalled();
    });

    it('keeps the owner in the room if the selected member disconnects', async () => {
      prisma.roomMember.findUnique
        .mockResolvedValueOnce({ id: 'mem-owner', role: RoomRole.OWNER })
        .mockResolvedValueOnce({ id: 'mem-successor', role: RoomRole.MEMBER });
      presence.viewers.mockResolvedValue([]);
      await expect(service.leaveRoom('room-1', 'owner-id', 'successor-id')).rejects.toThrow(ConflictException);
      expect(prisma.roomMember.update).not.toHaveBeenCalled();
      expect(prisma.roomMember.delete).not.toHaveBeenCalled();
    });
  });

  describe('kickMember', () => {
    it('should prevent kicking the owner', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-owner',
        roomId: 'room-1',
        userId: 'owner-id',
        role: RoomRole.OWNER,
      });

      await expect(service.kickMember('room-1', 'owner-id', 'mod-id')).rejects.toThrow(ForbiddenException);
    });

    it('should remove member if not owner', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-target',
        roomId: 'room-1',
        userId: 'target-id',
        role: RoomRole.MEMBER,
      });
      prisma.roomMember.delete.mockResolvedValue({ id: 'mem-target' });

      await service.kickMember('room-1', 'target-id', 'mod-id');
      expect(prisma.roomMember.delete).toHaveBeenCalledWith({ where: { id: 'mem-target' } });
    });

    it('prevents a moderator from kicking another moderator', async () => {
      prisma.roomMember.findUnique
        .mockResolvedValueOnce({
          id: 'mem-target-mod',
          roomId: 'room-1',
          userId: 'mod-2',
          role: RoomRole.MODERATOR,
        })
        .mockResolvedValueOnce({ role: RoomRole.MODERATOR });

      await expect(service.kickMember('room-1', 'mod-2', 'mod-1')).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.roomMember.delete).not.toHaveBeenCalled();
    });

    it('lets the owner kick a moderator', async () => {
      prisma.roomMember.findUnique
        .mockResolvedValueOnce({
          id: 'mem-target-mod',
          roomId: 'room-1',
          userId: 'mod-1',
          role: RoomRole.MODERATOR,
        })
        .mockResolvedValueOnce({ role: RoomRole.OWNER });
      prisma.roomMember.delete.mockResolvedValue({ id: 'mem-target-mod' });

      await service.kickMember('room-1', 'mod-1', 'owner-id');
      expect(prisma.roomMember.delete).toHaveBeenCalledWith({ where: { id: 'mem-target-mod' } });
    });
  });

  describe('getRoomMessages', () => {
    it('returns formatted messages for room', async () => {
      const now = new Date();
      prisma.message.findMany.mockResolvedValue([
        {
          id: 'msg-1',
          senderId: 'user-alice',
          content: 'Hello world',
          createdAt: now,
          sender: { username: 'alice', displayName: 'Alice' },
        },
      ]);

      const res = await service.getRoomMessages('room-1');
      expect(res).toEqual([
        {
          id: 'msg-1',
          authorId: 'user-alice',
          author: 'Alice',
          text: 'Hello world',
          sentAt: now.getTime(),
          status: 'sent',
        },
      ]);
      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { roomId: 'room-1' } }),
      );
    });

    it('fetches the 50 newest messages and returns them oldest first', async () => {
      prisma.message.findMany.mockResolvedValue([
        { id: 'm3', content: 'third', createdAt: new Date(3000), sender: { username: 'a', displayName: null } },
        { id: 'm2', content: 'second', createdAt: new Date(2000), sender: { username: 'a', displayName: null } },
        { id: 'm1', content: 'first', createdAt: new Date(1000), sender: { username: 'a', displayName: null } },
      ]);

      const res = await service.getRoomMessages('room-1');

      expect(prisma.message.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { createdAt: 'desc' }, take: 50 }),
      );
      expect(res.map((m) => m.id)).toEqual(['m1', 'm2', 'm3']);
    });
  });

  describe('kickMember with the virtual browser', () => {
    const member = {
      id: 'mem-target',
      roomId: 'room-1',
      userId: 'target-id',
      role: RoomRole.MEMBER,
      user: { username: 'target' },
    };

    it('still removes the member when the browser cannot be reached', async () => {
      const neko = {
        disconnect: vi.fn().mockRejectedValue(new ServiceUnavailableException('starting')),
      };
      const withNeko = new RoomsService(
        prisma as never,
        fakeOrchestrator as never,
        presence as never,
        neko as never,
      );
      prisma.roomMember.findUnique.mockResolvedValue(member);
      prisma.roomMember.delete.mockResolvedValue({ id: 'mem-target' });
      prisma.roomNekoSession.findUnique.mockResolvedValue({ sessionId: 7 });

      await expect(withNeko.kickMember('room-1', 'target-id', 'owner-id')).resolves.toEqual({ id: 'mem-target' });

      expect(prisma.roomMember.delete).toHaveBeenCalledWith({ where: { id: 'mem-target' } });
      expect(presence.broadcast).toHaveBeenCalledWith('room-1', { kind: 'member-kicked', userId: 'target-id' });
      expect(neko.disconnect).toHaveBeenCalledWith(7, 'target');
    });

    it('removes the member before revoking the browser session', async () => {
      const order: string[] = [];
      const neko = { disconnect: vi.fn(async () => { order.push('neko'); }) };
      const withNeko = new RoomsService(
        prisma as never,
        fakeOrchestrator as never,
        presence as never,
        neko as never,
      );
      prisma.roomMember.findUnique.mockResolvedValue(member);
      prisma.roomMember.delete.mockImplementation(async () => { order.push('delete'); return { id: 'mem-target' }; });
      prisma.roomNekoSession.findUnique.mockResolvedValue({ sessionId: 7 });

      await withNeko.kickMember('room-1', 'target-id', 'owner-id');

      expect(order).toEqual(['delete', 'neko']);
    });
  });

  describe('updateMemberRole for the owner', () => {
    it('refuses to demote the owner without a transfer', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-owner',
        roomId: 'room-1',
        userId: 'owner-id',
        role: RoomRole.OWNER,
      });

      await expect(
        service.updateMemberRole('room-1', 'owner-id', RoomRole.MODERATOR, 'owner-id'),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.roomMember.update).not.toHaveBeenCalled();
    });

    it('still changes the role of other members', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-2',
        roomId: 'room-1',
        userId: 'member-id',
        role: RoomRole.MEMBER,
      });
      prisma.roomMember.update.mockResolvedValue({ id: 'mem-2', role: RoomRole.MODERATOR });

      await service.updateMemberRole('room-1', 'member-id', RoomRole.MODERATOR, 'owner-id');

      expect(prisma.roomMember.update).toHaveBeenCalledWith({
        where: { id: 'mem-2' },
        data: { role: RoomRole.MODERATOR },
      });
    });
  });
});
