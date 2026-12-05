import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RoomRole } from '@prisma/client';
import { ROLES_KEY } from '../decorators/roles.decorator.js';

@Injectable()
export class RoomRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<RoomRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user?.sub) {
      throw new UnauthorizedException('Authentication required');
    }

    const roomId = request.params.id || request.params.roomId;
    if (!roomId) {
      return true;
    }

    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      include: {
        members: {
          where: { userId: user.sub },
        },
      },
    });

    if (!room) {
      throw new NotFoundException(`Room with ID ${roomId} not found`);
    }

    const membership = room.members[0];

    // If room is private, user must be a member (or global ADMIN) to access it
    if (room.isPrivate && !membership && user.globalRole !== 'ADMIN') {
      throw new ForbiddenException('Access denied to private room');
    }

    // If specific roles are required (e.g. OWNER, MODERATOR)
    if (requiredRoles && requiredRoles.length > 0) {
      if (!membership) {
        throw new ForbiddenException('You must be a member of this room to perform this action');
      }

      if (!requiredRoles.includes(membership.role) && user.globalRole !== 'ADMIN') {
        throw new ForbiddenException(
          `Action requires one of the following roles: [${requiredRoles.join(', ')}]`,
        );
      }
    }

    request.room = room;
    request.roomMembership = membership;
    return true;
  }
}
