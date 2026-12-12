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
  it('tracks app-wide connections by user id, outside any room', () => {
    const tab1 = createMockSocket();
    const tab2 = createMockSocket();
    expect(service.isUserIdOnline('u1')).toBe(false);

    service.markUserConnected('u1', tab1);
    service.markUserConnected('u1', tab2);
    expect(service.isUserIdOnline('u1')).toBe(true);

    service.markUserDisconnected('u1', tab1);
    expect(service.isUserIdOnline('u1')).toBe(true);
    service.markUserDisconnected('u1', tab2);
    expect(service.isUserIdOnline('u1')).toBe(false);
  });

  it('counts a room participant as online by user id', () => {
    service.addParticipant('room-1', createMockSocket(), { ...participant1, userId: 'u9' });
    expect(service.isUserIdOnline('u9')).toBe(true);
  });

  it('updates participant profile and broadcasts profile-updated to the room', () => {
    const ws1 = createMockSocket(WebSocket.OPEN);
    const ws2 = createMockSocket(WebSocket.OPEN);
    service.addParticipant('room-1', ws1, { ...participant1, userId: 'u1' });
    service.addParticipant('room-1', ws2, { ...participant2, userId: 'u2' });

    service.updateParticipantProfile('u2', 'bobby', 'data:image/jpeg;base64,abc');

    expect(service.getParticipants('room-1').find((p) => p.userId === 'u2')).toEqual({
      userId: 'u2',
      name: 'bobby',
      photo: 'data:image/jpeg;base64,abc',
      online: true,
      role: 'spectator',
    });
    const expected = JSON.stringify({
      kind: 'profile-updated',
      userId: 'u2',
      name: 'bobby',
      photo: 'data:image/jpeg;base64,abc',
    });
    expect(ws1.send).toHaveBeenCalledWith(expected);
    expect(ws2.send).toHaveBeenCalledWith(expected);
  });
});
