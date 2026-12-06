import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProfileSyncService } from './profile-sync.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const user = {
  sub: '3c3c6263-0000-4000-8000-000000000000',
  username: 'flex',
  email: 'flex@gmail.test',
  globalRole: 'USER',
};

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('ProfileSyncService', () => {
  let prisma: { user: { findUnique: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> } };
  let service: ProfileSyncService;

  beforeEach(() => {
    prisma = { user: { findUnique: vi.fn(), upsert: vi.fn().mockResolvedValue({}) } };
    service = new ProfileSyncService(prisma as unknown as PrismaService);
  });

  it('creates the profile of a user who just registered', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    await service.sync(user);

    expect(prisma.user.upsert).toHaveBeenCalledWith({
      where: { id: user.sub },
      update: { username: 'flex', email: 'flex@gmail.test' },
      create: { id: user.sub, username: 'flex', email: 'flex@gmail.test' },
    });
  });

  it('does not write when the profile already matches the token', async () => {
    prisma.user.findUnique.mockResolvedValue({ username: 'flex', email: 'flex@gmail.test' });

    await service.sync(user);

    expect(prisma.user.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['username', { username: 'old_name', email: 'flex@gmail.test' }],
    ['email', { username: 'flex', email: 'old@gmail.test' }],
  ])('updates the profile when the %s changed', async (_field, row) => {
    prisma.user.findUnique.mockResolvedValue(row);

    await service.sync(user);

    expect(prisma.user.upsert).toHaveBeenCalledTimes(1);
  });

  it('reports a username/email clash with another profile as a conflict', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockRejectedValue(uniqueViolation());

    await expect(service.sync(user)).rejects.toThrow(ConflictException);
  });

  it('accepts losing a race to a parallel request that created the same profile', async () => {
    prisma.user.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ username: 'flex', email: 'flex@gmail.test' });
    prisma.user.upsert.mockRejectedValue(uniqueViolation());

    await expect(service.sync(user)).resolves.toBeUndefined();
  });

  it('lets other database errors through', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockRejectedValue(new Error('connection lost'));

    await expect(service.sync(user)).rejects.toThrow('connection lost');
  });
});
