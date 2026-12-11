import { ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHmac } from 'node:crypto';

interface NekoSession {
  id: string;
  profile: { name: string };
  state: { is_connected: boolean };
}

@Injectable()
export class NekoControlClient {
  private async request(sessionId: number, route: string, init: RequestInit = {}) {
    const key = process.env.ORCHESTRATOR_API_TOKEN;
    if (!key) throw new ServiceUnavailableException('Neko control is unavailable.');
    const token = createHmac('sha256', key).update(`neko-control:${sessionId}`).digest('hex');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    try {
      return await fetch(`http://syncspace-neko-${sessionId}:8080/neko/${sessionId}/api${route}`, {
        ...init, headers, signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new ServiceUnavailableException('The virtual browser is still starting or unavailable.');
    }
  }

  private async sessions(sessionId: number): Promise<NekoSession[] | null> {
    const response = await this.request(sessionId, '/sessions');
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new ServiceUnavailableException('Could not load virtual browser sessions.');
    return (await response.json()) as NekoSession[];
  }

  async login(sessionId: number, username: string, password: string): Promise<string | null> {
    if (await this.sessions(sessionId) === null) return null;
    const response = await this.request(sessionId, '/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!response.ok) throw new ServiceUnavailableException('Could not sign in to the virtual browser.');
    const { token } = (await response.json()) as { token?: string };
    if (!token) throw new ServiceUnavailableException('The virtual browser did not return a session token.');
    return token;
  }

  async give(sessionId: number, username: string, onlyIfVacant: boolean) {
    const sessions = await this.sessions(sessionId);
    if (!sessions) throw new ConflictException('Start a new room to use browser handoff controls.');
    const viewer = sessions.find(({ profile, state }) => profile.name === username && state.is_connected);
    if (!viewer) throw new ConflictException('Wait for this person to connect to the virtual browser.');
    if (onlyIfVacant) {
      const status = await this.request(sessionId, '/room/control');
      if (!status.ok) throw new ServiceUnavailableException('Could not check who controls the browser.');
      if ((await status.json() as { has_host: boolean }).has_host) return false;
    }
    const response = await this.request(sessionId, `/room/control/give/${encodeURIComponent(viewer.id)}`, { method: 'POST' });
    if (!response.ok) throw new ConflictException('Could not transfer browser control. Try again.');
    return true;
  }

  async disconnect(sessionId: number, username: string) {
    const sessions = await this.sessions(sessionId);
    await Promise.all((sessions ?? []).filter(({ profile }) => profile.name === username).map(async (session) => {
      const response = await this.request(sessionId, `/sessions/${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) {
        throw new ServiceUnavailableException('Could not revoke the virtual browser session.');
      }
    }));
  }
}
