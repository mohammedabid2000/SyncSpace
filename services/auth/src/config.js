export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;
  const jwtSecret = process.env.JWT_SECRET;

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  if (!jwtSecret || jwtSecret.length < 32)

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin: process.env.CORS_ORIGIN ?? 'https://localhost:8443',
  };
}