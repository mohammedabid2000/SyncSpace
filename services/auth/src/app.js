import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import swagger from '@fastify/swagger';
import cors from '@fastify/cors';
import swaggerUi from '@fastify/swagger-ui';
import authPlugin from './hooks/auth.js';
import { healthRoutes } from './routes/health.js';
import { authRoutes } from './routes/auth.js';
import { internalRoutes } from './routes/internal.js';
import { rbacRoutes } from './routes/rbac.js';
import { oauthRoutes } from './routes/oauth.js';

export async function buildApp({ db, config, logger = true }) {
  const fastify = Fastify({
    logger,
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  fastify.decorate('db', db);
  fastify.decorate('config', config);

  await fastify.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  await fastify.register(cookie);

  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'SyncSpace Auth Service API',
        description: 'Identity, Authentication, Dual-Layer RBAC & OAuth 2.0 Microservice',
        version: '1.0.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
        },
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
  });

  await fastify.register(authPlugin, { jwtSecret: config.jwtSecret });

  await fastify.register(healthRoutes);
  await fastify.register(authRoutes);
  await fastify.register(internalRoutes);
  await fastify.register(rbacRoutes);
<<<<<<< HEAD
  await fastify.register(oauthRoutes);
=======
>>>>>>> develop

  return fastify;
}