export async function healthRoutes(fastify) {
  fastify.get(
    '/health',
    {
      schema: {
        tags: ['System'],
        summary: 'Check Auth service and PostgreSQL health',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              database: { type: 'string' },
              timestamp: { type: 'string' },
            },
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              database: { type: 'string' },
            },
          },
        },
      },
    },
    async (_request, reply) => {
      try {
        await fastify.db.ping();
        return reply.code(200).send({
          status: 'ok',
          service: 'syncspace-auth',
          database: 'connected',
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        fastify.log.error({ err }, 'Database health check failed');
        return reply.code(503).send({
          status: 'error',
          service: 'syncspace-auth',
          database: 'disconnected',
        });
      }
    },
  );
}