import { describe, it, expect, beforeEach, vi } from 'vitest';
import { PUBLIC_USER_SELECT, UsersService } from './users.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import type { PresenceService } from '../realtime/presence.service.js';
import type { DirectMessagesGateway } from '../direct-messages/direct-messages.gateway.js';

describe('UsersService', () => {
  let service: UsersService;
  let prisma: PrismaService;

  const mockPrisma = {
    user: {
      create: vi.fn(),
      upsert: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    friendship: {
      findMany: vi.fn(),
    },
  };

  const sampleUser = {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'testuser',
    email: 'test@example.com',
    displayName: 'Test User',
    avatar: 'https://example.com/avatar.png',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    prisma = mockPrisma as unknown as PrismaService;
    service = new UsersService(prisma);
  });

  describe('createUser', () => {
    it('creates a user with valid data', async () => {
      mockPrisma.user.create.mockResolvedValue(sampleUser);

      const result = await service.createUser({
        username: 'testuser',
        email: 'test@example.com',
        displayName: 'Test User',
        avatar: 'https://example.com/avatar.png',
      });

      expect(mockPrisma.user.create).toHaveBeenCalledWith({
        data: {
          username: 'testuser',
          email: 'test@example.com',
          displayName: 'Test User',
          avatar: 'https://example.com/avatar.png',
        },
      });
      expect(result).toEqual(sampleUser);
    });

    it('creates a user with explicitly provided id', async () => {
      mockPrisma.user.create.mockResolvedValue(sampleUser);

      await service.createUser({
        id: sampleUser.id,
        username: 'testuser',
        email: 'test@example.com',
      });

      expect(mockPrisma.user.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ id: sampleUser.id }),
      });
    });
  });

  describe('upsertUser', () => {
    it('upserts a user record by id', async () => {
      mockPrisma.user.upsert.mockResolvedValue(sampleUser);

      const result = await service.upsertUser({
        id: sampleUser.id,
        username: 'testuser',
        email: 'test@example.com',
        displayName: 'Test User',
      });

      expect(mockPrisma.user.upsert).toHaveBeenCalledWith({
        where: { id: sampleUser.id },
        update: {
          username: 'testuser',
          email: 'test@example.com',
          displayName: 'Test User',
        },
        create: {
          id: sampleUser.id,
          username: 'testuser',
          email: 'test@example.com',
          displayName: 'Test User',
          avatar: undefined,
        },
      });
      expect(result).toEqual(sampleUser);
    });
  });

  describe('findAllUsers', () => {
    it('returns all users ordered by createdAt descending', async () => {
      mockPrisma.user.findMany.mockResolvedValue([sampleUser]);

      const result = await service.findAllUsers();

      expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toEqual([sampleUser]);
    });
  });

  describe('findAllPublicUsers', () => {
    it('selects only public fields (no email)', async () => {
      mockPrisma.user.findMany.mockResolvedValue([]);

      await service.findAllPublicUsers();

      const args = mockPrisma.user.findMany.mock.calls[0][0];
      expect(args.orderBy).toEqual({ createdAt: 'desc' });
      expect(args.select).toEqual(PUBLIC_USER_SELECT);
      expect(args.select).not.toHaveProperty('email');
    });
  });

  describe('findPublicUserById', () => {
    it('selects only public fields (no email)', async () => {
      const { email: _email, ...publicUser } = sampleUser;
      mockPrisma.user.findUnique.mockResolvedValue(publicUser);

      const result = await service.findPublicUserById(sampleUser.id);

      const args = mockPrisma.user.findUnique.mock.calls[0][0];
      expect(args.select).not.toHaveProperty('email');
      expect(result).toEqual(publicUser);
    });

    it('throws NotFoundException if user does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(service.findPublicUserById('missing')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findUserById', () => {
    it('returns user if found', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);

      const result = await service.findUserById(sampleUser.id);
      expect(result).toEqual(sampleUser);
    });

    it('throws NotFoundException if user does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(service.findUserById('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateUser', () => {
    it('updates user when exists', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);
      const updatedUser = { ...sampleUser, displayName: 'Updated' };
      mockPrisma.user.update.mockResolvedValue(updatedUser);

      const result = await service.updateUser(sampleUser.id, {
        displayName: 'Updated',
      });

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: sampleUser.id },
        data: { displayName: 'Updated' },
      });
      expect(result.displayName).toBe('Updated');
    });

    it('syncs displayName to username and notifies active sessions and friends on username change', async () => {
      const profiles = { invalidate: vi.fn(), onProfileChanged: vi.fn() };
      const presence = { updateParticipantProfile: vi.fn() };
      const dmGateway = { notify: vi.fn() };
      const wired = new UsersService(
        prisma,
        profiles as unknown as UserProfileSyncService,
        presence as unknown as PresenceService,
        dmGateway as unknown as DirectMessagesGateway,
      );

      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);
      const updatedUser = { ...sampleUser, username: 'newname', displayName: 'newname' };
      mockPrisma.user.update.mockResolvedValue(updatedUser);
      mockPrisma.friendship.findMany.mockResolvedValue([
        { requesterId: sampleUser.id, addresseeId: 'friend-1' },
      ]);

      const result = await wired.updateUser(sampleUser.id, { username: 'newname' });

      expect(mockPrisma.user.update).toHaveBeenCalledWith({
        where: { id: sampleUser.id },
        data: { username: 'newname', displayName: 'newname' },
      });
      expect(profiles.invalidate).toHaveBeenCalledWith(sampleUser.id);
      expect(dmGateway.notify).toHaveBeenCalledWith(sampleUser.id, {
        kind: 'profile-updated',
        username: 'newname',
        avatar: sampleUser.avatar,
      });
      expect(presence.updateParticipantProfile).toHaveBeenCalledWith(
        sampleUser.id,
        'newname',
        sampleUser.avatar,
      );
      expect(dmGateway.notify).toHaveBeenCalledWith('friend-1', {
        kind: 'friend-updated',
        userId: sampleUser.id,
        oldUsername: sampleUser.username,
        username: 'newname',
        avatar: sampleUser.avatar,
      });
      expect(result.displayName).toBe('newname');
    });

    it('throws ConflictException when updated username already exists', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);
      mockPrisma.user.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(
        service.updateUser(sampleUser.id, { username: 'taken' }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws NotFoundException when updating non-existent user', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.updateUser('non-existent-id', { displayName: 'Ghost' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('removeUserById', () => {
    it('removes user when exists', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(sampleUser);
      mockPrisma.user.delete.mockResolvedValue(sampleUser);

      const result = await service.removeUserById(sampleUser.id);
      expect(mockPrisma.user.delete).toHaveBeenCalledWith({
        where: { id: sampleUser.id },
      });
      expect(result).toEqual(sampleUser);
    });

    it('throws NotFoundException when deleting non-existent user', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(service.removeUserById('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
