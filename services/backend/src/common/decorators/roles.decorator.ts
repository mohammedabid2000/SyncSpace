import { SetMetadata } from '@nestjs/common';
import { RoomRole } from '@prisma/client';

export const ROLES_KEY = 'room_roles';
export const Roles = (...roles: RoomRole[]) => SetMetadata(ROLES_KEY, roles);
