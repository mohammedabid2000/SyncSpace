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
            token: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      const headerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
      const token = request.body?.token ?? headerToken;

      if (!token) {
        return reply.code(401).send({ valid: false, error: 'Misssing token' });
      }

      try {
        console.log("yayyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy");
        const payload = fastify.jwt.verify(token);
        console.log("Naaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaah");
        return reply.code(200).send({
          valid: true,
          userId: payload.sub,
          username: payload.username,
          globalRole: payload.role,
        });
      } catch {
        console.log("Heeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeh");
        return reply.code(401).send({ valid: false, error: 'Invalid or expired token' });
      }
    },
  );
}