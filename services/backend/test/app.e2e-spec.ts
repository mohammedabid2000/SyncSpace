import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { RoomWsAdapter } from '../src/realtime/ws.adapter.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WebSocket } from 'ws';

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
      .set('x-mock-role', 'ADMIN')
      .send(newUser)
      .expect(201);

    expect(postRes.body).toHaveProperty('id');
    expect(postRes.body.username).toBe(newUser.username);
    expect(postRes.body.email).toBe(newUser.email);

    const getRes = await request(app.getHttpServer())
      .get('/users')
      .expect(200);

    expect(Array.isArray(getRes.body)).toBe(true);
    const found = getRes.body.find((u: { username: string }) => u.username === newUser.username);
    expect(found).toBeDefined();
    expect(found.id).toBe(postRes.body.id);
  });

  it('/users (POST) - rejects invalid DTO payload with 400', async () => {
    const invalidUser = {
      username: 'ab', // < 3 chars
      email: 'invalid-email-format',
      extraField: 'not-allowed', // forbidden non-whitelisted
    };

    const res = await request(app.getHttpServer())
      .post('/users')
      .set('x-mock-role', 'ADMIN')
      .send(invalidUser)
      .expect(400);

    expect(Array.isArray(res.body.message)).toBe(true);
  });

  it('/users/:id (GET) - rejects non-UUID parameter with 400', async () => {
    await request(app.getHttpServer())
      .get('/users/123-not-a-uuid')
      .expect(400);
  });

  it('/users/:id (PATCH) - validates and updates user with UpdateUserDto', async () => {
    const uniqueSuffix = Date.now();
    const created = await request(app.getHttpServer())
      .post('/users')
      .set('x-mock-role', 'ADMIN')
      .send({
        username: `update_${uniqueSuffix}`,
        email: `update_${uniqueSuffix}@example.com`,
        displayName: 'Original Name',
      })
      .expect(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/users/${created.body.id}`)
      .set('x-mock-role', 'ADMIN')
      .send({ displayName: 'Updated Name' })
      .expect(200);

    expect(updateRes.body.displayName).toBe('Updated Name');
  });

  describe('/rooms (Phase 4 RBAC & Access Control)', () => {
    const ownerId = '11111111-1111-1111-1111-111111111111';
    const memberId = '22222222-2222-2222-2222-222222222222';
    const outsiderId = '33333333-3333-3333-3333-333333333333';

    it('creates a room and assigns OWNER role to creator', async () => {
      const res = await request(app.getHttpServer())
        .post('/rooms')
        .set('x-mock-user-id', ownerId)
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
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'Secret Strategy Room',
          isPrivate: true,
        })
        .expect(201);

      const roomId = created.body.id;

      // Owner can access
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set('x-mock-user-id', ownerId)
        .expect(200);

      // Outsider is blocked
      await request(app.getHttpServer())
        .get(`/rooms/${roomId}`)
        .set('x-mock-user-id', outsiderId)
        .expect(403);
    });

    it('allows joining public rooms and enforces OWNER-only updates', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'Open Lounge',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      // Member joins public room
      await request(app.getHttpServer())
        .post(`/rooms/${roomId}/join`)
        .set('x-mock-user-id', memberId)
        .expect(201);

      // Member cannot update room (only OWNER)
      await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set('x-mock-user-id', memberId)
        .send({ name: 'Hacked Name' })
        .expect(403);

      // Owner can update room
      const updated = await request(app.getHttpServer())
        .patch(`/rooms/${roomId}`)
        .set('x-mock-user-id', ownerId)
        .send({ name: 'Renamed Lounge' })
        .expect(200);

      expect(updated.body.name).toBe('Renamed Lounge');

      // Member cannot delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set('x-mock-user-id', memberId)
        .expect(403);

      // Owner can delete room
      await request(app.getHttpServer())
        .delete(`/rooms/${roomId}`)
        .set('x-mock-user-id', ownerId)
        .expect(200);
    });

    it('fetches room chat history via GET /rooms/:id/messages', async () => {
      const created = await request(app.getHttpServer())
        .post('/rooms')
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'Chat Room',
          isPrivate: false,
        })
        .expect(201);

      const roomId = created.body.id;

      const res = await request(app.getHttpServer())
        .get(`/rooms/${roomId}/messages`)
        .set('x-mock-user-id', ownerId)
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
        .set('x-mock-user-id', aliceId)
        .send({ name: 'WS Test Room', isPrivate: false })
        .expect(201);
      const roomId = created.body.id;

      const wsUrl = `ws://127.0.0.1:${port}/rooms/${roomId}`;

      // Connect Client 1 (the room owner)
      const client1 = new WebSocket(wsUrl, { headers: { 'x-mock-user-id': aliceId } });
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
      const client2 = new WebSocket(wsUrl, { headers: { 'x-mock-user-id': bobId } });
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
        .set('x-mock-user-id', userA)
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
        .set('x-mock-user-id', userB)
        .expect(200);

      expect(bRequests.body.incoming).toHaveLength(1);
      expect(bRequests.body.incoming[0].id).toBe(friendshipId);

      // 3. User A cannot self-accept
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set('x-mock-user-id', userA)
        .expect(403);

      // 4. User B accepts
      await request(app.getHttpServer())
        .patch(`/friends/${friendshipId}/accept`)
        .set('x-mock-user-id', userB)
        .expect(200);

      // 5. Both users see each other on /friends
      const aFriends = await request(app.getHttpServer())
        .get('/friends')
        .set('x-mock-user-id', userA)
        .expect(200);

      expect(aFriends.body).toHaveLength(1);
      expect(aFriends.body[0].user.id).toBe(userB);

      const bFriends = await request(app.getHttpServer())
        .get('/friends')
        .set('x-mock-user-id', userB)
        .expect(200);

      expect(bFriends.body).toHaveLength(1);
      expect(bFriends.body[0].user.id).toBe(userA);

      // 6. User search
      const searchRes = await request(app.getHttpServer())
        .get('/friends/search?q=user_b_friend')
        .set('x-mock-user-id', userA)
        .expect(200);

      expect(searchRes.body).toHaveLength(1);
      expect(searchRes.body[0].username).toBe('user_b_friend');


      // 7. Unfriend
      await request(app.getHttpServer())
        .delete(`/friends/${friendshipId}`)
        .set('x-mock-user-id', userA)
        .expect(200);

      const aFriendsAfter = await request(app.getHttpServer())
        .get('/friends')
        .set('x-mock-user-id', userA)
        .expect(200);

      expect(aFriendsAfter.body).toHaveLength(0);
    });
  });

  describe('/workspaces (Phase 9 Workspaces & Invites)', () => {
    const ownerId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const memberId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

    beforeEach(async () => {
      const prisma = app.get(PrismaService);
      // Clean up workspaces, rooms, users
      await prisma.room.deleteMany({
        where: {
          OR: [
            { workspace: { ownerId } },
            { workspace: { ownerId: memberId } },
          ],
        },
      });
      await prisma.workspace.deleteMany({
        where: {
          OR: [
            { ownerId },
            { ownerId: memberId },
            { slug: 'e2e-workspace' },
            { slug: 'updated-workspace' },
          ],
        },
      });
      await prisma.user.deleteMany({
        where: {
          OR: [
            { id: ownerId },
            { id: memberId },
            { username: 'owner_ws' },
            { username: 'member_ws' },
            { email: 'owner_ws@syncspace.local' },
            { email: 'member_ws@syncspace.local' },
          ],
        },
      });

      await prisma.user.create({
        data: {
          id: ownerId,
          username: 'owner_ws',
          email: 'owner_ws@syncspace.local',
          displayName: 'Workspace Owner',
        },
      });
      await prisma.user.create({
        data: {
          id: memberId,
          username: 'member_ws',
          email: 'member_ws@syncspace.local',
          displayName: 'Workspace Member',
        },
      });
    });

    it('completes full workspace lifecycle: create, list, find by slug, create room in ws, update, delete', async () => {
      // 1. Create workspace with custom slug
      const createRes = await request(app.getHttpServer())
        .post('/workspaces')
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'E2E Workspace',
          slug: 'e2e-workspace',
          description: 'A test workspace',
        })
        .expect(201);

      const wsId = createRes.body.id;
      expect(wsId).toBeDefined();
      expect(createRes.body.slug).toBe('e2e-workspace');

      // 2. Duplicate slug throws 409 Conflict
      await request(app.getHttpServer())
        .post('/workspaces')
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'E2E Workspace 2',
          slug: 'e2e-workspace',
        })
        .expect(409);

      // 3. List workspaces for owner
      const listRes = await request(app.getHttpServer())
        .get('/workspaces')
        .set('x-mock-user-id', ownerId)
        .expect(200);

      expect(listRes.body).toHaveLength(1);
      expect(listRes.body[0].id).toBe(wsId);

      // 4. Find workspace by slug
      const slugRes = await request(app.getHttpServer())
        .get('/workspaces/e2e-workspace')
        .set('x-mock-user-id', ownerId)
        .expect(200);

      expect(slugRes.body.id).toBe(wsId);
      expect(slugRes.body.owner.id).toBe(ownerId);

      // 5. Create room inside workspace
      const roomRes = await request(app.getHttpServer())
        .post(`/workspaces/${wsId}/rooms`)
        .set('x-mock-user-id', ownerId)
        .send({
          name: 'General Discussion',
          isPrivate: false,
        })
        .expect(201);

      expect(roomRes.body.workspaceId).toBe(wsId);

      // 6. List workspace rooms
      const wsRooms = await request(app.getHttpServer())
        .get(`/workspaces/${wsId}/rooms`)
        .set('x-mock-user-id', ownerId)
        .expect(200);

      expect(wsRooms.body).toHaveLength(1);
      expect(wsRooms.body[0].name).toBe('General Discussion');

      // 7. Get invite link
      const inviteRes = await request(app.getHttpServer())
        .get(`/workspaces/e2e-workspace/invite`)
        .set('x-mock-user-id', ownerId)
        .expect(200);

      expect(inviteRes.body.inviteUrl).toBe('/w/e2e-workspace');

      // 8. Non-owner cannot update or delete workspace (403 Forbidden)
      await request(app.getHttpServer())
        .patch(`/workspaces/${wsId}`)
        .set('x-mock-user-id', memberId)
        .send({ name: 'Hacked' })
        .expect(403);

      await request(app.getHttpServer())
        .delete(`/workspaces/${wsId}`)
        .set('x-mock-user-id', memberId)
        .expect(403);

      // 9. Owner updates workspace
      const updateRes = await request(app.getHttpServer())
        .patch(`/workspaces/${wsId}`)
        .set('x-mock-user-id', ownerId)
        .send({ name: 'Updated Workspace', slug: 'updated-workspace' })
        .expect(200);

      expect(updateRes.body.name).toBe('Updated Workspace');
      expect(updateRes.body.slug).toBe('updated-workspace');

      // 10. Owner deletes workspace
      await request(app.getHttpServer())
        .delete(`/workspaces/${wsId}`)
        .set('x-mock-user-id', ownerId)
        .expect(204);

      // 11. Verify workspace is deleted (404)
      await request(app.getHttpServer())
        .get(`/workspaces/${wsId}`)
        .set('x-mock-user-id', ownerId)
        .expect(404);
    });
  });

  afterEach(async () => {
    await app.close();
  });
});
