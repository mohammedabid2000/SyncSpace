import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type CreatedSession = {
  id: number;
  status: string;
  containerId: string;
  httpPort: number;
  udpPort: number;
  credentials: {
    ownerPassword: string;
    viewerPassword: string;
  };
};

@Injectable()
export class OrchestratorClient {
  async createSession(): Promise<CreatedSession> {
    const token = process.env.ORCHESTRATOR_API_TOKEN;
    if (!token) {
      throw new ServiceUnavailableException('Orchestrator token is not configured');
    }

    const baseUrl = process.env.ORCHESTRATOR_URL ?? 'http://orchestrator:3100';
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/sessions`, {
        method: 'POST',
        headers: { 'x-orchestrator-token': token },
      });
    } catch {
      throw new ServiceUnavailableException('Orchestrator is unavailable');
    }

    if (!response.ok) {
      throw new ServiceUnavailableException(
        `Orchestrator could not create a session (HTTP ${response.status})`,
      );
    }

    return (await response.json()) as CreatedSession;
  }

  async deleteSession(id: number): Promise<void> {
    const token = process.env.ORCHESTRATOR_API_TOKEN;
    if (!token) {
      throw new ServiceUnavailableException('Orchestrator token is not configured');
    }
    const baseUrl = process.env.ORCHESTRATOR_URL ?? 'http://orchestrator:3100';
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/sessions/${id}`, {
        method: 'DELETE',
        headers: { 'x-orchestrator-token': token },
      });
    } catch {
      throw new ServiceUnavailableException('Orchestrator is unavailable');
    }

    if (response.status === 404) {
      return;
    }

    if (!response.ok) {
      throw new ServiceUnavailableException(
        `Orchestrator could not delete a session. (HTTP ${response.status})`,
      );
    }
  }
}
