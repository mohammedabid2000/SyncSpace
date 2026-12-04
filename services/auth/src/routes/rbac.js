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

const userIdParamsSchema = {
  type: 'object',
  required: ['userId'],
  properties: {
    userId: { type: 'string', format: 'uuid' },
  },
};

function toPublicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    globalRole: row.global_role,
    createdAt: row.created_at,
  };
}

async function countAdmins(db) {
  const result = await db.query(
    "SELECT COUNT(*)::int AS total FROM auth.users WHERE global_role = 'ADMIN'",
  );
  return result.rows[0].total;
}

export async function rbacRoutes(fastify) {
  fastify.get(
    '/rbac/admin/users',
    {
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (Admin)'],
        summary: 'List all users and their global roles (Admin only)',
        security: [{ bearerAuth: [] }],
        response: {
          200: {
            type: 'object',
            properties: {
              users: {
                type: 'array',
                items: publicUserSchema,
              },
            },
          },
        },
      },
    },
    async (_request, reply) => {
      const result = await fastify.db.query(
        `SELECT id, username, email, display_name, global_role, created_at
        FROM auth.users
        ORDER BY created_at DESC`,
      );

      return reply.code(200).send({
        users: result.rows.map(toPublicUser),
      });
    },
  );

  fastify.patch(
    '/rbac/admin/users/:userId',
    {
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (Admin)'],
        summary: 'Edit a user profile or change their globalRole (Admin only)',
        security: [{ bearerAuth: [] }],
        params: userIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_]+$' },
            displayName: { type: 'string', minLength: 1, maxLength: 100 },
            globalRole: { type: 'string', enum: ['USER', 'ADMIN'] },
          },
        },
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
      const { userId } = request.params;
      const newUsername = request.body.username?.trim() ?? null;
      const newDisplayName = request.body.displayName?.trim() ?? null;
      const newRole = request.body.globalRole ?? null;

      if (userId === request.user.sub && newRole === 'USER') {
        return reply.code(400).send({ error: 'Admins cannot demote their own account' });
      }

      const existingResult = await fastify.db.query(
        'SELECT id, global_role FROM auth.users WHERE id = $1',
        [userId],
      );
      const targetUser = existingResult.rows[0];
      if (!targetUser) {
        return reply.code(404).send({ error: 'User not found' });
      }

      // I am aware that this check is useless.
      // If only one adime remained,\\
      // the error: 'Admins cannot demote their own account' would work before this check
      // My code would never reach this check therefor
      if (targetUser.global_role === 'ADMIN' && newRole === 'USER') {
        const adminCount = await countAdmins(fastify.db);
        if (adminCount <= 1) {
          return reply.code(400).send({ error: 'Cannot demote the last remaining admin' });
        }
      }

      try {
        const updated = await fastify.db.query(
          `UPDATE auth.users
          SET username =  COALESCE($1, username),
            display_name = COALESCE($2, display_name),
            global_role = COALESCE($3, global_role),
            updated_at = NOW()
          WHERE id = $4
          RETURNING id, username, email, display_name, global_role, created_at`,
          [newUsername, newDisplayName, newRole, userId],
        );

        return reply.code(200).send({ user:toPublicUser(updated.rows[0]) });
      } catch (err) {
        if (err.code === '23505') {
          return reply.code(409).send({ error: 'Username already exists' });
        }
        throw err;
      }
    },
  );

  fastify.delete(
    '/rbac/admin/users/:userId',
    {
      preHandler: [fastify.authenticate, fastify.requireAdmin],
      schema: {
        tags: ['RBAC (ADMIN)'],
        summary: 'Delete a user account and cascade-revoke all sessions (ADMIN only)',
        security: [{ bearerAuth: [] }],
        params: userIdParamsSchema,
        response: {
          200: {
            type: 'object',
            properties: {
              message: { type: 'string' },
              deletedUserId: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { userId } = request.params;

      if (userId === request.user.sub) {
        return reply.code(404).send({ error: 'Admins cannot delete their own account' });
      }

      const existingResult = await fastify.db.query(
        'SELECT id, global_role FROM auth.users WHERE id = $1',
        [userId],
      );
      const targetUser = existingResult.rows[0];
      if (!targetUser) {
        return reply.code(404).send({ error: 'User not found' });
      }

      // The same here this check is not reachable
      if (targetUser.global_role === 'ADMIN') {
        const adminCount = await countAdmins(fastify.db);
        if (adminCount <= 1) {
          return reply.code(400).send({ error: 'Connot delete the last remaining admin' });
        }
      }

      await fastify.db.query('DELETE FROM auth.users WHERE id = $1', [userId]);

      return reply.code(200).send({
        message: 'User deleted',
        deletedUserId: userId,
      });
    },
  );
}