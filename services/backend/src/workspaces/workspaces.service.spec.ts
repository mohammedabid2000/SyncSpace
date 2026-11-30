import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkspacesService } from './workspaces.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { RoomRole } from '@prisma/client';

describe('WorkspacesService', () => {
  let service: WorkspacesService;
  let prisma: PrismaService;

  const mockPrisma = {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    workspace: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    room: {
      findMany: vi.fn(),
      create: vi.fn(),
    },
  };

  const userId = 'user-owner-1';

  beforeEach(() => {
    vi.clearAllMocks();
    prisma = mockPrisma as unknown as PrismaService;
    service = new WorkspacesService(prisma);
  });

  describe('create', () => {
    it('creates a workspace with a custom slug', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: userId });
      mockPrisma.workspace.findUnique.mockResolvedValue(null);
      mockPrisma.workspace.create.mockResolvedValue({
        id: 'ws-1',
        name: 'My Workspace',
        slug: 'my-workspace',
        ownerId: userId,
      });

      const result = await service.create(userId, {
        name: 'My Workspace',
        slug: 'my-workspace',
      });

      expect(mockPrisma.workspace.create).toHaveBeenCalledWith({
        data: {
          name: 'My Workspace',
          slug: 'my-workspace',
          description: undefined,
          ownerId: userId,
        },
        include: expect.any(Object),
      });
      expect(result.id).toBe('ws-1');
    });

    it('throws ConflictException when custom slug is already taken', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: userId });
      mockPrisma.workspace.findUnique.mockResolvedValue({ id: 'existing-ws' });

      await expect(
        service.create(userId, { name: 'Duplicate', slug: 'duplicate' }),
      ).rejects.toThrow(ConflictException);
    });

    it('auto-generates a slug when omitted', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: userId });
      mockPrisma.workspace.findUnique.mockResolvedValue(null);
      mockPrisma.workspace.create.mockImplementation(({ data }) =>
        Promise.resolve({ id: 'ws-auto', ...data }),
      );

      const result = await service.create(userId, { name: 'Cool Team' });

      expect(result.slug).toMatch(/^cool-team-[a-z0-9]+$/);
    });
  });

  describe('findAll', () => {
    it('queries workspaces owned or joined by the user', async () => {
      mockPrisma.workspace.findMany.mockResolvedValue([
        { id: 'ws-1', name: 'Work' },
      ]);

      const result = await service.findAll(userId);

      expect(mockPrisma.workspace.findMany).toHaveBeenCalledWith({
        where: {
          OR: [
            { ownerId: userId },
            { rooms: { some: { members: { some: { userId } } } } },
          ],
        },
        include: expect.any(Object),
        orderBy: { createdAt: 'desc' },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('findOne', () => {
    it('finds workspace by slug', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue({
        id: 'ws-1',
        slug: 'cool-team',
      });

      const result = await service.findOne('cool-team', userId);
      expect(result.id).toBe('ws-1');
    });

    it('throws NotFoundException when workspace is not found', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue(null);

      await expect(service.findOne('non-existent', userId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('allows owner to update workspace', async () => {
      mockPrisma.workspace.findUnique.mockResolvedValue({
        id: 'ws-1',
        ownerId: userId,
        slug: 'original-slug',
      });
      mockPrisma.workspace.update.mockResolvedValue({
        id: 'ws-1',
        name: 'Updated Name',
        slug: 'original-slug',
      });

      const result = await service.update('ws-1', userId, {
        name: 'Updated Name',
      });

      expect(result.name).toBe('Updated Name');
    });

    it('throws ForbiddenException when non-owner attempts update', async () => {
      mockPrisma.workspace.findUnique.mockResolvedValue({
        id: 'ws-1',
        ownerId: 'different-owner',
      });

      await expect(
        service.update('ws-1', userId, { name: 'Hacked' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('remove', () => {
    it('allows owner to delete workspace', async () => {
      mockPrisma.workspace.findUnique.mockResolvedValue({
        id: 'ws-1',
        ownerId: userId,
      });
      mockPrisma.workspace.delete.mockResolvedValue({ id: 'ws-1' });

      await service.remove('ws-1', userId);

      expect(mockPrisma.workspace.delete).toHaveBeenCalledWith({
        where: { id: 'ws-1' },
      });
    });

    it('throws ForbiddenException when non-owner attempts delete', async () => {
      mockPrisma.workspace.findUnique.mockResolvedValue({
        id: 'ws-1',
        ownerId: 'different-owner',
      });

      await expect(service.remove('ws-1', userId)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('getWorkspaceRooms', () => {
    it('returns all rooms if caller is workspace owner', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue({
        id: 'ws-1',
        ownerId: userId,
      });
      mockPrisma.room.findMany.mockResolvedValue([
        { id: 'r1', name: 'General', isPrivate: false },
        { id: 'r2', name: 'Secret', isPrivate: true },
      ]);

      const rooms = await service.getWorkspaceRooms('ws-1', userId);

      expect(mockPrisma.room.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workspaceId: 'ws-1' },
        }),
      );
      expect(rooms).toHaveLength(2);
    });

    it('filters private rooms if caller is not workspace owner', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue({
        id: 'ws-1',
        ownerId: 'other-user',
      });
      mockPrisma.room.findMany.mockResolvedValue([
        { id: 'r1', name: 'General', isPrivate: false },
      ]);

      const rooms = await service.getWorkspaceRooms('ws-1', userId);

      expect(mockPrisma.room.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            workspaceId: 'ws-1',
            OR: [
              { isPrivate: false },
              { members: { some: { userId } } },
            ],
          },
        }),
      );
      expect(rooms).toHaveLength(1);
    });
  });

  describe('createWorkspaceRoom', () => {
    it('creates a room tied to the workspace with caller as owner', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue({
        id: 'ws-1',
        ownerId: userId,
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: userId });
      mockPrisma.room.create.mockResolvedValue({
        id: 'r-new',
        name: 'New Room',
        workspaceId: 'ws-1',
      });

      const room = await service.createWorkspaceRoom('ws-1', userId, {
        name: 'New Room',
      });

      expect(mockPrisma.room.create).toHaveBeenCalledWith({
        data: {
          name: 'New Room',
          description: undefined,
          isPrivate: false,
          workspaceId: 'ws-1',
          members: {
            create: {
              userId,
              role: RoomRole.OWNER,
            },
          },
        },
        include: expect.any(Object),
      });
      expect(room.id).toBe('r-new');
    });
  });

  describe('getInvite', () => {
    it('generates an invite link with the slug', async () => {
      mockPrisma.workspace.findFirst.mockResolvedValue({
        id: 'ws-1',
        name: 'My Team',
        slug: 'my-team',
      });

      const invite = await service.getInvite('my-team', userId);

      expect(invite).toEqual({
        workspaceId: 'ws-1',
        workspaceName: 'My Team',
        slug: 'my-team',
        inviteUrl: '/w/my-team',
      });
    });
  });
});
