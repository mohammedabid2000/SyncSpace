import { describe, beforeEach, it, expect, vi } from 'vitest';
import { FriendsService } from './friends.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PresenceService } from '../realtime/presence.service.js';
import { FriendshipStatus } from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('FriendsService', () => {
  let service: FriendsService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
    friendship: {
      findFirst: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      delete: ReturnType<typeof vi.fn>;
    };
  };
  let presence: {
    isUserIdOnline: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
      },
      friendship: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
    };

    presence = {
      isUserIdOnline: vi.fn().mockImplementation((id: string) => id === 'u2'),
    };

    service = new FriendsService(
      prisma as unknown as PrismaService,
      presence as unknown as PresenceService,
    );
  });

  describe('sendRequest', () => {
    it('throws BadRequestException if sending request to self', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u1', username: 'alice' });
      await expect(
        service.sendRequest('u1', { targetUserId: 'u1' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException if user not found', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(
        service.sendRequest('u1', { targetUsername: 'unknown' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException if already friends', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u2', username: 'bob' });
      prisma.friendship.findFirst.mockResolvedValue({ status: FriendshipStatus.ACCEPTED });

      await expect(
        service.sendRequest('u1', { targetUserId: 'u2' }),
      ).rejects.toThrow(ConflictException);
    });

    it('creates pending request if valid', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u2', username: 'bob' });
      prisma.friendship.findFirst.mockResolvedValue(null);
      prisma.friendship.create.mockResolvedValue({
        id: 'f1',
        requesterId: 'u1',
        addresseeId: 'u2',
        status: FriendshipStatus.PENDING,
      });

      const res = await service.sendRequest('u1', { targetUserId: 'u2' });
      expect(res.id).toBe('f1');
      expect(prisma.friendship.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            requesterId: 'u1',
            addresseeId: 'u2',
            status: FriendshipStatus.PENDING,
          },
        }),
      );
    });
  });

  describe('getFriends', () => {
    it('returns accepted friends with online status', async () => {
      prisma.friendship.findMany.mockResolvedValue([
        {
          id: 'f1',
          requesterId: 'u1',
          addresseeId: 'u2',
          requester: { id: 'u1', username: 'alice', displayName: 'Alice' },
          addressee: { id: 'u2', username: 'bob', displayName: 'Bob' },
          updatedAt: new Date(),
        },
      ]);

      const res = await service.getFriends('u1');
      expect(res).toHaveLength(1);
      expect(res[0].user.username).toBe('bob');
      expect(res[0].online).toBe(true);
    });

    it('marks a friend offline when only someone with the same name is online', async () => {
      presence.isUserIdOnline.mockReturnValue(false);
      prisma.friendship.findMany.mockResolvedValue([
        {
          id: 'f1',
          requesterId: 'u1',
          addresseeId: 'u2',
          requester: { id: 'u1', username: 'alice', displayName: 'Alice' },
          addressee: { id: 'u2', username: 'bob', displayName: 'Bob' },
          updatedAt: new Date(),
        },
      ]);

      const res = await service.getFriends('u1');
      expect(res[0].online).toBe(false);
    });

    it('marks a friend online who has the app open outside any room', async () => {
      presence.isUserIdOnline.mockImplementation((id: string) => id === 'u2');
      prisma.friendship.findMany.mockResolvedValue([
        {
          id: 'f1',
          requesterId: 'u1',
          addresseeId: 'u2',
          requester: { id: 'u1', username: 'alice', displayName: 'Alice' },
          addressee: { id: 'u2', username: 'bob', displayName: 'Bob' },
          updatedAt: new Date(),
        },
      ]);

      const res = await service.getFriends('u1');
      expect(res[0].online).toBe(true);
    });
  });

  describe('acceptRequest', () => {
    it('throws ForbiddenException if requester tries to self-accept', async () => {
      prisma.friendship.findUnique.mockResolvedValue({
        id: 'f1',
        requesterId: 'u1',
        addresseeId: 'u2',
        status: FriendshipStatus.PENDING,
      });

      await expect(service.acceptRequest('f1', 'u1')).rejects.toThrow(ForbiddenException);
    });

    it('updates status to ACCEPTED if recipient accepts', async () => {
      prisma.friendship.findUnique.mockResolvedValue({
        id: 'f1',
        requesterId: 'u1',
        addresseeId: 'u2',
        status: FriendshipStatus.PENDING,
      });
      prisma.friendship.update.mockResolvedValue({
        id: 'f1',
        status: FriendshipStatus.ACCEPTED,
      });

      const res = await service.acceptRequest('f1', 'u2');
      expect(res.status).toBe(FriendshipStatus.ACCEPTED);
    });
  });

  describe('removeFriendship', () => {
    it('allows either party to remove relationship', async () => {
      prisma.friendship.findUnique.mockResolvedValue({
        id: 'f1',
        requesterId: 'u1',
        addresseeId: 'u2',
      });
      prisma.friendship.delete.mockResolvedValue({ id: 'f1' });

      await service.removeFriendship('f1', 'u1');
      expect(prisma.friendship.delete).toHaveBeenCalledWith({ where: { id: 'f1' } });
    });
  });
});
