import {
  hashPassword,
  verifyPassword,
  generateRefreshToken,
  hashToken,
} from '../security/hashing.js';

const REFRESH_COOKIE_NAME = 'refresh_token';

const publicUserSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    username: { type: 'string' },
    email: { type: 'string' },
    displayName: { type: ['string', 'null'] },
    globalRole: { type: 'string' },
    createdAt: { type: 'string' },
  },
};

function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.username,
    globalRole: row.global_role,
    createdAt: row.created_at,
  };
}

function getRefreshCookieOption(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: config.cookiePath,
  };
}

export async function issueRefreshSession(fastify, reply, userId) {
  const rawRefreshToken = generateRefreshToken();
  const tokenHash = hashToken(rawRefreshToken);

  const maxAgeSeconds = fastify.config.refreshTokenDays * 24 * 60 * 60;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);

  await fastify.db.query(
    `INSERT INTO auth.refresh_tokens (user_id, token_hash, expires_at)
    VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt],
  );

  reply.setCookie(REFRESH_COOKIE_NAME, rawRefreshToken, {
    ...getRefreshCookieOption(fastify.config),
    maxAge: maxAgeSeconds,
  });
}

export async function authRoutes(fastify) {
  fastify.post(
    '/auth/register',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Create a new SyncSpace account',
        body: {
          type: 'object',
          required: ['username', 'email', 'password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern:'^[a-zA-Z0-9_]+$' },
            email: { type: 'string', format: 'email', maxLength: 255 },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
          },
        },
        response: {
          201: {
            type: 'object',
            properties: {
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const username = request.body.username.trim();
      const email = request.body.email.trim().toLowerCase();
      const displayName = username;

      const globalRole =
        fastify.config.adminBootstrapEmail && email === fastify.config.adminBootstrapEmail
          ? 'ADMIN'
          : 'USER';

      const passwordHash = await hashPassword(request.body.password);

      try {
        const result = await fastify.db.query(
          `INSERT INTO auth.users (username, email, password_hash, display_name, global_role)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id, username, email, display_name, global_role, created_at`,
          [username, email, passwordHash, displayName, globalRole],
        );
        return reply.code(201).send({ user: toPublicUser(result.rows[0]) });
      } catch (err) {
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username or email already exists' });
        }
        throw err;
      }
    },
  );

  fastify.post(
    '/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Login with username or email and receive a 15-minute Access JWT + 7d HttpOnly Refresh Cookie',
        body: {
          type: 'object',
          required: ['password'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 1, maxLength: 255 },
            email: { type: 'string', minLength: 1, maxLength: 255 },
            identifier: { type: 'string', minLength: 1, maxLength: 255 },
            password: { type: 'string', minLength: 1, maxLength: 128 },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              accessToken: { type: 'string' },
              tokenType: { type: 'string' },
              expiresIn: { type: 'number' },
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const rawLogin = (
        request.body.identifier ??
        request.body.username ??
        request.body.email ??
        ''
      ).trim();

      if (!rawLogin) {
        return reply.code(400).send({ error: 'Please provide username or email' });
      }

      const result = await fastify.db.query(
        `SELECT id, username, email, password_hash, display_name, global_role, created_at
        FROM auth.users
        WHERE username = $1 OR email = LOWER($1)
        LIMIT 1`,
        [rawLogin],
      );

      const user = result.rows[0];

      const isValid = await verifyPassword(user?.password_hash ?? null, request.body.password);

      if (!user || !isValid) {
        return reply.code(401).send({ error: 'Invalid credentials' });
      }

      const accessToken = fastify.jwt.sign({
        sub: user.id,
        username: user.username,
        email: user.email,
        role: user.global_role,
      });

      await issueRefreshSession(fastify, reply, user.id);

      return reply.code(200).send({
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: toPublicUser(user),
      });
    },
  );

  fastify.post(
    '/auth/refresh',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Rotate HttpOnly refresh cookie and receive a fresh 15m access JWT',
        response: {
          200: {
            type: 'object',
            properties: {
              accessToken: { type: 'string' },
              tokenType: { type: 'string' },
              expiresIn: { type: 'number' },
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];
      if (!rawToken) {
        return reply.code(401).send({ error: 'Missing refresh token' });
      }

      const tokenHash = hashToken(rawToken);

      const revoked = await fastify.db.query(
        `UPDATE auth.refresh_tokens
        SET revoked_at = NOW()
        WHERE token_hash = $1
          AND revoked_at IS NULL
          AND expires_at > NOW()
        RETURNING user_id`,
        [tokenHash],
      );

      if (revoked.rows.length === 0) {
        reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));
        return reply.code(401).send({ error: 'Invalid or expired refresh token' });
      }

      const userId = revoked.rows[0].user_id;

      const userResult = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at FROM auth.users
        WHERE id = $1`,
        [userId],
      );

      const user = userResult.rows[0];
      if (!user) {
        reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));
        return reply.code(401).send({ error: 'User account no longer exists' });
      }

      const accessToken = fastify.jwt.sign({
        sub: user.id,
        username: user.username,
        email: user.email,
        role: user.global_role,
      });

      await issueRefreshSession(fastify, reply, user.id);

      return reply.code(200).send({
        accessToken,
        tokenType: 'Bearer',
        expiresIn: 900,
        user: toPublicUser(user),
      });
    },
  );

  fastify.post(
    '/auth/logout',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Revoke current refresh session in DB and clear HttpOnly cookie',
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const rawToken = request.cookies?.[REFRESH_COOKIE_NAME];

      if (rawToken) {
        const tokenHash = hashToken(rawToken);
        await fastify.db.query(
          `UPDATE auth.refresh_tokens
          SET revoked_at = NOW()
          WHERE token_hash = $1
            AND revoked_at IS NULL`,
          [tokenHash],
        );
      }
      reply.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOption(fastify.config));

      return reply.code(200).send({ message: 'Logged out' });
    },
  );

  fastify.get(
    '/auth/me',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Return the currently authenticated user profile',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              user: publicUserSchema,
            },
          },
        },
      },
    },

    async (request, reply) => {
      const result = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at
        FROM auth.users
        WHERE id = $1`,
        [request.user.sub],
      );

      const user = result.rows[0];
      if (!user) {
        return reply.code(401).send({ error: 'User account no longer exists' });
      }

      return reply.code(200).send({ user: toPublicUser(user) });
    },
  );

  fastify.patch(
    '/auth/me',
    {
      preHandler: [fastify.authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Update the authenticated user username and refresh access token',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          required: ['username'],
          additionalProperties: false,
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              accessToken: { type: 'string' },
              tokenType: { type: 'string' },
              expiresIn: { type: 'number' },
              user: publicUserSchema,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const username = request.body.username.trim();

      try {
        const result = await fastify.db.query(
          `UPDATE auth.users
          SET username = $1,
            display_name = $1,
            updated_at = NOW()
          WHERE id = $2
          RETURNING id, username, email, display_name, global_role, created_at`,
          [username, request.user.sub],
        );

        const user = result.rows[0];
        if (!user) {
          return reply.code(401).send({ error: 'User account no longer exists' });
        }

        const accessToken = fastify.jwt.sign({
          sub: user.id,
          username: user.username,
          email: user.email,
          role: user.global_role,
        });

        return reply.code(200).send({
          accessToken,
          tokenType: 'Bearer',
          expiresIn: 900,
          user: toPublicUser(user),
        });
      } catch (err) {
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username already exists' });
        }
        throw err;
      }
    },
  );
}