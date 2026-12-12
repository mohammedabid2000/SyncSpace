import { Injectable, Logger, Optional, OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { WebSocket } from 'ws';
import { Participant, RoomEvent, RoomRole } from './types.js';
import { RoomEventBus } from './room-event-bus.js';

@Injectable()
export class PresenceService implements OnModuleDestroy {
  private readonly viewerEntries = new Map<WebSocket, string>();
  private readonly viewerRefresh = setInterval(() => {
    for (const [roomId, sockets] of this.rooms) {
      const entries = [...sockets.keys()].flatMap((socket) => {
        const entry = this.viewerEntries.get(socket);
        return entry && socket.readyState === WebSocket.OPEN ? [entry] : [];
      });
      this.saveViewers(roomId, entries);
    }
  }, 10_000).unref();

  onModuleDestroy(): void {
    clearInterval(this.viewerRefresh);
  }

  private saveViewers(roomId: string, entries: string[]): void {
    void this.bus?.recordViewers(roomId, entries).catch(() => {
      this.logger.warn('Could not refresh shared room presence');
    });
  }

  async viewers(roomId: string): Promise<{ userId: string; name: string }[]> {
    const remote = await this.bus?.readViewers(roomId).catch(() => []) ?? [];
    const viewers = new Map<string, { userId: string; name: string }>();
    for (const entry of remote) {
      const { userId, name } = JSON.parse(entry) as { userId: string; name: string };
      viewers.set(userId, { userId, name });
    }
    for (const [socket, participant] of this.rooms.get(roomId) ?? []) {
      if (participant.userId && socket.readyState === WebSocket.OPEN) {
        viewers.set(participant.userId, { userId: participant.userId, name: participant.name });
      }
    }
    return [...viewers.values()];
  }

  private readonly logger = new Logger(PresenceService.name);
  private readonly rooms = new Map<string, Map<WebSocket, Participant>>();
  private readonly socketToRoom = new Map<WebSocket, string>();

  /**
   * The roster here holds only this instance's sockets; the bus copies
   * broadcasts to the other instances so their sockets get them too.
   */
  constructor(@Optional() private readonly bus?: RoomEventBus) {
    bus?.onRemoteEvent((roomId, event) => this.applyRemoteEvent(roomId, event));
    bus?.onRemoteUserEvent((userId, event) => {
      if (event.kind === 'profile-updated' && typeof event.username === 'string') {
        const photo =
          event.avatar === null
            ? null
            : typeof event.avatar === 'string'
              ? event.avatar
              : undefined;
        this.updateParticipantProfile(userId, event.username, photo);
      }
    });
  }

  /** True when other backend instances may hold participants of a room. */
  get isDistributed(): boolean {
    return this.bus?.enabled ?? false;
  }

  addParticipant(
    roomId: string,
    socket: WebSocket,
    participant: Participant,
  ): Participant[] {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Map<WebSocket, Participant>();
      this.rooms.set(roomId, room);
    }

    if (participant.userId && !this.viewerEntries.has(socket)) {
      const entry = JSON.stringify({ socketId: randomUUID(), userId: participant.userId, name: participant.name });
      this.viewerEntries.set(socket, entry);
      this.saveViewers(roomId, [entry]);
    }
    room.set(socket, participant);
    this.socketToRoom.set(socket, roomId);

    this.logger.debug(
      `Participant "${participant.name}" joined room ${roomId}. Active count: ${room.size}`,
    );

    return Array.from(room.values());
  }

  removeParticipant(
    socket: WebSocket,
  ): { roomId: string; participant: Participant } | null {
    const roomId = this.socketToRoom.get(socket);
    if (!roomId) {
      return null;
    }

    const room = this.rooms.get(roomId);
    if (!room) {
      this.socketToRoom.delete(socket);
      return null;
    }

    const participant = room.get(socket);
    const entry = this.viewerEntries.get(socket);
    if (entry) {
      this.viewerEntries.delete(socket);
      void this.bus?.removeViewer(roomId, entry).catch(() => {
        this.logger.warn('Could not remove shared room presence');
      });
    }
    room.delete(socket);
    this.socketToRoom.delete(socket);

    if (room.size === 0) {
      this.rooms.delete(roomId);
    }

    if (participant) {
      this.logger.debug(
        `Participant "${participant.name}" left room ${roomId}. Active count: ${room.size}`,
      );
      return { roomId, participant };
    }

    return null;
  }

  getParticipants(roomId: string): Participant[] {
    const room = this.rooms.get(roomId);
    return room ? Array.from(room.values()) : [];
  }

  getParticipantBySocket(roomId: string, socket: WebSocket): Participant | null {
    return this.rooms.get(roomId)?.get(socket) ?? null;
  }

  getSockets(roomId: string, excludeSocket?: WebSocket): WebSocket[] {
    const room = this.rooms.get(roomId);
    if (!room) return [];

    const sockets: WebSocket[] = [];
    for (const socket of room.keys()) {
      if (socket !== excludeSocket && socket.readyState === WebSocket.OPEN) {
        sockets.push(socket);
      }
    }
    return sockets;
  }

  updateRole(
    roomId: string,
    name: string,
    role: RoomRole,
  ): Participant | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;

    for (const [socket, participant] of room.entries()) {
      if (participant.name === name) {
        participant.role = role;
        room.set(socket, participant);
        return participant;
      }
    }
    return null;
  }

  updateParticipantProfile(userId: string, name: string, photo?: string | null): void {
    for (const [roomId, room] of this.rooms.entries()) {
      let changed = false;
      const updatedEntries: string[] = [];
      for (const [socket, participant] of room.entries()) {
        if (participant.userId !== userId) continue;
        participant.name = name;
        if (photo !== undefined) {
          participant.photo = photo ?? undefined;
        }
        room.set(socket, participant);
        changed = true;

        const oldEntry = this.viewerEntries.get(socket);
        if (oldEntry) {
          const parsed = JSON.parse(oldEntry) as { socketId: string };
          const newEntry = JSON.stringify({ socketId: parsed.socketId, userId, name });
          this.viewerEntries.set(socket, newEntry);
          void this.bus?.removeViewer(roomId, oldEntry).catch(() => {
            this.logger.warn('Could not update shared room presence');
          });
          if (socket.readyState === WebSocket.OPEN) {
            updatedEntries.push(newEntry);
          }
        }
      }
      if (updatedEntries.length > 0) {
        this.saveViewers(roomId, updatedEntries);
      }
      if (changed) {
        this.broadcast(roomId, {
          kind: 'profile-updated',
          userId,
          name,
          ...(photo !== undefined ? { photo } : {}),
        });
      }
    }
  }

  /**
   * Sends an event to every socket in the room on every instance, except
   * excludeSocket (which is always local to this instance).
   */
  broadcast(roomId: string, event: RoomEvent, excludeSocket?: WebSocket): void {
    this.deliverLocally(roomId, event, excludeSocket);
    this.closeForEvent(roomId, event);
    this.bus?.publish(roomId, event);
  }

  /** An event broadcast by another instance: mirror its state change, then deliver. */
  private applyRemoteEvent(roomId: string, event: RoomEvent): void {
    if (event.kind === 'role') {
      this.updateRole(roomId, event.name, event.role);
    } else if (event.kind === 'profile-updated') {
      const room = this.rooms.get(roomId);
      if (room) {
        for (const [socket, participant] of room.entries()) {
          if (participant.userId === event.userId) {
            participant.name = event.name;
            if (event.photo !== undefined) {
              participant.photo = event.photo ?? undefined;
            }
            room.set(socket, participant);
          }
        }
      }
    }
    this.deliverLocally(roomId, event);
    this.closeForEvent(roomId, event);
  }

  private closeForEvent(roomId: string, event: RoomEvent): void {
    if (event.kind === 'room-closed') {
      for (const socket of this.getSockets(roomId)) socket.close(4004, 'Room closed');
    } else if (event.kind === 'member-kicked') {
      for (const [socket, member] of this.rooms.get(roomId) ?? []) {
        if (member.userId === event.userId && socket.readyState === WebSocket.OPEN) {
          socket.close(4003, 'Removed from room');
        }
      }
    }
  }

  private deliverLocally(roomId: string, event: RoomEvent, excludeSocket?: WebSocket): void {
    const sockets = this.getSockets(roomId, excludeSocket);
    if (sockets.length === 0) return;

    const payload = JSON.stringify(event);
    for (const socket of sockets) {
      try {
        socket.send(payload);
      } catch (err) {
        this.logger.warn(`Failed to send event to socket: ${String(err)}`);
      }
    }
  }

  /** userId -> that user's open app-wide sockets (the direct-message socket every signed-in page keeps). */
  private readonly onlineUsers = new Map<string, Set<WebSocket>>();

  markUserConnected(userId: string, socket: WebSocket): void {
    let set = this.onlineUsers.get(userId);
    if (!set) this.onlineUsers.set(userId, (set = new Set()));
    set.add(socket);
  }

  markUserDisconnected(userId: string, socket: WebSocket): void {
    const set = this.onlineUsers.get(userId);
    set?.delete(socket);
    if (set?.size === 0) this.onlineUsers.delete(userId);
  }

  /** True when the user has the app open anywhere, in a room or not. */
  isUserIdOnline(userId: string): boolean {
    for (const socket of this.onlineUsers.get(userId) ?? []) {
      if (socket.readyState === WebSocket.OPEN) return true;
    }
    for (const room of this.rooms.values()) {
      for (const [socket, participant] of room) {
        if (participant.userId === userId && socket.readyState === WebSocket.OPEN) return true;
      }
    }
    return false;
  }

  getOnlineUsernames(): Set<string> {
    const online = new Set<string>();
    for (const room of this.rooms.values()) {
      for (const [socket, participant] of room.entries()) {
        if (socket.readyState === WebSocket.OPEN && participant.name) {
          online.add(participant.name.toLowerCase());
        }
      }
    }
    return online;
  }

  isUserOnline(username: string): boolean {
    if (!username) return false;
    const lower = username.toLowerCase();
    for (const room of this.rooms.values()) {
      for (const [socket, participant] of room.entries()) {
        if (
          socket.readyState === WebSocket.OPEN &&
          participant.name &&
          participant.name.toLowerCase() === lower
        ) {
          return true;
        }
      }
    }
    return false;
  }
}

