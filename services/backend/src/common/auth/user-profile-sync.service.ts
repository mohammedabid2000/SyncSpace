import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { AuthenticatedUser } from '../types/authenticated-user.type.js';

/** How long a synced profile is trusted before PostgreSQL is checked again. */
const CACHE_TTL_MS = 5 * 60 * 1000;
/** Upper bound on cached users, so the map cannot grow without limit. */
const CACHE_MAX_ENTRIES = 10_000;

interface CachedProfile {
  username: string;
  email: string;
  expiresAt: number;
}

/**
 * Makes sure every authenticated caller has a users row carrying the same
 * username and email as auth.users. Run right after token verification (HTTP
 * AuthGuard and WebSocket gateway), so friends, users, rooms and chat can rely
 * on the row existing.
 *
 * It writes only when the row is missing or its username/email changed: a
 * short in-memory cache skips the database entirely for recently seen users,
 * and otherwise one indexed read decides whether a write is needed.
 * displayName and avatar are left alone: the token does not carry them.
 */
@Injectable()
export class UserProfileSyncService {
  private readonly cache = new Map<string, CachedProfile>();

  constructor(private readonly prisma: PrismaService) {}

  async sync(user: AuthenticatedUser): Promise<void> {
    const now = Date.now();
    const cached = this.cache.get(user.sub);
    if (
      cached &&
      cached.expiresAt > now &&
      cached.username === user.username &&
      cached.email === user.email
    ) {
      return;
    }

    const existing = await this.prisma.user.findUnique({
      where: { id: user.sub },
      select: { username: true, email: true },
    });

    if (
      !existing ||
      existing.username !== user.username ||
      existing.email !== user.email
    ) {
      await this.write(user);
    }

    this.remember(user, now);
  }

  /** Upsert, so two first requests racing each other do not both try to insert. */
  private async write(user: AuthenticatedUser): Promise<void> {
    try {
      await this.prisma.user.upsert({
        where: { id: user.sub },
        update: { username: user.username, email: user.email },
        create: { id: user.sub, username: user.username, email: user.email },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Your username or email is already used by another SyncSpace profile',
        );
      }
      throw error;
    }
  }

  private remember(user: AuthenticatedUser, now: number): void {
    // Re-insert so the Map's insertion order tracks recency.
    this.cache.delete(user.sub);
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(user.sub, {
      username: user.username,
      email: user.email,
      expiresAt: now + CACHE_TTL_MS,
    });
  }
}
