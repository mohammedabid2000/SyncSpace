import { describe, beforeEach, it, expect, vi } from 'vitest';
import { RoomGateway } from './room.gateway.js';
import { PresenceService } from './presence.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { ChatMessage, Participant } from './types.js';

describe('RoomGateway', () => {
  let gateway: RoomGateway;
  let presence: PresenceService;
  let prisma: {
    user: { findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    room: { findUnique: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    message: { upsert: ReturnType<typeof vi.fn> };
  };

  beforeEach(() => {
    presence = new PresenceService();
    prisma = {
      user: {
        findFirst: vi.fn(),
        create: vi.fn(),
      },
      room: {
        findUnique: vi.fn(),
        create: vi.fn(),
      },
      message: {
        upsert: vi.fn(),
      },
    };

    gateway = new RoomGateway(presence, prisma as unknown as PrismaService);
  });

  const createMockSocket = () => {
    const handlers: Record<string, Function[]> = {};
    return {
      readyState: WebSocket.OPEN,
      send: vi.fn(),
      close: vi.fn(),
      on: vi.fn((event: string, cb: Function) => {
        if (!handlers[event]) handlers[event] = [];
        handlers[event].push(cb);
      }),
      emitMessage: (data: any) => {
        const payload = Buffer.from(JSON.stringify(data));
        handlers['message']?.forEach((cb) => cb(payload));
      },
    } as unknown as WebSocket & { emitMessage: (data: any) => void };
  };

  it('rejects connection if URL does not include roomId', () => {
    const ws = createMockSocket();
    const req = { url: '/invalid-path' } as IncomingMessage;

    gateway.handleConnection(ws, req);
    expect(ws.close).toHaveBeenCalledWith(1008, 'Missing roomId in URL');
  });

  it('handles join event by replying with presence and broadcasting join', () => {
    const ws1 = createMockSocket();
    const ws2 = createMockSocket();
    const req = { url: '/rooms/room-101' } as IncomingMessage;

    gateway.handleConnection(ws1, req);
    gateway.handleConnection(ws2, req);

    const participant1: Participant = { name: 'Alice', online: true, role: 'host' };
    const participant2: Participant = { name: 'Bob', online: true, role: 'spectator' };

    ws1.emitMessage({ kind: 'join', participant: participant1 });
    expect(ws1.send).toHaveBeenCalledWith(
      JSON.stringify({ kind: 'presence', participants: [participant1] }),
    );

    ws2.emitMessage({ kind: 'join', participant: participant2 });
    // ws2 receives presence with both
    expect(ws2.send).toHaveBeenCalledWith(
      JSON.stringify({ kind: 'presence', participants: [participant1, participant2] }),
    );
    // ws1 receives join notification for Bob
    expect(ws1.send).toHaveBeenCalledWith(
      JSON.stringify({ kind: 'join', participant: participant2 }),
    );
  });

  it('persists and broadcasts chat messages', async () => {
    const ws = createMockSocket();
    const req = { url: '/rooms/room-101' } as IncomingMessage;
    gateway.handleConnection(ws, req);

    presence.addParticipant('room-101', ws, { name: 'Alice', online: true, role: 'host' });

    prisma.user.findFirst.mockResolvedValue({ id: 'user-alice', username: 'Alice' });
    prisma.room.findUnique.mockResolvedValue({ id: 'room-101' });

    const chatMsg: ChatMessage = {
      id: 'msg-1',
      author: 'Alice',
      text: 'Hello room!',
      sentAt: 123456789,
    };

    ws.emitMessage({ kind: 'chat', message: chatMsg });

    // Wait microtask queue for async db persist
    await new Promise((r) => setTimeout(r, 10));

    expect(prisma.message.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'msg-1' },
        create: expect.objectContaining({
          id: 'msg-1',
          content: 'Hello room!',
          senderId: 'user-alice',
        }),
      }),
    );

    expect(ws.send).toHaveBeenCalledWith(
      JSON.stringify({
        kind: 'chat',
        message: { ...chatMsg, status: 'sent' },
      }),
    );
  });

  it('broadcasts leave on disconnect', () => {
    const ws1 = createMockSocket();
    const ws2 = createMockSocket();
    const req = { url: '/rooms/room-101' } as IncomingMessage;

    gateway.handleConnection(ws1, req);
    gateway.handleConnection(ws2, req);

    presence.addParticipant('room-101', ws1, { name: 'Alice', online: true, role: 'host' });
    presence.addParticipant('room-101', ws2, { name: 'Bob', online: true, role: 'spectator' });

    gateway.handleDisconnect(ws1);

    expect(ws2.send).toHaveBeenCalledWith(
      JSON.stringify({ kind: 'leave', name: 'Alice' }),
    );
  });
});
