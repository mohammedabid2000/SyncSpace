import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { RoomEvent } from './types.js';

export const ROOM_EVENTS_CHANNEL = 'syncspace:room-events';
export const USER_EVENTS_CHANNEL = 'syncspace:user-events';

interface Envelope {
  origin: string;
  roomId: string;
  event: RoomEvent;
}

export type RemoteRoomEventHandler = (roomId: string, event: RoomEvent) => void;

export interface UserEvent {
  kind: string;
  [key: string]: unknown;
}

interface UserEnvelope {
  origin: string;
  userId: string;
  event: UserEvent;
}

export type RemoteUserEventHandler = (userId: string, event: UserEvent) => void;

@Injectable()
export class RoomEventBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RoomEventBus.name);
  readonly instanceId = randomUUID();
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private readonly handlers: RemoteRoomEventHandler[] = [];
  private readonly userHandlers: RemoteUserEventHandler[] = [];

  get enabled(): boolean {
    return this.publisher !== null;
  }

  onRemoteEvent(handler: RemoteRoomEventHandler): void {
    this.handlers.push(handler);
  }

  onRemoteUserEvent(handler: RemoteUserEventHandler): void {
    this.userHandlers.push(handler);
  }

  onModuleInit(): void {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      this.logger.log('REDIS_URL is not set: room events stay on this instance');
      return;
    }

    this.publisher = new Redis(redisUrl, {
      enableOfflineQueue: false,
    });
    this.subscriber = new Redis(redisUrl);

    for (const [name, conn] of [
      ['publisher', this.publisher],
      ['subscriber', this.subscriber],
    ] as const) {
      conn.on('error', (err: Error) =>
        this.logger.error(`Redis ${name} error: ${err.message}`),
      );
    }

    this.subscriber.on('message', (channel: string, raw: string) => {
      if (channel === ROOM_EVENTS_CHANNEL) this.receive(raw);
      else if (channel === USER_EVENTS_CHANNEL) this.receiveUserEvent(raw);
    });
    this.subscriber.on('ready', () =>
      this.logger.log(`Relaying room events through Redis (instance ${this.instanceId})`),
    );

    this.subscriber.subscribe(ROOM_EVENTS_CHANNEL, USER_EVENTS_CHANNEL).catch((err: unknown) =>
      this.logger.error(`Failed to subscribe to the event channels: ${String(err)}`),
    );
  }

  async onModuleDestroy(): Promise<void> {
    const connections = [this.subscriber, this.publisher].filter(
      (conn): conn is Redis => conn !== null,
    );
    await Promise.all(
      connections.map((conn) => conn.quit().catch(() => conn.disconnect())),
    );
    this.publisher = null;
    this.subscriber = null;
  }

  publish(roomId: string, event: RoomEvent): void {
    if (!this.publisher) return;
    const envelope: Envelope = { origin: this.instanceId, roomId, event };
    this.publisher
      .publish(ROOM_EVENTS_CHANNEL, JSON.stringify(envelope))
      .catch((err: unknown) =>
        this.logger.warn(`Failed to publish "${event.kind}" for room ${roomId}: ${String(err)}`),
      );
  }

  publishUserEvent(userId: string, event: UserEvent): void {
    if (!this.publisher) return;
    const envelope: UserEnvelope = { origin: this.instanceId, userId, event };
    this.publisher
      .publish(USER_EVENTS_CHANNEL, JSON.stringify(envelope))
      .catch((err: unknown) =>
        this.logger.warn(`Failed to publish "${event.kind}" for user ${userId}: ${String(err)}`),
      );
  }

  async recordViewers(roomId: string, entries: string[]): Promise<void> {
    if (!this.publisher || entries.length === 0) return;
    const key = `syncspace:room-viewers:${roomId}`;
    const now = Date.now();
    const pipe = this.publisher.pipeline();
    pipe.zremrangebyscore(key, '-inf', now);
    for (const entry of entries) pipe.zadd(key, now + 30_000, entry);
    pipe.expire(key, 60);
    await pipe.exec();
  }

  async removeViewer(roomId: string, entry: string): Promise<void> {
    await this.publisher?.zrem(`syncspace:room-viewers:${roomId}`, entry);
  }

  async readViewers(roomId: string): Promise<string[]> {
    return await this.publisher?.zrangebyscore(`syncspace:room-viewers:${roomId}`, Date.now() + 1, '+inf') ?? [];
  }

  receive(raw: string): void {
    let envelope: Envelope;
    try {
      envelope = JSON.parse(raw) as Envelope;
    } catch {
      this.logger.warn('Ignoring a malformed message on the room events channel');
      return;
    }
    if (
      !envelope ||
      envelope.origin === this.instanceId ||
      typeof envelope.roomId !== 'string' ||
      !envelope.event ||
      typeof envelope.event.kind !== 'string'
    ) {
      return;
    }
    for (const handler of this.handlers) {
      try {
        handler(envelope.roomId, envelope.event);
      } catch (err) {
        this.logger.warn(`Room event handler failed: ${String(err)}`);
      }
    }
  }

  receiveUserEvent(raw: string): void {
    let envelope: UserEnvelope;
    try {
      envelope = JSON.parse(raw) as UserEnvelope;
    } catch {
      this.logger.warn('Ignoring a malformed message on the user events channel');
      return;
    }
    if (
      !envelope ||
      envelope.origin === this.instanceId ||
      typeof envelope.userId !== 'string' ||
      !envelope.event ||
      typeof envelope.event.kind !== 'string'
    ) {
      return;
    }
    for (const handler of this.userHandlers) {
      try {
        handler(envelope.userId, envelope.event);
      } catch (err) {
        this.logger.warn(`User event handler failed: ${String(err)}`);
      }
    }
  }
}
