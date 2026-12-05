import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';

async function authPlugin(fastify, { jwtSecret }) {
  await fastify.register(fastifyJwt, {
    secret: jwtSecret,
    sign: {
      algorithm: 'HS256',
      expiresIn: '15m',
    },
    verify: {
      algorithms: ['HS256'],
    },
  });

  fastify.decorate('authenticate', async (request, reply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  });

  fastify.decorate('requireAdmin', async (request, reply) => {
    const result = await fastify.db.query(
      'SELECT global_role FROM auth.users WHERE id = $1',
      [request.user.sub],
    );

    const user = result.rows[0];

    if (!user) {
      return reply.code(401).send({ error: 'User account no longer exists' });
    }

    if (user.global_role !== 'ADMIN') {
      return reply.code(403).send({ error: 'Admin privileges required' });
    }
  });
}

export default fp(authPlugin);