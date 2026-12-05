import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { RoomRole } from '@prisma/client';
import { CreateWorkspaceDto } from './dto/create-workspace.dto.js';
import { UpdateWorkspaceDto } from './dto/update-workspace.dto.js';
import { CreateWorkspaceRoomDto } from './dto/create-workspace-room.dto.js';

@Injectable()
export class WorkspacesService {
  constructor(private readonly prisma: PrismaService) {}

  private async ensureUserExists(userId: string) {
    const existing = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!existing) {
      await this.prisma.user.create({
        data: {
          id: userId,
          username: `user_${userId.slice(0, 8)}`,
          email: `${userId}@syncspace.local`,
          displayName: 'SyncSpace User',
        },
      });
    }
  }

  private slugify(name: string): string {
    const base = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const suffix = Math.random().toString(36).slice(2, 6);
    return base ? `${base}-${suffix}` : `workspace-${suffix}`;
  }

  async create(userId: string, dto: CreateWorkspaceDto) {
    await this.ensureUserExists(userId);

    let slug = dto.slug;
    if (slug) {
      const existing = await this.prisma.workspace.findUnique({
        where: { slug },
      });
      if (existing) {
        throw new ConflictException(`Workspace with slug "${slug}" already exists`);
      }
    } else {
      slug = this.slugify(dto.name);
      while (await this.prisma.workspace.findUnique({ where: { slug } })) {
        slug = this.slugify(dto.name);
      }
    }

    return this.prisma.workspace.create({
      data: {
        name: dto.name,
        slug,
        description: dto.description,
        ownerId: userId,
      },
      include: {
        owner: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        _count: {
          select: { rooms: true },
        },
      },
    });
  }

  async findAll(userId: string) {
    return this.prisma.workspace.findMany({
      where: {
        OR: [
          { ownerId: userId },
          { rooms: { some: { members: { some: { userId } } } } },
        ],
      },
      include: {
        owner: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        _count: {
          select: { rooms: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(idOrSlug: string, _userId?: string) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        idOrSlug,
      );

    const workspace = await this.prisma.workspace.findFirst({
      where: isUuid
        ? { OR: [{ id: idOrSlug }, { slug: idOrSlug }] }
        : { slug: idOrSlug },
      include: {
        owner: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        _count: {
          select: { rooms: true },
        },
      },
    });

    if (!workspace) {
      throw new NotFoundException(`Workspace "${idOrSlug}" not found`);
    }

    return workspace;
  }

  async update(id: string, userId: string, dto: UpdateWorkspaceDto) {
    const workspace = await this.prisma.workspace.findUnique({ where: { id } });
    if (!workspace) {
      throw new NotFoundException(`Workspace with ID "${id}" not found`);
    }

    if (workspace.ownerId !== userId) {
      throw new ForbiddenException(
        'Only the workspace owner can update this workspace',
      );
    }

    if (dto.slug && dto.slug !== workspace.slug) {
      const existing = await this.prisma.workspace.findUnique({
        where: { slug: dto.slug },
      });
      if (existing) {
        throw new ConflictException(
          `Workspace with slug "${dto.slug}" already exists`,
        );
      }
    }

    return this.prisma.workspace.update({
      where: { id },
      data: {
        name: dto.name,
        slug: dto.slug,
        description: dto.description,
      },
      include: {
        owner: {
          select: {
            id: true,
            username: true,
            displayName: true,
            avatar: true,
          },
        },
        _count: {
          select: { rooms: true },
        },
      },
    });
  }

  async remove(id: string, userId: string) {
    const workspace = await this.prisma.workspace.findUnique({ where: { id } });
    if (!workspace) {
      throw new NotFoundException(`Workspace with ID "${id}" not found`);
    }

    if (workspace.ownerId !== userId) {
      throw new ForbiddenException(
        'Only the workspace owner can delete this workspace',
      );
    }

    return this.prisma.workspace.delete({ where: { id } });
  }

  async getWorkspaceRooms(idOrSlug: string, userId: string) {
    const workspace = await this.findOne(idOrSlug, userId);
    const isOwner = workspace.ownerId === userId;

    return this.prisma.room.findMany({
      where: {
        workspaceId: workspace.id,
        ...(isOwner
          ? {}
          : {
              OR: [
                { isPrivate: false },
                { members: { some: { userId } } },
              ],
            }),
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
          select: { members: true, messages: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createWorkspaceRoom(
    idOrSlug: string,
    userId: string,
    dto: CreateWorkspaceRoomDto,
  ) {
    const workspace = await this.findOne(idOrSlug, userId);
    await this.ensureUserExists(userId);

    return this.prisma.room.create({
      data: {
        name: dto.name,
        description: dto.description,
        isPrivate: dto.isPrivate ?? false,
        workspaceId: workspace.id,
        members: {
          create: {
            userId,
            role: RoomRole.OWNER,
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
          select: { members: true, messages: true },
        },
      },
    });
  }

  async getInvite(idOrSlug: string, userId: string) {
    const workspace = await this.findOne(idOrSlug, userId);
    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      slug: workspace.slug,
      inviteUrl: `/w/${workspace.slug}`,
    };
  }
}
