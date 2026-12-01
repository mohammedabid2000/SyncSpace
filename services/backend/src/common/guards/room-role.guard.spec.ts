import { describe, beforeEach, it, expect, vi } from 'vitest';
import { RoomRoleGuard } from './room-role.guard.js';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ExecutionContext, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { RoomRole } from '@prisma/client';

describe('RoomRoleGuard', () => {
  let guard: RoomRoleGuard;
  let reflector: { getAllAndOverride: ReturnType<typeof vi.fn> };
  let prisma: { room: { findUnique: ReturnType<typeof vi.fn> } };

  beforeEach(() => {
    reflector = { getAllAndOverride: vi.fn() };
    prisma = { room: { findUnique: vi.fn() } };
    guard = new RoomRoleGuard(reflector as unknown as Reflector, prisma as unknown as PrismaService);
  });

  const createMockContext = (user: any, params: any) => {
    const request = { user, params };
    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    } as unknown as ExecutionContext;
  };

  it('throws UnauthorizedException if user is not in request', async () => {
    const ctx = createMockContext(null, { id: 'room-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('returns true if no roomId is present in params', async () => {
    const ctx = createMockContext({ sub: 'u1' }, {});
    const res = await guard.canActivate(ctx);
    expect(res).toBe(true);
  });

  it('throws NotFoundException if room does not exist', async () => {
    prisma.room.findUnique.mockResolvedValue(null);
    const ctx = createMockContext({ sub: 'u1' }, { id: 'missing-room' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(NotFoundException);
  });

  it('throws ForbiddenException if room is private and user is not a member', async () => {
    prisma.room.findUnique.mockResolvedValue({
      id: 'priv-room',
      isPrivate: true,
      members: [],
    });
    const ctx = createMockContext({ sub: 'u1', globalRole: 'USER' }, { id: 'priv-room' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('allows access to private room if user is global ADMIN', async () => {
    prisma.room.findUnique.mockResolvedValue({
      id: 'priv-room',
      isPrivate: true,
      members: [],
    });
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const ctx = createMockContext({ sub: 'admin-id', globalRole: 'ADMIN' }, { id: 'priv-room' });
    const res = await guard.canActivate(ctx);
    expect(res).toBe(true);
  });

  it('throws ForbiddenException if required role is OWNER but user is MEMBER', async () => {
    reflector.getAllAndOverride.mockReturnValue([RoomRole.OWNER]);
    prisma.room.findUnique.mockResolvedValue({
      id: 'room-1',
      isPrivate: false,
      members: [{ userId: 'u1', role: RoomRole.MEMBER }],
    });
    const ctx = createMockContext({ sub: 'u1', globalRole: 'USER' }, { id: 'room-1' });
    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('passes if user has required role', async () => {
    reflector.getAllAndOverride.mockReturnValue([RoomRole.OWNER]);
    prisma.room.findUnique.mockResolvedValue({
      id: 'room-1',
      isPrivate: false,
      members: [{ userId: 'u1', role: RoomRole.OWNER }],
    });
    const ctx = createMockContext({ sub: 'u1', globalRole: 'USER' }, { id: 'room-1' });
    const res = await guard.canActivate(ctx);
    expect(res).toBe(true);
  });
});
