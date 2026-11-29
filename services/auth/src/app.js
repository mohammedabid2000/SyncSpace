import Fastify from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { healthRoutes } from './routes/health.js';

export async function buildApp({ db, logger = true }) {
  const fastify = Fastify({
    logger,
    ajv: {
      customOptions: {
        removeAdditional: false,
      },
    },
  });

  fastify.decorate('db', db);

  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'SyncSpace Auth Service API',
        description: 'Identity, Authentication, Dual-Layer RBAC & OAuth 2.0 Microservice',
        version: '1.0.0',
      },
    },
  });

  await fastify.register(swaggerUi, {
    routePrefix: '/docs',
  });

  await fastify.register(healthRoutes);

  return fastify;
}