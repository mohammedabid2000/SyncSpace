import { Injectable, Logger, Optional } from '@nestjs/common';
import { WebSocket } from 'ws';
import { Participant, RoomEvent, RoomRole } from './types.js';
import { RoomEventBus } from './room-event-bus.js';

@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);
  private readonly rooms = new Map<string, Map<WebSocket, Participant>>();
  private readonly socketToRoom = new Map<WebSocket, string>();

  /**
   * The roster here holds only this instance's sockets; the bus copies
   * broadcasts to the other instances so their sockets get them too.
   */
  constructor(@Optional() private readonly bus?: RoomEventBus) {
    bus?.onRemoteEvent((roomId, event) => this.applyRemoteEvent(roomId, event));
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

  /**
   * Sends an event to every socket in the room on every instance, except
   * excludeSocket (which is always local to this instance).
   */
  broadcast(roomId: string, event: RoomEvent, excludeSocket?: WebSocket): void {
    this.deliverLocally(roomId, event, excludeSocket);
    this.bus?.publish(roomId, event);
  }

  /** An event broadcast by another instance: mirror its state change, then deliver. */
  private applyRemoteEvent(roomId: string, event: RoomEvent): void {
    if (event.kind === 'role') {
      this.updateRole(roomId, event.name, event.role);
    }
    this.deliverLocally(roomId, event);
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

