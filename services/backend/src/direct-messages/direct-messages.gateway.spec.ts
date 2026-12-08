import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { DirectMessagesGateway } from './direct-messages.gateway.js';
import { RoomEventBus } from '../realtime/room-event-bus.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';

const USERS: Record<string, { sub: string; username: string; email: string; globalRole: string }> = {
  'tok-alice': { sub: 'u-alice', username: 'alice', email: 'a@x', globalRole: 'USER' },
  'tok-bob': { sub: 'u-bob', username: 'bob', email: 'b@x', globalRole: 'USER' },
};

const flush = () => new Promise((r) => setTimeout(r, 10));

type FakeSocket = WebSocket & {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

function fakeSocket(): FakeSocket {
  return {
    readyState: WebSocket.OPEN,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn(),
  } as unknown as FakeSocket;
}

const request = (token?: string) =>
  ({ url: `/direct-messages${token ? `?token=${token}` : ''}`, headers: {} }) as IncomingMessage;

const frames = (socket: FakeSocket) =>
  socket.send.mock.calls.map(([raw]) => JSON.parse(raw as string));

describe('DirectMessagesGateway', () => {
  const originalFetch = globalThis.fetch;
  let gateway: DirectMessagesGateway;
  let bus: RoomEventBus;
  let publishUserEvent: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    globalThis.fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const token = String((init.headers as Record<string, string>).Authorization).slice(7);
      const user = USERS[token];
      const body = user && { valid: true, userId: user.sub, ...user };
      return { ok: Boolean(user), json: async () => body } as Response;
    }) as unknown as typeof fetch;

    bus = new RoomEventBus();
    publishUserEvent = vi.spyOn(bus, 'publishUserEvent');
    const profiles = { sync: vi.fn().mockResolvedValue(undefined) };
    gateway = new DirectMessagesGateway(profiles as unknown as UserProfileSyncService, bus);
    gateway.onModuleInit();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('rejects a socket without a valid token', async () => {
    const anonymous = fakeSocket();
    const forged = fakeSocket();
    gateway.handleConnection(anonymous, request());
    gateway.handleConnection(forged, request('tok-nobody'));
    await flush();
    expect(anonymous.close).toHaveBeenCalledWith(1008, 'Unauthorized');
    expect(forged.close).toHaveBeenCalledWith(1008, 'Unauthorized');
  });

  it('delivers events to every open tab of the addressed user only', async () => {
    const aliceTab1 = fakeSocket();
    const aliceTab2 = fakeSocket();
    const bobTab = fakeSocket();
    gateway.handleConnection(aliceTab1, request('tok-alice'));
    gateway.handleConnection(aliceTab2, request('tok-alice'));
    gateway.handleConnection(bobTab, request('tok-bob'));
    await flush();

    expect(frames(aliceTab1)).toEqual([{ kind: 'ready' }]);
    expect(gateway.connectionCount('u-alice')).toBe(2);

    gateway.notify('u-alice', { kind: 'dm', text: 'hi' });

    expect(frames(aliceTab1).at(-1)).toEqual({ kind: 'dm', text: 'hi' });
    expect(frames(aliceTab2).at(-1)).toEqual({ kind: 'dm', text: 'hi' });
    expect(frames(bobTab)).toEqual([{ kind: 'ready' }]);
    expect(publishUserEvent).toHaveBeenCalledWith('u-alice', { kind: 'dm', text: 'hi' });
  });

  it('stops delivering to a socket once it disconnects', async () => {
    const tab = fakeSocket();
    gateway.handleConnection(tab, request('tok-alice'));
    await flush();
    gateway.handleDisconnect(tab);

    gateway.notify('u-alice', { kind: 'dm' });

    expect(gateway.connectionCount('u-alice')).toBe(0);
    expect(frames(tab)).toEqual([{ kind: 'ready' }]);
  });

  it('does not register a socket that closed while its token was checked', async () => {
    const tab = fakeSocket();
    gateway.handleConnection(tab, request('tok-alice'));
    (tab as { readyState: number }).readyState = WebSocket.CLOSED;
    await flush();
    expect(gateway.connectionCount('u-alice')).toBe(0);
  });

  it('delivers events published by another instance without re-publishing them', async () => {
    const tab = fakeSocket();
    gateway.handleConnection(tab, request('tok-bob'));
    await flush();

    bus.receiveUserEvent(JSON.stringify({ origin: 'other-instance', userId: 'u-bob', event: { kind: 'dm-read' } }));

    expect(frames(tab).at(-1)).toEqual({ kind: 'dm-read' });
    expect(publishUserEvent).not.toHaveBeenCalled();
  });
});
