export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port,
    host: '0.0.0.0',
    databaseUrl,
  };
}