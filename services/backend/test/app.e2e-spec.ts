import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('App & Rooms (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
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
      .send({
        username: `update_${uniqueSuffix}`,
        email: `update_${uniqueSuffix}@example.com`,
        displayName: 'Original Name',
      })
      .expect(201);

    const updateRes = await request(app.getHttpServer())
      .patch(`/users/${created.body.id}`)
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
  });

  afterEach(async () => {
    await app.close();
  });
});
