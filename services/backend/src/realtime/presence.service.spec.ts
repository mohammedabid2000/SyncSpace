import { describe, beforeEach, it, expect, vi } from 'vitest';
import { PresenceService } from './presence.service.js';
import { WebSocket } from 'ws';
import { Participant } from './types.js';

describe('PresenceService', () => {
  let service: PresenceService;

  beforeEach(() => {
    service = new PresenceService();
  });

  const createMockSocket = (readyState = WebSocket.OPEN) => {
    return {
      readyState,
      send: vi.fn(),
    } as unknown as WebSocket;
  };

  const participant1: Participant = {
    name: 'Alice',
    online: true,
    role: 'host',
  };

  const participant2: Participant = {
    name: 'Bob',
    online: true,
    role: 'spectator',
  };

  it('adds participants and returns room roster', () => {
    const ws1 = createMockSocket();
    const ws2 = createMockSocket();

    const list1 = service.addParticipant('room-1', ws1, participant1);
    expect(list1).toEqual([participant1]);

    const list2 = service.addParticipant('room-1', ws2, participant2);
    expect(list2).toEqual([participant1, participant2]);
    expect(service.getParticipants('room-1')).toHaveLength(2);
  });

  it('removes participant on disconnect and cleans up room', () => {
    const ws1 = createMockSocket();
    service.addParticipant('room-1', ws1, participant1);

    const removed = service.removeParticipant(ws1);
    expect(removed).toEqual({ roomId: 'room-1', participant: participant1 });
    expect(service.getParticipants('room-1')).toHaveLength(0);

    // Subsequent removal returns null
    expect(service.removeParticipant(ws1)).toBeNull();
  });

  it('updates participant role', () => {
    const ws1 = createMockSocket();
    service.addParticipant('room-1', ws1, participant1);

    const updated = service.updateRole('room-1', 'Alice', 'controller');
    expect(updated?.role).toBe('controller');
  });

  it('broadcasts to all open sockets in room except excluded', () => {
    const ws1 = createMockSocket(WebSocket.OPEN);
    const ws2 = createMockSocket(WebSocket.OPEN);
    const ws3 = createMockSocket(WebSocket.CLOSED);

    service.addParticipant('room-1', ws1, participant1);
    service.addParticipant('room-1', ws2, participant2);
    service.addParticipant('room-1', ws3, { name: 'Charlie', online: true, role: 'spectator' });

    const event = { kind: 'typing' as const, name: 'Alice' };
    service.broadcast('room-1', event, ws1);

    expect(ws1.send).not.toHaveBeenCalled();
    expect(ws2.send).toHaveBeenCalledWith(JSON.stringify(event));
    expect(ws3.send).not.toHaveBeenCalled();
  });

  it('reports a hosting user online by id until their last socket leaves', async () => {
    const host: Participant = { userId: 'u-host', name: 'Renamed Host', online: true, role: 'host' };
    const tab1 = createMockSocket();
    const tab2 = createMockSocket();
    service.addParticipant('room-1', tab1, host);
    service.addParticipant('room-1', tab2, { ...host });

    expect(await service.onlineUserIds()).toEqual(new Set(['u-host']));
    service.removeParticipant(tab1);
    expect(await service.onlineUserIds()).toEqual(new Set(['u-host']));
    service.removeParticipant(tab2);
    expect(await service.onlineUserIds()).toEqual(new Set());
  });

  it('includes users connected on other instances and shares its own', async () => {
    const bus = {
      onRemoteEvent: vi.fn(),
      recordViewers: vi.fn().mockResolvedValue(undefined),
      removeViewer: vi.fn().mockResolvedValue(undefined),
      recordOnlineUsers: vi.fn().mockResolvedValue(undefined),
      removeOnlineUser: vi.fn().mockResolvedValue(undefined),
      readOnlineUsers: vi.fn().mockResolvedValue(['u-remote']),
    };
    const shared = new PresenceService(bus as never);
    const ws = createMockSocket();
    shared.addParticipant('room-1', ws, { userId: 'u-local', name: 'Local', online: true, role: 'host' });

    expect(bus.recordOnlineUsers).toHaveBeenCalledWith(['u-local']);
    expect(await shared.onlineUserIds()).toEqual(new Set(['u-local', 'u-remote']));
    shared.removeParticipant(ws);
    expect(bus.removeOnlineUser).toHaveBeenCalledWith('u-local');
    shared.onModuleDestroy();
  });
});
