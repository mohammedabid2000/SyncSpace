import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Logger, OnModuleInit, Optional } from '@nestjs/common';
import { WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { bearerToken, verifyAccessToken } from '../common/auth/verify-token.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { RoomEventBus, type UserEvent } from '../realtime/room-event-bus.js';
import { PresenceService } from '../realtime/presence.service.js';

/** Path of the socket, behind nginx: wss://host/ws/direct-messages?token=... */
export const DIRECT_MESSAGES_WS_PATH = '/direct-messages';

/**
 * Pushes direct-message events to the signed-in user's open tabs. The socket
 * is receive-only: messages are still sent and read over REST, which then
 * calls notify(). With Redis configured, notify() reaches sockets connected
 * to any backend instance.
 */
@WebSocketGateway({ path: DIRECT_MESSAGES_WS_PATH, maxPayload: 4 * 1024 })
export class DirectMessagesGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit
{
  private readonly logger = new Logger(DirectMessagesGateway.name);
  /** userId -> that user's open sockets on this instance. */
  private readonly sockets = new Map<string, Set<WebSocket>>();
  private readonly owners = new WeakMap<WebSocket, string>();

  constructor(
    private readonly profiles: UserProfileSyncService,
    @Optional() private readonly bus?: RoomEventBus,
    @Optional() private readonly presence?: PresenceService,
  ) {}

  onModuleInit(): void {
    this.bus?.onRemoteUserEvent((userId, event) => this.deliver(userId, event));
  }

  handleConnection(client: WebSocket, req: IncomingMessage): void {
    const url = new URL(req.url || '/', 'ws://localhost');
    // Browsers cannot set headers on a WebSocket, so the token comes as ?token=.
    const token = url.searchParams.get('token') || bearerToken(req.headers['authorization']);

    client.on('error', (err) => this.logger.warn(`Direct-message socket error: ${String(err)}`));

    verifyAccessToken(token)
      .then(async (user) => {
        await this.profiles.sync(user);
        // The client may have gone away while the token was being checked.
        if (client.readyState !== WebSocket.OPEN) return;
        this.owners.set(client, user.sub);
        let set = this.sockets.get(user.sub);
        if (!set) this.sockets.set(user.sub, (set = new Set()));
        set.add(client);
        this.presence?.markUserConnected(user.sub, client);
        client.send(JSON.stringify({ kind: 'ready' }));
      })
      .catch((err: unknown) => {
        this.logger.warn(`Rejected direct-message socket: ${String(err)}`);
        client.close(1008, 'Unauthorized');
      });
  }

  handleDisconnect(client: WebSocket): void {
    const userId = this.owners.get(client);
    if (!userId) return;
    this.owners.delete(client);
    const set = this.sockets.get(userId);
    set?.delete(client);
    if (set?.size === 0) this.sockets.delete(userId);
    this.presence?.markUserDisconnected(userId, client);
  }

  /** Sends an event to every open tab of `userId`, on every instance. */
  notify(userId: string, event: UserEvent): void {
    this.deliver(userId, event);
    this.bus?.publishUserEvent(userId, event);
  }

  /** Number of this instance's open sockets for a user. For tests. */
  connectionCount(userId: string): number {
    return this.sockets.get(userId)?.size ?? 0;
  }

  private deliver(userId: string, event: UserEvent): void {
    const set = this.sockets.get(userId);
    if (!set) return;
    const frame = JSON.stringify(event);
    for (const socket of set) {
      if (socket.readyState === WebSocket.OPEN) socket.send(frame);
    }
  }
}
