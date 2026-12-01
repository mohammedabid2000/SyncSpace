import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UsersService } from './users.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotFoundException } from '@nestjs/common';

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
      deleteMany: vi.fn(),
      delete: vi.fn(),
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

    it('throws NotFoundException when updating non-existent user', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);

      await expect(
        service.updateUser('non-existent-id', { displayName: 'Ghost' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('removeAllUsers', () => {
    it('deletes all users', async () => {
      mockPrisma.user.deleteMany.mockResolvedValue({ count: 5 });

      const result = await service.removeAllUsers();
      expect(mockPrisma.user.deleteMany).toHaveBeenCalledWith({});
      expect(result).toEqual({ count: 5 });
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
