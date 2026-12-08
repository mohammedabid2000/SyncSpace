import { describe, beforeEach, it, expect, vi } from 'vitest';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { FriendshipStatus } from '@prisma/client';
import { DirectMessagesService } from './direct-messages.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DirectMessagesGateway } from './direct-messages.gateway.js';

const alice = { id: 'u1', username: 'alice', displayName: null, avatar: null };
const bob = { id: 'u2', username: 'bob', displayName: 'Bob', avatar: null };

function message(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'm1',
    senderId: 'u1',
    recipientId: 'u2',
    content: 'hi',
    createdAt: new Date('2026-12-08T10:00:00Z'),
    readAt: null,
    ...overrides,
  };
}

describe('DirectMessagesService', () => {
  let service: DirectMessagesService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
    friendship: { findFirst: ReturnType<typeof vi.fn> };
    directMessage: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
    };
    $queryRaw: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    prisma = {
      user: { findUnique: vi.fn(), findMany: vi.fn() },
      friendship: { findFirst: vi.fn() },
      directMessage: {
        create: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
        groupBy: vi.fn(),
      },
      $queryRaw: vi.fn(),
    };
    service = new DirectMessagesService(prisma as unknown as PrismaService);
  });

  describe('send', () => {
    it('rejects blank content', async () => {
      await expect(service.send('u1', 'bob', '   ')).rejects.toThrow(BadRequestException);
      expect(prisma.directMessage.create).not.toHaveBeenCalled();
    });

    it('rejects an unknown recipient', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.send('u1', 'ghost', 'hi')).rejects.toThrow(NotFoundException);
    });

    it('rejects messaging yourself', async () => {
      prisma.user.findUnique.mockResolvedValue(alice);
      await expect(service.send('u1', 'alice', 'hi')).rejects.toThrow(BadRequestException);
    });

    it.each([null, { status: FriendshipStatus.PENDING }, { status: FriendshipStatus.BLOCKED }])(
      'rejects non-friends (%o)',
      async (friendship) => {
        prisma.user.findUnique.mockResolvedValue(bob);
        prisma.friendship.findFirst.mockResolvedValue(friendship);
        await expect(service.send('u1', 'bob', 'hi')).rejects.toThrow(ForbiddenException);
        expect(prisma.directMessage.create).not.toHaveBeenCalled();
      },
    );

    it('stores trimmed content for friends and returns the message view', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      prisma.friendship.findFirst.mockResolvedValue({ status: FriendshipStatus.ACCEPTED });
      prisma.directMessage.create.mockResolvedValue(message({ content: 'hello' }));

      const result = await service.send('u1', 'bob', '  hello  ');

      expect(prisma.directMessage.create).toHaveBeenCalledWith({
        data: { senderId: 'u1', recipientId: 'u2', content: 'hello' },
      });
      expect(result).toEqual({
        id: 'm1',
        senderId: 'u1',
        recipientId: 'u2',
        text: 'hello',
        sentAt: new Date('2026-12-08T10:00:00Z').getTime(),
        readAt: null,
        mine: true,
      });
    });
  });

  describe('read', () => {
    it('rejects an unknown user', async () => {
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.read('u1', 'ghost')).rejects.toThrow(NotFoundException);
    });

    it('returns messages oldest first and marks incoming unread messages as read', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      prisma.directMessage.findMany.mockResolvedValue([
        message({ id: 'm2', senderId: 'u2', recipientId: 'u1', content: 'yo', createdAt: new Date('2026-12-08T10:01:00Z') }),
        message({ id: 'm1' }),
      ]);

      const result = await service.read('u1', 'bob');

      expect(result.hasMore).toBe(false);
      expect(result.user).toEqual(bob);
      expect(result.messages.map((m) => m.id)).toEqual(['m1', 'm2']);
      expect(result.messages[0]).toMatchObject({ mine: true, readAt: null });
      expect(result.messages[1]).toMatchObject({ mine: false, text: 'yo' });
      expect(result.messages[1].readAt).toEqual(expect.any(Number));
      expect(prisma.directMessage.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['m2'] }, readAt: null },
        data: { readAt: expect.any(Date) },
      });
    });

    it('does not touch read state when nothing is unread', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      prisma.directMessage.findMany.mockResolvedValue([message()]);
      await service.read('u1', 'bob');
      expect(prisma.directMessage.updateMany).not.toHaveBeenCalled();
    });

    it('reports hasMore and trims to the page size', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      prisma.directMessage.findMany.mockResolvedValue([
        message({ id: 'm3' }),
        message({ id: 'm2' }),
        message({ id: 'm1' }),
      ]);

      const result = await service.read('u1', 'bob', { limit: 2 });

      expect(prisma.directMessage.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3 }));
      expect(result.hasMore).toBe(true);
      expect(result.messages.map((m) => m.id)).toEqual(['m2', 'm3']);
    });

    it('rejects a `before` cursor outside the conversation', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      prisma.directMessage.findFirst.mockResolvedValue(null);
      await expect(
        service.read('u1', 'bob', { before: '00000000-0000-0000-0000-000000000000' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('pages back from a `before` cursor', async () => {
      prisma.user.findUnique.mockResolvedValue(bob);
      const anchor = message({ id: 'm5' });
      prisma.directMessage.findFirst.mockResolvedValue(anchor);
      prisma.directMessage.findMany.mockResolvedValue([]);

      await service.read('u1', 'bob', { before: 'm5' });

      const where = prisma.directMessage.findMany.mock.calls[0][0].where;
      expect(where.AND[1]).toEqual({
        OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: 'm5' } },
        ],
      });
    });
  });

  describe('conversations', () => {
    it('returns an empty list when the user has no messages', async () => {
      prisma.$queryRaw.mockResolvedValue([]);
      await expect(service.conversations('u1')).resolves.toEqual([]);
      expect(prisma.user.findMany).not.toHaveBeenCalled();
    });

    it('returns one entry per partner, newest first, with unread counts', async () => {
      const carol = { id: 'u3', username: 'carol', displayName: null, avatar: null };
      prisma.$queryRaw.mockResolvedValue([
        message({ id: 'm1', senderId: 'u1', recipientId: 'u2', createdAt: new Date('2026-12-08T09:00:00Z') }),
        message({ id: 'm9', senderId: 'u3', recipientId: 'u1', createdAt: new Date('2026-12-08T11:00:00Z') }),
      ]);
      prisma.user.findMany.mockResolvedValue([bob, carol]);
      prisma.directMessage.groupBy.mockResolvedValue([{ senderId: 'u3', _count: { _all: 2 } }]);

      const result = await service.conversations('u1');

      expect(result.map((c) => [c.user.username, c.unread, c.lastMessage.id])).toEqual([
        ['carol', 2, 'm9'],
        ['bob', 0, 'm1'],
      ]);
      expect(result[0].lastMessage.mine).toBe(false);
      expect(result[1].lastMessage.mine).toBe(true);
    });
  });

  describe('push events', () => {
    let notify: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      notify = vi.fn();
      service = new DirectMessagesService(
        prisma as unknown as PrismaService,
        { notify } as unknown as DirectMessagesGateway,
      );
      prisma.user.findUnique.mockImplementation(async ({ where }: { where: { id?: string; username?: string } }) =>
        [alice, bob].find((u) => u.id === where.id || u.username === where.username) ?? null,
      );
    });

    it('pushes a sent message to the recipient and to the sender\'s other tabs', async () => {
      prisma.friendship.findFirst.mockResolvedValue({ status: FriendshipStatus.ACCEPTED });
      prisma.directMessage.create.mockResolvedValue(message());

      await service.send('u1', 'bob', 'hi');

      expect(notify).toHaveBeenCalledWith('u2', {
        kind: 'dm',
        with: alice,
        message: expect.objectContaining({ id: 'm1', mine: false }),
      });
      expect(notify).toHaveBeenCalledWith('u1', {
        kind: 'dm',
        with: bob,
        message: expect.objectContaining({ id: 'm1', mine: true }),
      });
    });

    it('does not push anything when sending is refused', async () => {
      prisma.friendship.findFirst.mockResolvedValue(null);
      await expect(service.send('u1', 'bob', 'hi')).rejects.toThrow(ForbiddenException);
      expect(notify).not.toHaveBeenCalled();
    });

    it('pushes a read receipt to the sender and to the reader\'s other tabs', async () => {
      prisma.directMessage.findMany.mockResolvedValue([
        message({ id: 'm2', senderId: 'u2', recipientId: 'u1' }),
      ]);

      await service.read('u1', 'bob');

      expect(notify).toHaveBeenCalledWith('u2', {
        kind: 'dm-read', with: 'alice', ids: ['m2'], readAt: expect.any(Number), byMe: false,
      });
      expect(notify).toHaveBeenCalledWith('u1', {
        kind: 'dm-read', with: 'bob', ids: ['m2'], readAt: expect.any(Number), byMe: true,
      });
    });

    it('sends no receipt when nothing was unread', async () => {
      prisma.directMessage.findMany.mockResolvedValue([message()]);
      await service.read('u1', 'bob');
      expect(notify).not.toHaveBeenCalled();
    });
  });
});
