export async function internalRoutes(fastify) {
  fastify.post(
    '/internal/verify',
    {
      schema: {
        tags: ['Internal (Backend Only)'],
        summary: 'Verify an access JWT for internal SyncSpace microservices (Dev 3 Backend)',
        body: {
          type: ['object', 'null'],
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
        return reply.code(401).send({ valid: false, error: 'Missing token' });
      }

      try {
        const payload = fastify.jwt.verify(token);
        const result = await fastify.db.query(
          'SELECT id, username, email, global_role FROM auth.users WHERE id = $1',
          [payload.sub],
        );
        const user = result.rows[0];
        if (!user) {
          return reply.code(401).send({ valid: false, error: 'User account no longer exists' });
        }

        return reply.code(200).send({
          valid: true,
          sub: user.id,
          userId: user.id,
          username: user.username,
          email: user.email,
          globalRole: user.global_role,
        });
      } catch {
        return reply.code(401).send({ valid: false, error: 'Invalid or expired token' });
      }
    },
  );
}