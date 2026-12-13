import { describe, beforeEach, it, expect, vi } from 'vitest';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { UserProfileSyncService } from './user-profile-sync.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../types/authenticated-user.type.js';

const FLEX: AuthenticatedUser = {
  sub: '3c3c6263-0000-4000-8000-000000000000',
  username: 'flex',
  email: 'flex@gmail.test',
  globalRole: 'USER',
};

describe('UserProfileSyncService', () => {
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };
    deletedUser: { findUnique: ReturnType<typeof vi.fn> };
  };
  let service: UserProfileSyncService;

  beforeEach(() => {
    prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue({}),
      },
      deletedUser: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    service = new UserProfileSyncService(prisma as unknown as PrismaService);
  });

  it('refuses a token of a deleted account instead of creating it again', async () => {
    prisma.deletedUser.findUnique.mockResolvedValue({ id: FLEX.sub });

    await expect(service.sync(FLEX)).rejects.toThrow(UnauthorizedException);
    expect(prisma.user.upsert).not.toHaveBeenCalled();
  });

  it('checks deleted accounts only when there is no profile row', async () => {
    prisma.user.findUnique.mockResolvedValue({ username: 'flex', email: 'flex@gmail.test' });

    await service.sync(FLEX);

    expect(prisma.deletedUser.findUnique).not.toHaveBeenCalled();
  });

  it('creates the profile from the token when there is no row yet', async () => {
    await service.sync(FLEX);

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: FLEX.sub },
      select: { username: true, email: true },
    });
    expect(prisma.user.upsert).toHaveBeenCalledWith({
      where: { id: FLEX.sub },
      update: { username: 'flex', email: 'flex@gmail.test' },
      create: { id: FLEX.sub, username: 'flex', email: 'flex@gmail.test', displayName: 'flex' },
    });
    const written = JSON.stringify(prisma.user.upsert.mock.calls);
    expect(written).not.toContain('user_3c3c6263');
    expect(written).not.toContain('@syncspace.local');
  });

  it('does not write when the stored profile already matches', async () => {
    prisma.user.findUnique.mockResolvedValue({ username: 'flex', email: 'flex@gmail.test' });

    await service.sync(FLEX);

    expect(prisma.user.upsert).not.toHaveBeenCalled();
  });

  it('updates a stale placeholder username/email', async () => {
    prisma.user.findUnique.mockResolvedValue({
      username: 'user_3c3c6263',
      email: '3c3c6263@syncspace.local',
    });

    await service.sync(FLEX);

    expect(prisma.user.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { username: 'flex', email: 'flex@gmail.test' } }),
    );
  });

  it('skips the database for a recently synced, unchanged user', async () => {
    await service.sync(FLEX);
    await service.sync(FLEX);
    await service.sync(FLEX);

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.user.upsert).toHaveBeenCalledTimes(1);
  });

  it('checks again when the token carries a changed username and notifies listeners', async () => {
    const onChanged = vi.fn();
    service.onProfileChanged(onChanged);
    await service.sync(FLEX);
    prisma.user.findUnique.mockResolvedValue({ username: 'flex', email: 'flex@gmail.test' });

    await service.sync({ ...FLEX, username: 'flex2' });

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.user.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({ update: { username: 'flex2', email: 'flex@gmail.test' } }),
    );
    expect(onChanged).toHaveBeenCalledWith({
      userId: FLEX.sub,
      oldUsername: 'flex',
      newUsername: 'flex2',
    });
  });

  it('checks again immediately after invalidate()', async () => {
    await service.sync(FLEX);
    service.invalidate(FLEX.sub);
    await service.sync(FLEX);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
  });

  it('checks the database again once the cache entry expires', async () => {
    vi.useFakeTimers();
    try {
      await service.sync(FLEX);
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      await service.sync(FLEX);
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a username/email clash with another profile as a conflict, and does not cache it', async () => {
    prisma.user.upsert.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(service.sync(FLEX)).rejects.toThrow(ConflictException);
    await expect(service.sync(FLEX)).rejects.toThrow(ConflictException);
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
  });
});
