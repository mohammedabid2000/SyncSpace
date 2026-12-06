import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../types/authenticated-user.type.js';

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Keeps the backend's users row in step with the verified access token, so a
 * user who just registered has a profile before their first room, friend
 * request or profile lookup. Runs on every authenticated HTTP request and
 * WebSocket connection, but only writes when the row is missing or the
 * token's username/email differ from it: the usual case is one primary-key read.
 * displayName and avatar are left alone: the token does not carry them.
 */
@Injectable()
export class ProfileSyncService {
  constructor(private readonly prisma: PrismaService) {}

  async sync(user: AuthenticatedUser): Promise<void> {
    if (await this.isUpToDate(user)) return;

    try {
      await this.prisma.user.upsert({
        where: { id: user.sub },
        update: { username: user.username, email: user.email },
        create: { id: user.sub, username: user.username, email: user.email },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Two first requests from the same user can race to create the row.
      if (await this.isUpToDate(user)) return;
      throw new ConflictException(
        'Your username or email is already used by another SyncSpace profile',
      );
    }
  }

  private async isUpToDate(user: AuthenticatedUser): Promise<boolean> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { username: true, email: true },
    });
    return row !== null && row.username === user.username && row.email === user.email;
  }
}
