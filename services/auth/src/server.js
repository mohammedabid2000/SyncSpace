import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { buildApp } from './app.js';

async function start() {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);

  await db.initSchema();

  const fastify = await buildApp({ db, config });

  const shutdown = async (signal) => {
    fastify.log.info(`Received ${signal}, shutting down cleanly...`);
    await fastify.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  await fastify.listen({ port: config.port, host: config.host });
}

start().catch((err) => {
  console.error('Fatal startup error: ', err);
  process.exit(1);
});