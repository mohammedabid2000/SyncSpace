import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import type { AddressInfo } from 'net';

/** A caller the fake auth service will vouch for. */
export interface E2EUser {
  sub: string;
  username: string;
  email: string;
  globalRole: 'USER' | 'ADMIN';
}

export function e2eUser(
  sub: string,
  username: string,
  email: string,
  globalRole: 'USER' | 'ADMIN' = 'USER',
): E2EUser {
  return { sub, username, email, globalRole };
}

const ORCHESTRATOR_TOKEN = 'e2e-orchestrator-token';

/**
 * Stand-ins for the auth service and the orchestrator, served over real HTTP so
 * the backend runs its normal token verification (POST /internal/verify) and
 * session calls. Tokens are opaque strings issued by tokenFor(); anything else
 * is rejected exactly as the real auth service would reject it.
 */
export class FakeServices {
  private server: Server | null = null;
  private readonly tokens = new Map<string, E2EUser>();
  private tokenCounter = 0;
  // Session ids are unique in room_neko_sessions; start at a random offset so
  // reruns against the same database do not collide.
  private nextSessionId = 1_000_000 + Math.floor(Math.random() * 1_000_000_000);
  private readonly savedEnv: Record<string, string | undefined> = {};

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}`;

    this.setEnv('AUTH_SERVICE_URL', url);
    this.setEnv('ORCHESTRATOR_URL', url);
    this.setEnv('ORCHESTRATOR_API_TOKEN', ORCHESTRATOR_TOKEN);
  }

  async stop(): Promise<void> {
    for (const [key, value] of Object.entries(this.savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** An access token the fake auth service resolves to `user`. */
  tokenFor(user: E2EUser): string {
    const token = `e2e-token-${++this.tokenCounter}-${user.sub}`;
    this.tokens.set(token, user);
    return token;
  }

  /** Headers carrying a valid bearer token for `user`. */
  authHeader(user: E2EUser): { Authorization: string } {
    return { Authorization: `Bearer ${this.tokenFor(user)}` };
  }

  private setEnv(key: string, value: string): void {
    if (!(key in this.savedEnv)) this.savedEnv[key] = process.env[key];
    process.env[key] = value;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Drain the body; neither fake endpoint needs it.
    for await (const _chunk of req) {
      // discard
    }
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };

    if (req.method === 'POST' && req.url === '/internal/verify') {
      const header = req.headers['authorization'];
      const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : '';
      const user = this.tokens.get(token);
      if (!user) return send(401, { valid: false, error: 'invalid token' });
      return send(200, { valid: true, userId: user.sub, ...user });
    }

    if (req.url?.startsWith('/sessions')) {
      if (req.headers['x-orchestrator-token'] !== ORCHESTRATOR_TOKEN) return send(401);
      if (req.method === 'POST' && req.url === '/sessions') {
        const id = this.nextSessionId++;
        return send(201, {
          id,
          status: 'running',
          containerId: `e2e-container-${id}`,
          httpPort: 8080,
          udpPort: 55000,
          credentials: { ownerPassword: 'e2e-owner', viewerPassword: 'e2e-viewer' },
        });
      }
      if (req.method === 'DELETE' && /^\/sessions\/\d+$/.test(req.url)) {
        return send(204);
      }
    }

    send(404, { error: 'not found' });
  }
}
