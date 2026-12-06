import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { RoomWsAdapter } from '../src/realtime/ws.adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import { ADMIN_ID, authAs } from './mock-auth.js';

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
      .set(authAs(ADMIN_ID, { globalRole: 'ADMIN' }))
      .send(newUser)
      .expect(201);

    expect(postRes.body).toHaveProperty('id');
    expect(postRes.body.username).toBe(newUser.username);
    expect(postRes.body.email).toBe(newUser.email);

    const getRes = await request(app.getHttpServer())
      .get('/users')
      .set(authAs(ADMIN_ID))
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
      .set(authAs(ADMIN_ID, { globalRole: 'ADMIN' }))
      .send(invalidUser)
      .expect(400);

    expect(Array.isArray(res.body.message)).toBe(true);
  });

  it('/users/:id (GET) - rejects non-UUID parameter with 400', async () => {
    await request(app.getHttpServer())
      .get('/users/123-not-a-uuid')
      .set(authAs(ADMIN_ID))
      .expect(400);
  });

  it('/users/:id (PATCH) - validates and updates user with UpdateUserDto', async () => {
    const uniqueSuffix = Date.now();
    const created = await request(app.getHttpServer())
      .post('/users')
      .set(authAs(ADMIN_ID, { globalRole: 'ADMIN' }))
      .send({
        username: `update_${uniqueSuffix}`,
        email: `update_${uniqueSuffix}@example.com`,
        displayName: 'Original Name',
      })
      .expect(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/users/${created.body.id}`)
      .set(authAs(ADMIN_ID, { globalRole: 'ADMIN' }))
      .send({ displayName: 'Updated Name' })
      .expect(200);

    expect(updateRes.body.displayName).toBe('Updated Name');
  });

  it('gives a user who just registered a profile on their first request, without a room', async () => {
    const prisma = app.get(PrismaService);
    const newcomer = randomUUID();
    const friend = randomUUID();

    // GET /users/<own id> used to be 404 until the user created or joined a room.
    const me = await request(app.getHttpServer())
      .get(`/users/${newcomer}`)
      .set(authAs(newcomer))
      .expect(200);
    expect(me.body.username).toBe(`e2e_${newcomer}`);

    // The friend signs in once, so they have a profile too.
    await request(app.getHttpServer()).get('/friends').set(authAs(friend)).expect(200);

    // Sending a request used to be a 500 (friendships_requester_id_fkey) for a
    // sender with no profile, and a 404 for a target with none.
    await request(app.getHttpServer())
      .post('/friends/request')
      .set(authAs(newcomer))
      .send({ targetUserId: friend })
      .expect(201);

    await prisma.friendship.deleteMany({ where: { requesterId: newcomer } });
    await prisma.user.deleteMany({ where: { id: { in: [newcomer, friend] } } });
  });

  describe('/rooms (Phase 4 RBAC & Access Control)', () => {
    const ownerId = '11111111-1111-1111-1111-111111111111';
    const memberId = '22222222-2222-2222-2222-222222222222';
    const outsiderId = '33333333-3333-3333-3333-333333333333';

    it('creates a room and assigns OWNER role to creator', async () => {
      const res = await request(app.getHttpServer())
        .post('/rooms')
        .set(authAs(ownerId))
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
        .set(authAs(ownerId))
        .send({
          name: 'Secret Strategy Room',
          isPrivate: true,
        })
        .expect(201);

      const roomId = created.body.id;

      // Owner can access
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set(authAs(ownerId))
        .expect(200);

      // Outsider is blocked
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set(authAs(outsiderId))
        .expect(403);
    });

    it('allows joining public rooms and enforces OWNER-only updates', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(authAs(ownerId))
        .send({
          name: 'Open Lounge',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      // Member joins public room
      await request(app.getHttpServer())
        .post(`/rooms/${roomId}/join`)
        .set(authAs(memberId))
        .expect(201);

      // Member cannot update room (only OWNER)
      await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set(authAs(memberId))
        .send({ name: 'Hacked Name' })
        .expect(403);

      // Owner can update room
      const updated = await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set(authAs(ownerId))
        .send({ name: 'Renamed Lounge' })
        .expect(200);

      expect(updated.body.name).toBe('Renamed Lounge');

      // Member cannot delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set(authAs(memberId))
        .expect(403);

      // Owner can delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set(authAs(ownerId))
        .expect(200);
    });

    it('fetches room chat history via GET /rooms/:id/messages', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(authAs(ownerId))
        .send({
          name: 'Chat Room',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      const res = await request(app.getHttpServer())
        .get(`/rooms/${roomId}/messages`)
        .set(authAs(ownerId))
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
    });
  });

  describe('Real-Time WebSocket Gateway (Phase 6)', () => {
    it('manages real-time presence and chat broadcasting over WebSocket', async () => {
      const address = app.getHttpServer().address();

      const port = typeof address === 'object' && address ? address.port : 3000;
      // The gateway no longer creates rooms on the fly: make one first.
      const aliceId = '44444444-4444-4444-8444-444444444444';
      const bobId = '55555555-5555-4555-8555-555555555555';
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set(authAs(aliceId))
        .send({ name: 'WS Test Room', isPrivate: false })
        .expect(201);
      const roomId = created.body.id;

      const wsUrl = `ws://127.0.0.1:${port}/rooms/${roomId}`;

      // Connect Client 1 (the room owner)
      const client1 = new WebSocket(wsUrl, { headers: authAs(aliceId) });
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
      const client2 = new WebSocket(wsUrl, { headers: authAs(bobId) });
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
    // Same username/email as the rows seeded below, so profile sync keeps them.
    const asA = authAs(userA, { username: 'user_a_friend', email: 'user_a@syncspace.local' });
    const asB = authAs(userB, { username: 'user_b_friend', email: 'user_b@syncspace.local' });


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
        .set(asA)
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
        .set(asB)
        .expect(200);

      expect(bRequests.body.incoming).toHaveLength(1);
      expect(bRequests.body.incoming[0].id).toBe(friendshipId);

      // 3. User A cannot self-accept
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set(asA)
        .expect(403);

      // 4. User B accepts
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set(asB)
        .expect(200);

      // 5. Both users see each other on /friends
      const aFriends = await request(app.getHttpServer())
        .get('/friends')
        .set(asA)
        .expect(200);

      expect(aFriends.body).toHaveLength(1);
      expect(aFriends.body[0].user.id).toBe(userB);

      const bFriends = await request(app.getHttpServer())
        .get('/friends')
        .set(asB)
        .expect(200);

      expect(bFriends.body).toHaveLength(1);
      expect(bFriends.body[0].user.id).toBe(userA);

      // 6. User search
      const searchRes = await request(app.getHttpServer())
        .get('/friends/search?q=user_b_friend')
        .set(asA)
        .expect(200);

      expect(searchRes.body).toHaveLength(1);
      expect(searchRes.body[0].username).toBe('user_b_friend');


      // 7. Unfriend
      await request(app.getHttpServer())
        .delete(`/friends/${friendshipId}`)
        .set(asA)
        .expect(200);

      const aFriendsAfter = await request(app.getHttpServer())
        .get('/friends')
        .set(asA)
        .expect(200);

      expect(aFriendsAfter.body).toHaveLength(0);
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
