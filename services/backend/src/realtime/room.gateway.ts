import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { WebSocket, type RawData } from 'ws';
import type { Server } from 'ws';
import type { IncomingMessage } from 'http';
import { RoomRole as DbRoomRole } from '@prisma/client';
import { PresenceService } from './presence.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ChatMessage, Participant, RoomEvent, RoomRole } from './types.js';
import { bearerToken, verifyAccessToken } from '../common/auth/verify-token.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

const MAX_CHAT_LENGTH = 2000;
const MAX_MESSAGE_ID_LENGTH = 64;

interface SocketSession {
  roomId: string;
  user: AuthenticatedUser;
  name: string;
  photo?: string;
  initialRole: RoomRole;
}

@WebSocketGateway({ maxPayload: 64 * 1024 })
export class RoomGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RoomGateway.name);

  constructor(
    private readonly presence: PresenceService,
    private readonly prisma: PrismaService,
    private readonly profiles: UserProfileSyncService,
  ) {}

  handleConnection(client: WebSocket, req: IncomingMessage): void {
    const url = new URL(req.url || '/', 'ws://localhost');
    const match = url.pathname.match(/\/rooms\/([^/]+)/);
    const roomId = match ? decodeURIComponent(match[1]) : null;

    if (!roomId) {
      this.logger.warn(`Rejected WebSocket connection: missing roomId in URL ${url.pathname}`);
      client.close(1008, 'Missing roomId in URL');
      return;
    }

    const token =
      url.searchParams.get('token') || bearerToken(req.headers['authorization']);

    const sessionPromise = this.authenticate(roomId, token).catch(
      (err: unknown) => {
        this.logger.warn(`Rejected WebSocket for room ${roomId}: ${String(err)}`);
        client.close(1008, 'Unauthorized');
        return null;
      },
    );

    client.on('message', async (data: RawData) => {
      const session = await sessionPromise;
      if (!session) return;
      try {
        const text = Buffer.isBuffer(data)
          ? data.toString('utf-8')
          : Array.isArray(data)
            ? Buffer.concat(data).toString('utf-8')
            : String(data);
        const event = JSON.parse(text) as RoomEvent;
        await this.handleRoomEvent(session, client, event);
      } catch (err) {
        this.logger.warn(`Failed to process message from client in room ${roomId}: ${String(err)}`);
      }
    });

    client.on('error', (err) => {
      this.logger.error(`WebSocket error in room ${roomId}: ${String(err)}`);
    });
  }

  handleDisconnect(client: WebSocket): void {
    const removed = this.presence.removeParticipant(client);
    if (removed) {
      this.presence.broadcast(removed.roomId, {
        kind: 'leave',
        name: removed.participant.name,
        userId: removed.participant.userId,
      });
    }
  }

  private async authenticate(
    roomId: string,
    token: string | null,
  ): Promise<SocketSession> {
    const user = await verifyAccessToken(token);
    await this.profiles.sync(user);

    const room = await this.prisma.room.findUnique({
      where: { id: roomId },
      include: { members: { where: { userId: user.sub } } },
    });
    if (!room) {
      throw new Error('room does not exist');
    }

    const membership = room.members[0];
    if (room.isPrivate && !membership && user.globalRole !== 'ADMIN') {
      throw new Error('not a member of this private room');
    }

    const dbUser = await this.prisma.user.findUnique({ where: { id: user.sub } });

    return {
      roomId,
      user,
      name: dbUser?.displayName?.trim() || dbUser?.username || user.username,
      photo: dbUser?.avatar ?? undefined,
      initialRole: membership?.role === DbRoomRole.OWNER ? 'host' : 'spectator',
    };
  }

  private participantOf(session: SocketSession, client: WebSocket): Participant | null {
    return this.presence.getParticipantBySocket(session.roomId, client);
  }

  private async handleRoomEvent(
    session: SocketSession,
    client: WebSocket,
    event: RoomEvent,
  ): Promise<void> {
    const { roomId } = session;

    if (event.kind === 'join') {
      // The socket may have closed while authenticate() was still running; adding
      // it now would leave a participant behind that never sends "leave".
      if (client.readyState !== WebSocket.OPEN) return;
      const participant: Participant = {
        userId: session.user.sub,
        name: session.name,
        photo: session.photo,
        online: true,
        role: session.initialRole,
      };
      const participants = this.presence.addParticipant(roomId, client, participant);

      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ kind: 'presence', participants }));
      }
      this.presence.broadcast(roomId, { kind: 'join', participant }, client);
      return;
    }

    const me = this.participantOf(session, client);
    if (!me) {
      this.logger.warn(`Ignoring "${event.kind}" from a socket that has not joined room ${roomId}`);
      return;
    }

    switch (event.kind) {
      case 'leave': {
        this.presence.removeParticipant(client);
        this.presence.broadcast(roomId, { kind: 'leave', name: me.name, userId: me.userId }, client);
        break;
      }

      case 'chat': {
        const message = await this.persistChatMessage(session, me.name, event.message);
        if (message) {
          this.presence.broadcast(roomId, { kind: 'chat', message });
        }
        break;
      }

      case 'cursor': {
        if (typeof event.x !== 'number' || typeof event.y !== 'number') return;
        this.presence.broadcast(roomId, { kind: 'cursor', name: me.name, x: event.x, y: event.y }, client);
        break;
      }

      case 'typing': {
        this.presence.broadcast(roomId, { kind: 'typing', name: me.name }, client);
        break;
      }

      case 'role': {
        if (me.role !== 'host') return;
        if (event.role !== 'controller' && event.role !== 'spectator') return;
        const targetId = typeof event.userId === 'string' ? event.userId : undefined;
        if (targetId ? targetId === me.userId : event.name === me.name) return;
        const updated = this.presence.updateRole(roomId, event.name, event.role, targetId);
        if (updated || this.presence.isDistributed) {
          const userId = targetId ?? updated?.userId;
          this.presence.broadcast(roomId, {
            kind: 'role',
            name: updated?.name ?? event.name,
            role: event.role,
            ...(userId ? { userId } : {}),
          });
        }
        break;
      }

      default:
        this.logger.warn(`Unknown event received in room ${roomId}`);
    }
  }

  private async persistChatMessage(
    session: SocketSession,
    authorName: string,
    message: ChatMessage,
  ): Promise<ChatMessage | null> {
    const { roomId, user } = session;
    if (
      !message ||
      typeof message.id !== 'string' ||
      message.id.length === 0 ||
      message.id.length > MAX_MESSAGE_ID_LENGTH ||
      typeof message.text !== 'string' ||
      message.text.trim().length === 0 ||
      message.text.length > MAX_CHAT_LENGTH
    ) {
      return null;
    }

    try {
      const existing = await this.prisma.message.findUnique({ where: { id: message.id } });
      if (existing) {
        if (existing.senderId !== user.sub || existing.roomId !== roomId) return null;
        return {
          id: existing.id,
          authorId: user.sub,
          author: authorName,
          text: existing.content,
          sentAt: existing.createdAt.getTime(),
          status: 'sent',
        };
      }

      const created = await this.prisma.message.create({
        data: {
          id: message.id,
          roomId,
          senderId: user.sub,
          content: message.text,
        },
      });

      return {
        id: created.id,
        authorId: user.sub,
        author: authorName,
        text: created.content,
        sentAt: created.createdAt.getTime(),
        status: 'sent',
      };
    } catch (err) {
      this.logger.error(
        `Failed to persist message "${message.id}" in room ${roomId}: ${String(err)}`,
      );
      return null;
    }
  }
}
