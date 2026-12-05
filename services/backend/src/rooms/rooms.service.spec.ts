import { Test, TestingModule } from '@nestjs/testing';
import { RoomsService } from './rooms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma, RoomRole } from '@prisma/client';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { vi, describe, beforeEach, it, expect } from 'vitest';
import { OrchestratorClient } from './orchestrator.client.js';


/** Caller as the auth service's verified token describes them. */
function caller(sub: string): AuthenticatedUser {
  return { sub, username: `real_${sub}`, email: `${sub}@mail.test`, globalRole: 'USER' };
}

describe('RoomsService', () => {
  let service: RoomsService;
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
    roomNekoSession: {
      findUnique: ReturnType<typeof vi.fn>;
    };
    roomMember: {
      create: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
    message: {
      findMany: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };


  beforeEach(async () => {
    prisma = {
      room: {
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
      roomNekoSession: {
        findUnique: vi.fn(),
      },
      roomMember: {
        create: vi.fn(),
        findUnique: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        count: vi.fn(),
      },
      user: {
        findUnique: vi.fn(),
        upsert: vi.fn().mockResolvedValue({}),
      },
      message: {
        findMany: vi.fn(),
      },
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
            nekoSession: {
              create: {
                sessionId: 7,
                httpPort: 8180,
                udpPort: 55000,
                ownerPassword: 'owner-test',
                viewerPassword: 'viewer-test',
              },
            },
          }),
        }),
      );
      expect(result.id).toBe('room-1');
    });

    it('stops the Neko session when saving the room fails', async () => {
      const userId = 'user-123';
      const databaseError = new Error('database unavailable');
      prisma.room.create.mockRejectedValue(databaseError);

      await expect(service.create(caller(userId), { name: 'Failed Room' })).rejects.toBe(databaseError);
      expect(fakeOrchestrator.deleteSession).toHaveBeenCalledWith(7);
    });

    it('syncs the profile from the token instead of generating a placeholder', async () => {
      const user: AuthenticatedUser = {
        sub: '3c3c6263-0000-4000-8000-000000000000',
        username: 'flex',
        email: 'flex@gmail.test',
        globalRole: 'USER',
      };
      prisma.room.create.mockResolvedValue({ id: 'room-1' });

      await service.create(user, { name: 'Room' });

      expect(prisma.user.upsert).toHaveBeenCalledWith({
        where: { id: user.sub },
        update: { username: 'flex', email: 'flex@gmail.test' },
        create: { id: user.sub, username: 'flex', email: 'flex@gmail.test' },
      });
      const written = JSON.stringify(prisma.user.upsert.mock.calls);
      expect(written).not.toContain('user_3c3c6263');
      expect(written).not.toContain('@syncspace.local');
    });

    it('reports a username/email clash with another profile as a conflict', async () => {
      prisma.user.upsert.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.create(caller('user-123'), { name: 'Room' })).rejects.toThrow(
        ConflictException,
      );
      expect(fakeOrchestrator.createSession).not.toHaveBeenCalled();
    });
  });

  describe('getNekoConnection', () => {
    const session = {
      sessionId: 7,
      ownerPassword: 'owner-secret',
      viewerPassword: 'viewer-secret',
    };

    it('returns only owner access to the room owner', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({ role: RoomRole.OWNER });
      prisma.roomNekoSession.findUnique.mockResolvedValue(session);

      await expect(service.getNekoConnection('room-1', 'owner-1')).resolves.toEqual({
        path: '/neko/7/',
        role: 'owner',
        password: 'owner-secret',
      });
      expect(prisma.roomMember.findUnique).toHaveBeenCalledWith({
        where: { roomId_userId: { roomId: 'room-1', userId: 'owner-1' } },
        select: { role: true },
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

  describe('findOne', () => {
    it('should throw NotFoundException if room does not exist', async () => {
      prisma.room.findUnique.mockResolvedValue(null);
      await expect(service.findOne('invalid-id')).rejects.toThrow(NotFoundException);
    });

    it('should return room if found', async () => {
      const room = { id: 'room-1', name: 'Room 1' };
      prisma.room.findUnique.mockResolvedValue(room);
      const res = await service.findOne('room-1');
      expect(res).toEqual(room);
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
      expect(prisma.user.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          update: { username: 'real_user-2', email: 'user-2@mail.test' },
        }),
      );
    });
  });

  describe('leaveRoom', () => {
    it('should prevent owner from leaving without transferring ownership if members exist', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-owner',
        roomId: 'room-1',
        userId: 'owner-id',
        role: RoomRole.OWNER,
      });
      prisma.roomMember.count.mockResolvedValue(3);

      await expect(service.leaveRoom('room-1', 'owner-id')).rejects.toThrow(BadRequestException);
    });

    it('should delete room if owner leaves and was the only member', async () => {
      prisma.roomMember.findUnique.mockResolvedValue({
        id: 'mem-owner',
        roomId: 'room-1',
        userId: 'owner-id',
        role: RoomRole.OWNER,
      });
      prisma.roomMember.count.mockResolvedValue(1);
      prisma.roomNekoSession.findUnique.mockResolvedValue({ sessionId: 7 });
      prisma.room.delete.mockResolvedValue({ id: 'room-1' });

      await service.leaveRoom('room-1', 'owner-id');
      expect(fakeOrchestrator.deleteSession).toHaveBeenCalledWith(7);
      expect(prisma.room.delete).toHaveBeenCalledWith({ where: { id: 'room-1' } });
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
  });

  describe('getRoomMessages', () => {
    it('returns formatted messages for room', async () => {
      const now = new Date();
      prisma.message.findMany.mockResolvedValue([
        {
          id: 'msg-1',
          content: 'Hello world',
          createdAt: now,
          sender: { username: 'alice', displayName: 'Alice' },
        },
      ]);

      const res = await service.getRoomMessages('room-1');
      expect(res).toEqual([
        {
          id: 'msg-1',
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
  });
});

