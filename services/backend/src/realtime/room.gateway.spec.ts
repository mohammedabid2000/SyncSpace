import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { RoomGateway } from './room.gateway.js';
import { PresenceService } from './presence.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';

const ALICE = { sub: 'user-alice', username: 'alice', email: 'a@x', globalRole: 'USER' };
const BOB = { sub: 'user-bob', username: 'bob', email: 'b@x', globalRole: 'USER' };
// Carol chose the display name "Bob": display names are not unique.
const CAROL = { sub: 'user-carol', username: 'carol', email: 'c@x', globalRole: 'USER' };
const TOKENS: Record<string, typeof ALICE> = { 'tok-alice': ALICE, 'tok-bob': BOB, 'tok-carol': CAROL };

const flush = () => new Promise((r) => setTimeout(r, 10));

describe('RoomGateway', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...process.env };
  let gateway: RoomGateway;
  let presence: PresenceService;
  let profiles: { sync: ReturnType<typeof vi.fn> };
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    room: { findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    message: { findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const token = String((init.headers as Record<string, string>).Authorization).slice(7);
      const user = TOKENS[token];
      const body = user && { valid: true, userId: user.sub, ...user };
      return { ok: Boolean(user), json: async () => body } as Response;
    }) as unknown as typeof fetch;

    presence = new PresenceService();
    prisma = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
          id: where.id,
          username: where.id === ALICE.sub ? 'alice' : where.id === CAROL.sub ? 'carol' : 'bob',
          displayName: where.id === ALICE.sub ? 'Alice' : 'Bob',
          avatar: null,
        })),
        create: vi.fn(),
      },
      room: {
        findUnique: vi.fn(async ({ where, include }: any) => {
          const userId = include.members.where.userId;
          if (where.id === 'room-101') {
            return {
              id: 'room-101',
              isPrivate: false,
              members: userId === ALICE.sub ? [{ userId, role: 'OWNER' }] : [],
            };
          }
          if (where.id === 'room-secret') {
            return {
              id: 'room-secret',
              isPrivate: true,
              members: userId === ALICE.sub ? [{ userId, role: 'OWNER' }] : [],
            };
          }
          return null;
        }),
        create: vi.fn(),
      },
      message: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }: any) => ({
          ...data,
          createdAt: new Date(1000),
        })),
      },
    };

    profiles = { sync: vi.fn().mockResolvedValue(undefined) };
    gateway = new RoomGateway(
      presence,
      prisma as unknown as PrismaService,
      profiles as unknown as UserProfileSyncService,
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = originalEnv;
  });

  const createMockSocket = () => {
    const handlers: Record<string, Function[]> = {};
    return {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      close: vi.fn(),
      on: vi.fn((event: string, cb: Function) => {
        (handlers[event] ??= []).push(cb);
      }),
      emitMessage: async (data: unknown) => {
        const payload = Buffer.from(JSON.stringify(data));
        await Promise.all((handlers['message'] ?? []).map((cb) => cb(payload)));
      },
    } as unknown as WebSocket & { emitMessage: (data: unknown) => Promise<void> };
  };

  const connect = (path: string) => {
    const ws = createMockSocket();
    gateway.handleConnection(ws, { url: path, headers: {} } as IncomingMessage);
    return ws;
  };

  const sentEvents = (ws: WebSocket) =>
    (ws.send as ReturnType<typeof vi.fn>).mock.calls.map(([p]) => JSON.parse(p as string));

  it('rejects connection if URL does not include roomId', () => {
    const ws = connect('/invalid-path');
    expect(ws.close).toHaveBeenCalledWith(1008, 'Missing roomId in URL');
  });

  it('rejects a connection without a token', async () => {
    const ws = connect('/rooms/room-101');
    await flush();
    expect(ws.close).toHaveBeenCalledWith(1008, 'Unauthorized');
    expect(profiles.sync).not.toHaveBeenCalled();
  });

  it('syncs the profile right after the token is verified', async () => {
    const ws = connect('/rooms/room-101?token=tok-alice');
    await flush();
    expect(ws.close).not.toHaveBeenCalled();
    expect(profiles.sync).toHaveBeenCalledWith(expect.objectContaining({ sub: ALICE.sub }));
  });

  it('rejects the socket if the profile cannot be synced', async () => {
    profiles.sync.mockRejectedValueOnce(new Error('username taken'));
    const ws = connect('/rooms/room-101?token=tok-alice');
    await flush();
    expect(ws.close).toHaveBeenCalledWith(1008, 'Unauthorized');
  });

  it('rejects an invalid token', async () => {
    const ws = connect('/rooms/room-101?token=forged');
    await flush();
    expect(ws.close).toHaveBeenCalledWith(1008, 'Unauthorized');
  });

  it('rejects a room that does not exist instead of creating it', async () => {
    const ws = connect('/rooms/nope?token=tok-alice');
    await flush();
    expect(ws.close).toHaveBeenCalledWith(1008, 'Unauthorized');
    expect(prisma.room.create).not.toHaveBeenCalled();
  });

  it('rejects a non-member from a private room', async () => {
    const ws = connect('/rooms/room-secret?token=tok-bob');
    await flush();
    expect(ws.close).toHaveBeenCalledWith(1008, 'Unauthorized');
  });

  it('builds the participant from the token, ignoring the client payload', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');

    await alice.emitMessage({ kind: 'join', participant: { name: 'Alice', online: true, role: 'host' } });
    await bob.emitMessage({ kind: 'join', participant: { name: 'Mallory', online: true, role: 'host' } });

    const presenceForBob = sentEvents(bob).find((e) => e.kind === 'presence');
    expect(presenceForBob.participants).toEqual([
      { userId: ALICE.sub, name: 'Alice', online: true, role: 'host' },
      { userId: BOB.sub, name: 'Bob', online: true, role: 'spectator' },
    ]);
    expect(sentEvents(alice)).toContainEqual({
      kind: 'join',
      participant: { userId: BOB.sub, name: 'Bob', online: true, role: 'spectator' },
    });
  });

  it('ignores events from a socket that has not joined', async () => {
    const ws = connect('/rooms/room-101?token=tok-alice');
    await ws.emitMessage({ kind: 'chat', message: { id: 'm1', author: 'Alice', text: 'hi', sentAt: 1 } });
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('persists chat as the authenticated user, not the claimed author', async () => {
    const bob = connect('/rooms/room-101?token=tok-bob');
    await bob.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({
      kind: 'chat',
      message: { id: 'msg-1', author: 'Alice', text: 'Hello room!', sentAt: 123 },
    });

    expect(prisma.message.create).toHaveBeenCalledWith({
      data: { id: 'msg-1', roomId: 'room-101', senderId: 'user-bob', content: 'Hello room!' },
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(sentEvents(bob)).toContainEqual({
      kind: 'chat',
      message: {
        id: 'msg-1',
        authorId: 'user-bob',
        author: 'Bob',
        text: 'Hello room!',
        sentAt: 1000,
        status: 'sent',
      },
    });
  });

  it('refuses to overwrite someone else\'s message by reusing its id', async () => {
    prisma.message.findUnique.mockResolvedValue({
      id: 'msg-1',
      roomId: 'room-101',
      senderId: 'user-alice',
      content: 'original',
      createdAt: new Date(1),
    });
    const bob = connect('/rooms/room-101?token=tok-bob');
    await bob.emitMessage({ kind: 'join', participant: {} });
    (bob.send as ReturnType<typeof vi.fn>).mockClear();

    await bob.emitMessage({ kind: 'chat', message: { id: 'msg-1', author: 'Bob', text: 'edited', sentAt: 1 } });

    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(bob.send).not.toHaveBeenCalled();
  });

  it('only lets the host change roles', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');
    await alice.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({ kind: 'join', participant: {} });

    await bob.emitMessage({ kind: 'role', name: 'Bob', role: 'controller' });
    expect(presence.getParticipants('room-101').find((p) => p.name === 'Bob')?.role).toBe('spectator');

    await alice.emitMessage({ kind: 'role', name: 'Bob', role: 'controller' });
    expect(presence.getParticipants('room-101').find((p) => p.name === 'Bob')?.role).toBe('controller');

    await alice.emitMessage({ kind: 'role', name: 'Bob', role: 'host' });
    expect(presence.getParticipants('room-101').find((p) => p.name === 'Bob')?.role).toBe('controller');
  });

  it('only lets the host start the browser', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');
    await alice.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({ kind: 'join', participant: {} });
    (alice.send as ReturnType<typeof vi.fn>).mockClear();

    await bob.emitMessage({ kind: 'browser', started: true });
    expect(sentEvents(alice)).not.toContainEqual({ kind: 'browser', started: true });
  });

  it('stamps cursor events with the sender\'s real name', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');
    await alice.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({ kind: 'join', participant: {} });

    await bob.emitMessage({ kind: 'cursor', name: 'Alice', x: 0.5, y: 0.5 });
    expect(sentEvents(alice)).toContainEqual({ kind: 'cursor', name: 'Bob', x: 0.5, y: 0.5 });
  });

  it('broadcasts leave on disconnect', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');
    await alice.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({ kind: 'join', participant: {} });

    gateway.handleDisconnect(alice);
    expect(sentEvents(bob)).toContainEqual({ kind: 'leave', name: 'Alice', userId: ALICE.sub });
  });

  it('does not add a socket that closed while its token was being checked', async () => {
    const ws = connect('/rooms/room-101?token=tok-bob');
    (ws as unknown as { readyState: number }).readyState = WebSocket.CLOSED;
    gateway.handleDisconnect(ws);

    await ws.emitMessage({ kind: 'join', participant: {} });

    expect(presence.getParticipants('room-101')).toEqual([]);
  });

  it('changes the role of the right person when two share a display name', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    const bob = connect('/rooms/room-101?token=tok-bob');
    const carol = connect('/rooms/room-101?token=tok-carol');
    await alice.emitMessage({ kind: 'join', participant: {} });
    await bob.emitMessage({ kind: 'join', participant: {} });
    await carol.emitMessage({ kind: 'join', participant: {} });

    await alice.emitMessage({ kind: 'role', name: 'Bob', userId: CAROL.sub, role: 'controller' });

    const roles = Object.fromEntries(
      presence.getParticipants('room-101').map((p) => [p.userId, p.role]),
    );
    expect(roles[CAROL.sub]).toBe('controller');
    expect(roles[BOB.sub]).toBe('spectator');
    expect(sentEvents(bob)).toContainEqual({
      kind: 'role',
      name: 'Bob',
      role: 'controller',
      userId: CAROL.sub,
    });
  });

  it('does not let the host change their own role by user ID', async () => {
    const alice = connect('/rooms/room-101?token=tok-alice');
    await alice.emitMessage({ kind: 'join', participant: {} });

    await alice.emitMessage({ kind: 'role', name: 'Someone', userId: ALICE.sub, role: 'spectator' });

    expect(presence.getParticipants('room-101')[0].role).toBe('host');
  });
});
