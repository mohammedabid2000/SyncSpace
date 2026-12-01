export async function internalRoutes(fastify) {
  fastify.post(
    '/internal/verify',
    {
      schema: {
        tags: ['Internal (Backend Only)'],
        summary: 'Verify an access JWT for internal SyncSpace microservices (Dev 3 Backend)',
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            tocken: { type: 'string', miniLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const headerTocken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const token = request.body?.token ?? headerTocken;

      if (!token) {
        return reply.code(401).send({ valid: false, error: 'Misssing token' });
      }

      try {
        const payload = fastify.jwt.verify(token);
        return reply.code.send({
          valid: true,
          userId: payload.sub,
          username: payload.username,
          globalRole: payload.role,
        });
      } catch {
        return reply.code(401).send({ valid: false, error: 'Invalid or expired token' });
      }
    },
  );
}