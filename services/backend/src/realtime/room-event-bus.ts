import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { RoomEvent } from './types.js';

/** One channel carries every room's events; the room id is in the envelope. */
export const ROOM_EVENTS_CHANNEL = 'syncspace:room-events';

interface Envelope {
  /** Instance that published it; that instance has already delivered it. */
  origin: string;
  roomId: string;
  event: RoomEvent;
}

export type RemoteRoomEventHandler = (roomId: string, event: RoomEvent) => void;

/**
 * Copies room events between backend instances over Redis pub/sub, so a
 * broadcast reaches sockets connected to any instance.
 *
 * With REDIS_URL unset it does nothing and every instance stays on its own,
 * which is all a single instance (or a unit test) needs.
 */
@Injectable()
export class RoomEventBus implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RoomEventBus.name);
  readonly instanceId = randomUUID();
  private publisher: Redis | null = null;
  private subscriber: Redis | null = null;
  private readonly handlers: RemoteRoomEventHandler[] = [];

  get enabled(): boolean {
    return this.publisher !== null;
  }

  /** Called for every event published by another instance. */
  onRemoteEvent(handler: RemoteRoomEventHandler): void {
    this.handlers.push(handler);
  }

  onModuleInit(): void {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) {
      this.logger.log('REDIS_URL is not set: room events stay on this instance');
      return;
    }

    // A connection in subscriber mode can't publish, so there are two. Both
    // connect in the background and ioredis keeps retrying, so the backend
    // starts (single-instance) even while Redis is down.
    this.publisher = new Redis(redisUrl, {
      // While disconnected, fail a publish at once instead of queueing it.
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
    });
    this.subscriber.on('ready', () =>
      this.logger.log(`Relaying room events through Redis (instance ${this.instanceId})`),
    );

    // Queued until the first connection; ioredis subscribes again by itself
    // after every reconnect.
    this.subscriber.subscribe(ROOM_EVENTS_CHANNEL).catch((err: unknown) =>
      this.logger.error(`Failed to subscribe to ${ROOM_EVENTS_CHANNEL}: ${String(err)}`),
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

  /**
   * Sends an event to the other instances. Local sockets are not served from
   * here: the caller has already delivered it to them.
   */
  publish(roomId: string, event: RoomEvent): void {
    if (!this.publisher) return;
    const envelope: Envelope = { origin: this.instanceId, roomId, event };
    this.publisher
      .publish(ROOM_EVENTS_CHANNEL, JSON.stringify(envelope))
      .catch((err: unknown) =>
        this.logger.warn(`Failed to publish "${event.kind}" for room ${roomId}: ${String(err)}`),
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

  /** Parses an incoming message and hands it to the handlers. Public for tests. */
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
}
