import { describe, beforeEach, afterEach, it, expect, vi } from 'vitest';
import { WebSocket } from 'ws';
import { RoomEventBus, ROOM_EVENTS_CHANNEL } from './room-event-bus.js';
import { PresenceService } from './presence.service.js';
import type { Participant, RoomEvent } from './types.js';

/** Stands in for Redis: every bus on the same network hears every publish. */
class FakeNetwork {
  readonly buses: RoomEventBus[] = [];

  connect(): RoomEventBus {
    const bus = new RoomEventBus();
    Object.defineProperty(bus, 'enabled', { get: () => true });
    bus.publish = (roomId: string, event: RoomEvent) => {
      const raw = JSON.stringify({ origin: bus.instanceId, roomId, event });
      // Redis echoes to the publisher too; the bus must drop its own message.
      for (const other of this.buses) other.receive(raw);
    };
    this.buses.push(bus);
    return bus;
  }
}

const socket = () =>
  ({ readyState: WebSocket.OPEN, send: vi.fn() }) as unknown as WebSocket & {
    send: ReturnType<typeof vi.fn>;
  };

const sent = (ws: { send: ReturnType<typeof vi.fn> }) =>
  ws.send.mock.calls.map(([payload]) => JSON.parse(payload as string));

const alice: Participant = { name: 'Alice', online: true, role: 'host' };
const bob: Participant = { name: 'Bob', online: true, role: 'spectator' };

describe('RoomEventBus', () => {
  it('ignores its own messages and malformed ones', () => {
    const bus = new RoomEventBus();
    const handler = vi.fn();
    bus.onRemoteEvent(handler);

    bus.receive('not json');
    bus.receive(JSON.stringify({ origin: bus.instanceId, roomId: 'r', event: { kind: 'typing', name: 'x' } }));
    bus.receive(JSON.stringify({ origin: 'other', roomId: 'r' }));
    expect(handler).not.toHaveBeenCalled();

    bus.receive(JSON.stringify({ origin: 'other', roomId: 'r', event: { kind: 'typing', name: 'x' } }));
    expect(handler).toHaveBeenCalledWith('r', { kind: 'typing', name: 'x' });
  });

  it('hands user events from other instances to user handlers only', () => {
    const bus = new RoomEventBus();
    const roomHandler = vi.fn();
    const userHandler = vi.fn();
    bus.onRemoteEvent(roomHandler);
    bus.onRemoteUserEvent(userHandler);

    bus.receiveUserEvent('not json');
    bus.receiveUserEvent(JSON.stringify({ origin: bus.instanceId, userId: 'u1', event: { kind: 'dm' } }));
    bus.receiveUserEvent(JSON.stringify({ origin: 'other', userId: 'u1' }));
    expect(userHandler).not.toHaveBeenCalled();

    bus.receiveUserEvent(JSON.stringify({ origin: 'other', userId: 'u1', event: { kind: 'dm', n: 1 } }));
    expect(userHandler).toHaveBeenCalledWith('u1', { kind: 'dm', n: 1 });
    expect(roomHandler).not.toHaveBeenCalled();
  });

  describe('without REDIS_URL', () => {
    const original = process.env.REDIS_URL;
    beforeEach(() => {
      delete process.env.REDIS_URL;
    });
    afterEach(() => {
      process.env.REDIS_URL = original;
    });

    it('stays disabled and publishing is a no-op', async () => {
      const bus = new RoomEventBus();
      bus.onModuleInit();
      expect(bus.enabled).toBe(false);
      expect(() => bus.publish('r', { kind: 'typing', name: 'x' })).not.toThrow();
      await bus.onModuleDestroy();
    });
  });

  it('uses a single shared channel', () => {
    expect(ROOM_EVENTS_CHANNEL).toBe('syncspace:room-events');
  });
});

describe('PresenceService across instances', () => {
  let a: PresenceService;
  let b: PresenceService;

  beforeEach(() => {
    const network = new FakeNetwork();
    a = new PresenceService(network.connect());
    b = new PresenceService(network.connect());
  });

  it('delivers a broadcast to sockets on both instances, once each', () => {
    const wsAlice = socket();
    const wsBob = socket();
    a.addParticipant('room-1', wsAlice, { ...alice });
    b.addParticipant('room-1', wsBob, { ...bob });

    a.broadcast('room-1', { kind: 'typing', name: 'Alice' }, wsAlice);

    expect(sent(wsAlice)).toEqual([]);
    expect(sent(wsBob)).toEqual([{ kind: 'typing', name: 'Alice' }]);
  });

  it('does not deliver to other rooms', () => {
    const wsBob = socket();
    b.addParticipant('room-2', wsBob, { ...bob });

    a.broadcast('room-1', { kind: 'typing', name: 'Alice' });
    expect(sent(wsBob)).toEqual([]);
  });

  it('applies a role change on the instance that holds the participant', () => {
    const wsBob = socket();
    b.addParticipant('room-1', wsBob, { ...bob });

    a.broadcast('room-1', { kind: 'role', name: 'Bob', role: 'controller' });

    expect(b.getParticipants('room-1')[0].role).toBe('controller');
    expect(sent(wsBob)).toEqual([{ kind: 'role', name: 'Bob', role: 'controller' }]);
  });

  it('reports itself as distributed only with a live bus', () => {
    expect(a.isDistributed).toBe(true);
    expect(new PresenceService().isDistributed).toBe(false);
  });
});
