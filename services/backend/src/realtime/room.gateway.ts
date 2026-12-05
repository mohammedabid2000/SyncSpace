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
import { PresenceService } from './presence.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ChatMessage, RoomEvent } from './types.js';

@WebSocketGateway()
export class RoomGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server: Server;

  private readonly logger = new Logger(RoomGateway.name);

  constructor(
    private readonly presence: PresenceService,
    private readonly prisma: PrismaService,
  ) {}

  handleConnection(client: WebSocket, req: IncomingMessage): void {
    const url = req.url || '';
    const match = url.match(/\/rooms\/([^/?]+)/);
    const roomId = match ? decodeURIComponent(match[1]) : null;

    if (!roomId) {
      this.logger.warn(`Rejected WebSocket connection: missing roomId in URL ${url}`);
      client.close(1008, 'Missing roomId in URL');
      return;
    }

    this.logger.log(`Client connected to room ${roomId}`);

    client.on('message', async (data: RawData) => {
      try {
        const text = Buffer.isBuffer(data)
          ? data.toString('utf-8')
          : Array.isArray(data)
            ? Buffer.concat(data).toString('utf-8')
            : String(data);
        const event = JSON.parse(text) as RoomEvent;
        await this.handleRoomEvent(roomId, client, event);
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
      });
    }
  }

  private async handleRoomEvent(
    roomId: string,
    client: WebSocket,
    event: RoomEvent,
  ): Promise<void> {
    switch (event.kind) {
      case 'join': {
        const participants = this.presence.addParticipant(
          roomId,
          client,
          event.participant,
        );

        // 1. Reply to the new participant with full presence list
        if (client.readyState === WebSocket.OPEN) {
          client.send(JSON.stringify({ kind: 'presence', participants }));
        }

        // 2. Broadcast to other participants that someone joined
        this.presence.broadcast(
          roomId,
          { kind: 'join', participant: event.participant },
          client,
        );
        break;
      }

      case 'leave': {
        this.presence.removeParticipant(client);
        this.presence.broadcast(roomId, { kind: 'leave', name: event.name }, client);
        break;
      }

      case 'chat': {
        await this.persistChatMessage(roomId, event.message);

        // Broadcast to everyone in the room, marking it as sent
        const deliveredMessage: ChatMessage = {
          ...event.message,
          status: 'sent',
        };
        this.presence.broadcast(roomId, {
          kind: 'chat',
          message: deliveredMessage,
        });
        break;
      }

      case 'cursor':
      case 'typing': {
        // High-frequency ephemeral events relayed directly to peers
        this.presence.broadcast(roomId, event, client);
        break;
      }

      case 'role': {
        this.presence.updateRole(roomId, event.name, event.role);
        this.presence.broadcast(roomId, event);
        break;
      }

      case 'browser': {
        this.presence.broadcast(roomId, event);
        break;
      }

      default:
        this.logger.warn(`Unknown event received in room ${roomId}`);
    }
  }

  private async persistChatMessage(
    roomId: string,
    message: ChatMessage,
  ): Promise<void> {
    try {
      // Find or create the user sender in DB
      let user = await this.prisma.user.findFirst({
        where: {
          OR: [
            { username: message.author },
            { displayName: message.author },
          ],
        },
      });

      if (!user) {
        user = await this.prisma.user.create({
          data: {
            username: message.author,
            email: `${message.author.toLowerCase().replace(/[^a-z0-9]/g, '_')}@syncspace.local`,
            displayName: message.author,
          },
        });
      }

      // Check if room exists; if not, create a fallback room record so foreign key holds
      const room = await this.prisma.room.findUnique({ where: { id: roomId } });
      if (!room) {
        await this.prisma.room.create({
          data: {
            id: roomId,
            name: `Room ${roomId.slice(0, 8)}`,
            isPrivate: false,
          },
        });
      }

      await this.prisma.message.upsert({
        where: { id: message.id },
        update: {
          content: message.text,
        },
        create: {
          id: message.id,
          roomId,
          senderId: user.id,
          content: message.text,
          createdAt: new Date(message.sentAt || Date.now()),
        },
      });
    } catch (err) {
      this.logger.error(
        `Failed to persist message "${message.id}" in room ${roomId}: ${String(err)}`,
      );
    }
  }
}
