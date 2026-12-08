import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { RoomWsAdapter } from '../src/realtime/ws.adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WebSocket } from 'ws';
import type { Server } from 'http';
import { FakeServices, e2eUser } from './fake-services.js';

// The backend verifies every token with the auth service; these tests run a
// fake one (and a fake orchestrator) instead of any auth bypass.
const fake = new FakeServices();
const auth = fake.authHeader.bind(fake);

const admin = e2eUser('99999999-9999-4999-8999-999999999999', 'e2e_admin', 'admin@e2e.test', 'ADMIN');
const viewer = e2eUser('88888888-8888-4888-8888-888888888888', 'e2e_viewer', 'viewer@e2e.test');

beforeAll(() => fake.start());
afterAll(() => fake.stop());

describe('App & Rooms (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useWebSocketAdapter(new RoomWsAdapter(app));
    await app.listen(0);
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('the backend alive');
  });

  it('/health/db (GET)', () => {
    return request(app.getHttpServer())
      .get('/health/db')
      .expect(200)
      .expect({ status: 'ok', database: 'connected' });
  });

  it('/users (POST & GET) - programmatic create and findMany', async () => {
    const uniqueSuffix = Date.now();
    const newUser = {
      username: `test_${uniqueSuffix}`,
      email: `test_${uniqueSuffix}@example.com`,
      displayName: 'Prisma Test User',
    };

    const postRes = await request(app.getHttpServer())
      .post('/users')
      .set(auth(admin))
      .send(newUser)
      .expect(201);

    expect(postRes.body).toHaveProperty('id');
    expect(postRes.body.username).toBe(newUser.username);
    expect(postRes.body.email).toBe(newUser.email);

    const getRes = await request(app.getHttpServer())
      .get('/users')
      .set(auth(viewer))
      .expect(200);

    expect(Array.isArray(getRes.body)).toBe(true);
    const found = getRes.body.find((u: { username: string }) => u.username === newUser.username);
    expect(found).toBeDefined();
    expect(found.id).toBe(postRes.body.id);
    // A normal user must not see other users' emails.
    expect(found).not.toHaveProperty('email');
  });

  it('/users (POST) - rejects invalid DTO payload with 400', async () => {
    const invalidUser = {
      username: 'ab', // < 3 chars
      email: 'invalid-email-format',
      extraField: 'not-allowed', // forbidden non-whitelisted
    };

    const res = await request(app.getHttpServer())
      .post('/users')
      .set(auth(admin))
      .send(invalidUser)
      .expect(400);

    expect(Array.isArray(res.body.message)).toBe(true);
  });

  it('/users/:id (GET) - rejects non-UUID parameter with 400', async () => {
    await request(app.getHttpServer())
      .get('/users/123-not-a-uuid')
      .set(auth(viewer))
      .expect(400);
  });

  it('/users/:id (PATCH) - validates and updates user with UpdateUserDto', async () => {
    const uniqueSuffix = Date.now();
    const created = await request(app.getHttpServer())
      .post('/users')
      .set(auth(admin))
      .send({
        username: `update_${uniqueSuffix}`,
        email: `update_${uniqueSuffix}@example.com`,
        displayName: 'Original Name',
      })
      .expect(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/users/${created.body.id}`)
      .set(auth(admin))
      .send({ displayName: 'Updated Name' })
      .expect(200);

    expect(updateRes.body.displayName).toBe('Updated Name');
  });

  describe('authentication', () => {
    it('rejects a request without a token', async () => {
      await request(app.getHttpServer()).get('/users').expect(401);
    });

    it('rejects a token the auth service does not recognise', async () => {
      await request(app.getHttpServer())
        .get('/users')
        .set('Authorization', 'Bearer forged-token')
        .expect(401);
    });

    it('ignores x-mock-* headers: there is no mock login', async () => {
      await request(app.getHttpServer())
        .get('/users')
        .set('x-mock-user-id', admin.sub)
        .set('x-mock-role', 'ADMIN')
        .expect(401);
    });

    it('creates the caller profile on the first authenticated request', async () => {
      const prisma = app.get(PrismaService);
      const newcomer = e2eUser(
        '66666666-6666-4666-8666-666666666666',
        `e2e_newcomer_${Date.now()}`,
        `newcomer_${Date.now()}@e2e.test`,
      );
      await prisma.user.deleteMany({ where: { id: newcomer.sub } });

      const res = await request(app.getHttpServer())
        .get(`/users/${newcomer.sub}`)
        .set(auth(newcomer))
        .expect(200);

      expect(res.body).toMatchObject({ id: newcomer.sub, username: newcomer.username, email: newcomer.email });
    });
  });

  describe('/rooms (Phase 4 RBAC & Access Control)', () => {
    const ownerId = '11111111-1111-1111-1111-111111111111';
    const owner = e2eUser(ownerId, 'e2e_owner', 'owner@e2e.test');
    const member = e2eUser('22222222-2222-2222-2222-222222222222', 'e2e_member', 'member@e2e.test');
    const outsider = e2eUser('33333333-3333-3333-3333-333333333333', 'e2e_outsider', 'outsider@e2e.test');

    it('creates a room and assigns OWNER role to creator', async () => {
      const res = await request(app.getHttpServer())
        .post('/rooms')
        .set(auth(owner))
        .send({
          name: 'Watch Party',
          description: 'Streaming movies',
          isPrivate: false,
        })
        .expect(201);

      expect(res.body).toHaveProperty('id');
      expect(res.body.name).toBe('Watch Party');
      expect(res.body.members).toHaveLength(1);
      expect(res.body.members[0].role).toBe('OWNER');
      expect(res.body.members[0].userId).toBe(ownerId);
    });

    it('enforces private room gating with 403 Forbidden for non-members', async () => {
      // Create private room as owner
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(auth(owner))
        .send({
          name: 'Secret Strategy Room',
          isPrivate: true,
        })
        .expect(201);

      const roomId = created.body.id;

      // Owner can access
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set(auth(owner))
        .expect(200);

      // Outsider is blocked
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set(auth(outsider))
        .expect(403);
    });

    it('allows joining public rooms and enforces OWNER-only updates', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(auth(owner))
        .send({
          name: 'Open Lounge',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      // Member joins public room
      await request(app.getHttpServer())
        .post(`/rooms/${roomId}/join`)
        .set(auth(member))
        .expect(201);

      // Member cannot update room (only OWNER)
      await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set(auth(member))
        .send({ name: 'Hacked Name' })
        .expect(403);

      // Owner can update room
      const updated = await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set(auth(owner))
        .send({ name: 'Renamed Lounge' })
        .expect(200);

      expect(updated.body.name).toBe('Renamed Lounge');

      // Member cannot delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set(auth(member))
        .expect(403);

      // Owner can delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set(auth(owner))
        .expect(200);
    });

    it('fetches room chat history via GET /rooms/:id/messages', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(auth(owner))
        .send({
          name: 'Chat Room',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      const res = await request(app.getHttpServer())
        .get(`/rooms/${roomId}/messages`)
        .set(auth(owner))
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('Real-Time WebSocket Gateway (Phase 6)', () => {
    it('manages real-time presence and chat broadcasting over WebSocket', async () => {
      const address = (app.getHttpServer() as unknown as Server).address();

      const port = typeof address === 'object' && address ? address.port : 3000;
      // The gateway no longer creates rooms on the fly: make one first.
      const alice = e2eUser('44444444-4444-4444-8444-444444444444', 'e2e_alice', 'alice@e2e.test');
      const bob = e2eUser('55555555-5555-4555-8555-555555555555', 'e2e_bob', 'bob@e2e.test');
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(auth(alice))
        .send({ name: 'WS Test Room', isPrivate: false })
        .expect(201);
      const roomId = created.body.id;

      const wsUrl = `ws://127.0.0.1:${port}/rooms/${roomId}`;

      // Connect Client 1 (the room owner)
      const client1 = new WebSocket(wsUrl, { headers: auth(alice) });
      const c1Events: any[] = [];
      client1.on('message', (data) => {
        c1Events.push(JSON.parse(data.toString()));
      });

      await new Promise<void>((resolve, reject) => {
        client1.on('open', () => resolve());
        client1.on('error', (err) => reject(err));
      });

      // Client 1 sends join
      client1.send(
        JSON.stringify({
          kind: 'join',
          participant: { name: 'Alice', online: true, role: 'host' },
        }),
      );

      // Wait for presence event on Client 1
      await new Promise<void>((resolve) => {
        const interval = setInterval(() => {
          if (c1Events.some((e) => e.kind === 'presence')) {
            clearInterval(interval);
            resolve();
          }
        }, 20);
      });

      const presenceEvent = c1Events.find((e) => e.kind === 'presence');
      expect(presenceEvent.participants).toHaveLength(1);
      expect(presenceEvent.participants[0].role).toBe('host');

      // Connect Client 2
      const client2 = new WebSocket(wsUrl, { headers: auth(bob) });
      const c2Events: any[] = [];
      client2.on('message', (data) => {
        c2Events.push(JSON.parse(data.toString()));
      });

      await new Promise<void>((resolve, reject) => {
        client2.on('open', () => resolve());
        client2.on('error', (err) => reject(err));
      });

      // Client 2 sends join
      client2.send(
        JSON.stringify({
          kind: 'join',
          participant: { name: 'Bob', online: true, role: 'spectator' },
        }),
      );

      // Wait for Client 1 to receive Bob's join event
      await new Promise<void>((resolve) => {
        const interval = setInterval(() => {
          if (c1Events.some((e) => e.kind === 'join')) {
            clearInterval(interval);
            resolve();
          }
        }, 20);
      });

      // Send chat from Client 1
      const uniqueMsgId = `msg-${Date.now()}`;
      client1.send(
        JSON.stringify({
          kind: 'chat',
          message: {
            id: uniqueMsgId,
            author: 'Alice',
            text: 'Hello from Client 1!',
            sentAt: Date.now(),
          },
        }),
      );

      // Wait for Client 2 to receive the chat message
      await new Promise<void>((resolve) => {
        const interval = setInterval(() => {
          if (c2Events.some((e) => e.kind === 'chat' && e.message.id === uniqueMsgId)) {
            clearInterval(interval);
            resolve();
          }
        }, 20);
      });

      const receivedChat = c2Events.find(
        (e) => e.kind === 'chat' && e.message.id === uniqueMsgId,
      );
      expect(receivedChat.message.text).toBe('Hello from Client 1!');
      expect(receivedChat.message.status).toBe('sent');

      client1.close();
      client2.close();
    });
  });

  describe('/friends (Phase 7 Friendships & Social)', () => {
    const userA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const userB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    // Same username/email as the rows created below, as auth.users would carry.
    const tokenA = e2eUser(userA, 'user_a_friend', 'user_a@syncspace.local');
    const tokenB = e2eUser(userB, 'user_b_friend', 'user_b@syncspace.local');

    beforeEach(async () => {
      // Ensure User A and User B exist in database
      const prisma = app.get(PrismaService);
      await prisma.friendship.deleteMany({
        where: {
          OR: [
            { requesterId: userA },
            { addresseeId: userA },
            { requesterId: userB },
            { addresseeId: userB },
          ],
        },
      });
      await prisma.user.deleteMany({
        where: {
          OR: [
            { id: userA },
            { id: userB },
            { username: 'user_a_friend' },
            { username: 'user_b_friend' },
            { email: 'user_a@syncspace.local' },
            { email: 'user_b@syncspace.local' },
          ],
        },
      });
      await prisma.user.create({
        data: {
          id: userA,
          username: 'user_a_friend',
          email: 'user_a@syncspace.local',
          displayName: 'User A',
        },
      });
      await prisma.user.create({
        data: {
          id: userB,
          username: 'user_b_friend',
          email: 'user_b@syncspace.local',
          displayName: 'User B',
        },
      });
    });

    it('completes the full friendship lifecycle: request, accept, view, and unfriend', async () => {
      // 1. User A sends request to User B
      const requestRes = await request(app.getHttpServer())
        .post('/friends/request')
        .set(auth(tokenA))
        .send({ targetUserId: userB });

      if (requestRes.status !== 201) {
        console.error('Request failed with body:', requestRes.body);
      }
      expect(requestRes.status).toBe(201);


      const friendshipId = requestRes.body.id;
      expect(friendshipId).toBeDefined();

      // 2. User B checks pending requests
      const bRequests = await request(app.getHttpServer())
        .get('/friends/requests')
        .set(auth(tokenB))
        .expect(200);

      expect(bRequests.body.incoming).toHaveLength(1);
      expect(bRequests.body.incoming[0].id).toBe(friendshipId);

      // 3. User A cannot self-accept
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set(auth(tokenA))
        .expect(403);

      // 4. User B accepts
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set(auth(tokenB))
        .expect(200);

      // 5. Both users see each other on /friends
      const aFriends = await request(app.getHttpServer())
        .get('/friends')
        .set(auth(tokenA))
        .expect(200);

      expect(aFriends.body).toHaveLength(1);
      expect(aFriends.body[0].user.id).toBe(userB);

      const bFriends = await request(app.getHttpServer())
        .get('/friends')
        .set(auth(tokenB))
        .expect(200);

      expect(bFriends.body).toHaveLength(1);
      expect(bFriends.body[0].user.id).toBe(userA);

      // 6. User search
      const searchRes = await request(app.getHttpServer())
        .get('/friends/search?q=user_b_friend')
        .set(auth(tokenA))
        .expect(200);

      expect(searchRes.body).toHaveLength(1);
      expect(searchRes.body[0].username).toBe('user_b_friend');


      // 7. Unfriend
      await request(app.getHttpServer())
        .delete(`/friends/${friendshipId}`)
        .set(auth(tokenA))
        .expect(200);

      const aFriendsAfter = await request(app.getHttpServer())
        .get('/friends')
        .set(auth(tokenA))
        .expect(200);

      expect(aFriendsAfter.body).toHaveLength(0);
    });
  });

  describe('/direct-messages (send and read)', () => {
    const userC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const userD = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const userE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const tokenC = e2eUser(userC, 'dm_carol', 'dm_carol@syncspace.local');
    const tokenD = e2eUser(userD, 'dm_dave', 'dm_dave@syncspace.local');
    const tokenE = e2eUser(userE, 'dm_erin', 'dm_erin@syncspace.local');

    beforeEach(async () => {
      const prisma = app.get(PrismaService);
      const people = [tokenC, tokenD, tokenE];
      // Cascades remove their friendships and direct messages.
      await prisma.user.deleteMany({
        where: {
          OR: people.flatMap((p) => [{ id: p.sub }, { username: p.username }, { email: p.email }]),
        },
      });
      await prisma.user.createMany({
        data: people.map((p) => ({ id: p.sub, username: p.username, email: p.email })),
      });
      await prisma.friendship.create({
        data: { requesterId: userC, addresseeId: userD, status: 'ACCEPTED' },
      });
    });

    it('lets friends send and read messages, with unread counts and read receipts', async () => {
      const server = app.getHttpServer();

      const sent = await request(server)
        .post('/direct-messages/dm_dave')
        .set(auth(tokenC))
        .send({ content: '  hi dave  ' })
        .expect(201);
      expect(sent.body).toMatchObject({ text: 'hi dave', mine: true, readAt: null });

      await request(server)
        .post('/direct-messages/dm_dave')
        .set(auth(tokenC))
        .send({ content: 'are you there?' })
        .expect(201);

      // Dave sees one conversation with two unread messages.
      const inbox = await request(server).get('/direct-messages').set(auth(tokenD)).expect(200);
      expect(inbox.body).toHaveLength(1);
      expect(inbox.body[0]).toMatchObject({
        user: { username: 'dm_carol' },
        unread: 2,
        lastMessage: { text: 'are you there?', mine: false },
      });

      // Reading the thread returns messages oldest first and marks them read.
      const thread = await request(server).get('/direct-messages/dm_carol').set(auth(tokenD)).expect(200);
      expect(thread.body.hasMore).toBe(false);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(['hi dave', 'are you there?']);

      const inboxAfter = await request(server).get('/direct-messages').set(auth(tokenD)).expect(200);
      expect(inboxAfter.body[0].unread).toBe(0);

      // Carol now sees her messages as read.
      const carolView = await request(server).get('/direct-messages/dm_dave').set(auth(tokenC)).expect(200);
      expect(carolView.body.messages.every((m: { readAt: number | null }) => m.readAt !== null)).toBe(true);

      // Paging back from the newest message returns the older one.
      const newest = carolView.body.messages[1].id;
      const older = await request(server)
        .get(`/direct-messages/dm_dave?before=${newest}&limit=5`)
        .set(auth(tokenC))
        .expect(200);
      expect(older.body.messages.map((m: { text: string }) => m.text)).toEqual(['hi dave']);
    });

    it('pushes new messages and read receipts over the direct-message socket', async () => {
      const server = app.getHttpServer();
      const address = (server as unknown as Server).address();
      const port = typeof address === 'object' && address ? address.port : 3000;

      const connect = async (user: typeof tokenC) => {
        const events: any[] = [];
        const socket = new WebSocket(`ws://127.0.0.1:${port}/direct-messages?token=${fake.tokenFor(user)}`);
        socket.on('message', (data) => events.push(JSON.parse(data.toString())));
        await new Promise<void>((resolve, reject) => {
          socket.on('error', reject);
          const timer = setInterval(() => {
            if (events.some((e) => e.kind === 'ready')) {
              clearInterval(timer);
              resolve();
            }
          }, 10);
        });
        return { socket, events };
      };
      const waitFor = (events: any[], kind: string) =>
        new Promise<any>((resolve, reject) => {
          const started = Date.now();
          const timer = setInterval(() => {
            const found = events.find((e) => e.kind === kind);
            if (found || Date.now() - started > 2000) {
              clearInterval(timer);
              if (found) resolve(found);
              else reject(new Error(`no "${kind}" event`));
            }
          }, 10);
        });

      const carol = await connect(tokenC);
      const dave = await connect(tokenD);
      try {
        const sent = await request(server)
          .post('/direct-messages/dm_dave')
          .set(auth(tokenC))
          .send({ content: 'live hello' })
          .expect(201);

        const pushed = await waitFor(dave.events, 'dm');
        expect(pushed).toMatchObject({
          with: { username: 'dm_carol' },
          message: { id: sent.body.id, text: 'live hello', mine: false },
        });
        // Carol's own socket (another tab) gets her copy too.
        expect(await waitFor(carol.events, 'dm')).toMatchObject({
          with: { username: 'dm_dave' },
          message: { id: sent.body.id, mine: true },
        });

        await request(server).get('/direct-messages/dm_carol').set(auth(tokenD)).expect(200);
        expect(await waitFor(carol.events, 'dm-read')).toMatchObject({
          with: 'dm_dave',
          ids: [sent.body.id],
          byMe: false,
        });
      } finally {
        carol.socket.close();
        dave.socket.close();
      }
    });

    it.skipIf(!process.env.REDIS_URL)(
      'delivers a direct message to a socket on another instance through Redis',
      async () => {
        const second = await Test.createTestingModule({ imports: [AppModule] }).compile();
        const other = second.createNestApplication();
        other.useWebSocketAdapter(new RoomWsAdapter(other));
        await other.listen(0);
        const address = (other.getHttpServer() as unknown as Server).address();
        const port = typeof address === 'object' && address ? address.port : 3000;

        const events: any[] = [];
        const socket = new WebSocket(`ws://127.0.0.1:${port}/direct-messages?token=${fake.tokenFor(tokenD)}`);
        socket.on('message', (data) => events.push(JSON.parse(data.toString())));
        try {
          await new Promise<void>((resolve) => {
            const timer = setInterval(() => {
              if (events.some((e) => e.kind === 'ready')) {
                clearInterval(timer);
                resolve();
              }
            }, 10);
          });
          // Give both instances' subscribers time to be ready.
          await new Promise((r) => setTimeout(r, 300));

          await request(app.getHttpServer())
            .post('/direct-messages/dm_dave')
            .set(auth(tokenC))
            .send({ content: 'across instances' })
            .expect(201);

          await new Promise<void>((resolve, reject) => {
            const started = Date.now();
            const timer = setInterval(() => {
              if (events.some((e) => e.kind === 'dm' && e.message.text === 'across instances')) {
                clearInterval(timer);
                resolve();
              } else if (Date.now() - started > 3000) {
                clearInterval(timer);
                reject(new Error('the message did not reach the other instance'));
              }
            }, 10);
          });
        } finally {
          socket.close();
          await other.close();
        }
      },
    );

    it('rejects a direct-message socket without a valid token', async () => {
      const address = (app.getHttpServer() as unknown as Server).address();
      const port = typeof address === 'object' && address ? address.port : 3000;
      const socket = new WebSocket(`ws://127.0.0.1:${port}/direct-messages?token=forged`);
      const code = await new Promise<number>((resolve) => socket.on('close', (c) => resolve(c)));
      expect(code).toBe(1008);
    });

    it('refuses messages to non-friends, to yourself, and invalid bodies', async () => {
      const server = app.getHttpServer();
      await request(server).post('/direct-messages/dm_erin').set(auth(tokenC)).send({ content: 'hi' }).expect(403);
      await request(server).post('/direct-messages/dm_carol').set(auth(tokenC)).send({ content: 'hi' }).expect(400);
      await request(server).post('/direct-messages/nobody_here').set(auth(tokenC)).send({ content: 'hi' }).expect(404);
      await request(server).post('/direct-messages/dm_dave').set(auth(tokenC)).send({ content: '   ' }).expect(400);
      await request(server).post('/direct-messages/dm_dave').set(auth(tokenC)).send({ content: 'x'.repeat(2001) }).expect(400);
      await request(server).post('/direct-messages/dm_dave').send({ content: 'hi' }).expect(401);
      await request(server).get('/direct-messages/dm_dave?limit=500').set(auth(tokenC)).expect(400);
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
