import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  OnModuleInit,
} from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';
import { NekoService } from '../neko/neko.service.js';

const HTTP_PORT_START = 8180;
const LEGACY_HTTP_PORT_START = 8080;
const UDP_PORT_START = 55000;
const MAX_SESSIONS = 100;
const MAX_SESSION_ID = 2_147_483_647;

type Session = {
  id: number;
  status: string;
  containerId: string;
  httpPort: number;
  udpPort: number;
};

type CreatedSession = Session & {
  credentials: {
    ownerPassword: string;
    viewerPassword: string;
  };
};

@Injectable()
export class SessionsService implements OnModuleInit {
  private readonly sessions: Session[] = [];
  constructor(private readonly nekoService: NekoService) {}

  private readonly usedSlots = new Set<number>();
  private reserveSlot(): number {
    for (let slot = 0; slot < MAX_SESSIONS; slot++) {
      if (!this.usedSlots.has(slot)) {
        this.usedSlots.add(slot);
        return slot;
      }
    }
    throw new ServiceUnavailableException('No free Neko ports');
  }

  private generateSessionId(): number {
    for (let attempt = 0; attempt < 10; attempt++) {
      const id = randomInt(1, MAX_SESSION_ID + 1);
      if (!this.sessions.some((session) => session.id === id)) return id;
    }
    throw new ServiceUnavailableException('Could not allocate a session ID');
  }

  async list(): Promise<Session[]> {
    await this.removeStoppedSessions();
    return this.sessions;
  }

  async create(): Promise<CreatedSession> {
    await this.removeStoppedSessions();
    const ownerPassword = randomBytes(32).toString('hex');
    const viewerPassword = randomBytes(32).toString('hex');
    const sessionId = this.generateSessionId();
    const slot = this.reserveSlot();
    const httpPort = HTTP_PORT_START + slot;
    const udpPort = UDP_PORT_START + slot;
    let containerId: string;

    try {
      containerId = await this.nekoService.startLocal(
        httpPort,
        udpPort,
        sessionId,
        ownerPassword,
        viewerPassword,
      );
    } catch (error) {
      this.usedSlots.delete(slot);
      throw error;
    }

    const session: Session = {
      id: sessionId,
      status: 'created',
      containerId,
      httpPort,
      udpPort,
    };

    this.sessions.push(session);
    return {
      ...session,
      credentials: { ownerPassword, viewerPassword },
    };
  }

  async get(id: number): Promise<Session> {
    await this.removeStoppedSessions();
    for (const session of this.sessions) {
      if (session.id === id) return session;
    }
    throw new NotFoundException('Session not found');
  }
  async delete(id: number): Promise<void> {
    const session = this.sessions.find((item) => item.id === id);
    if (!session) throw new NotFoundException('Session not found');
    await this.nekoService.stopLocal(session.containerId);
    const index = this.sessions.findIndex((item) => item.id === id);
    if (index !== -1) {
      this.sessions.splice(index, 1);
      this.usedSlots.delete(session.httpPort - HTTP_PORT_START);
    }
  }

  // Restore running neko sessions and reserve their ports after Nest restarts
  async onModuleInit(): Promise<void> {
    const containers = await this.nekoService.listLocal();

    for (const container of containers) {
      const httpPort = Number(container.Labels['com.syncspace.http-port']);
      const udpPort = Number(container.Labels['com.syncspace.udp-port']);
      const slot = httpPort - HTTP_PORT_START;
      const legacySlot = httpPort - LEGACY_HTTP_PORT_START;
      const currentPort = Number.isInteger(slot) && slot >= 0 && slot < MAX_SESSIONS;
      const legacyPort = Number.isInteger(legacySlot) && legacySlot >= 0 && legacySlot < MAX_SESSIONS;

      if (
        (!currentPort || udpPort !== UDP_PORT_START + slot) &&
        (!legacyPort || udpPort !== UDP_PORT_START + legacySlot)
      ) {
        continue;
      }
      if (currentPort) this.usedSlots.add(slot);

      const id = Number(container.Labels['com.syncspace.session-id']);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      this.sessions.push({
        id,
        status: 'created',
        containerId: container.Id,
        httpPort,
        udpPort,
      });
    }
  }

  // remove sessions whose containers stopped; loop backward so splice does not skip entries
  private async removeStoppedSessions(): Promise<void> {
    const existingIds = new Set(this.sessions.map((session) => session.id));
    const containers = await this.nekoService.listLocal();
    const runningIds = new Set(containers.map((container) => container.Id));

    for (let i = this.sessions.length - 1; i >= 0; i--) {
      const session = this.sessions[i];
      if (!existingIds.has(session.id)) continue;
      if (!runningIds.has(session.containerId)) {
        this.usedSlots.delete(session.httpPort - HTTP_PORT_START);
        this.sessions.splice(i, 1);
      }
    }
  }
}
