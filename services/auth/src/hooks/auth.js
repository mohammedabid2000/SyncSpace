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

  fastify.decorate('authenticate', async (Request, reply) => {
    try {
      await requestAnimationFrame.jwtVerify();
    } catch {
      return reply.code(401).send({ error: 'Invalid or expired access token' });
    }
  });
}

export default fp(authPlugin);