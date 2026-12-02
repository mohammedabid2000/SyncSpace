import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrchestratorClient } from './orchestrator.client.js';

describe('OrchestratorClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('creates a session with the internal token', async () => {
    vi.stubEnv('ORCHESTRATOR_API_TOKEN', 'test-token');
    vi.stubEnv('ORCHESTRATOR_URL', 'http://orchestrator:3100');

    const session = {
      id: 1,
      status: 'created',
      containerId: 'container-1',
      httpPort: 8180,
      udpPort: 55000,
      credentials: {
        ownerPassword: 'owner-secret',
        viewerPassword: 'viewer-secret',
      },
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => session,
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await new OrchestratorClient().createSession();

    expect(fetchMock).toHaveBeenCalledWith(
      'http://orchestrator:3100/sessions',
      {
        method: 'POST',
        headers: { 'x-orchestrator-token': 'test-token' },
      },
    );

    expect(result).toEqual(session);
  });

  it('deletes the requested session with the internal token', async () => {
    vi.stubEnv('ORCHESTRATOR_API_TOKEN', 'test-token');
    vi.stubEnv('ORCHESTRATOR_URL', 'http://orchestrator:3100');

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', fetchMock);

    await new OrchestratorClient().deleteSession(7);

    expect(fetchMock).toHaveBeenCalledWith(
      'http://orchestrator:3100/sessions/7',
      {
        method: 'DELETE',
        headers: { 'x-orchestrator-token': 'test-token' },
      },
    );
  });
});
