export function loadConfig() {
  const port = Number(process.env.PORT ?? 4000);
  const databaseUrl = process.env.DATABASE_URL;
  const jwtSecret = process.env.JWT_SECRET;
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }

  if (!jwtSecret || jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set and at least 32 characters long');
  }

  const cookieSecure =
    process.env.COOKIE_SECURE !== undefined
      ? process.env.COOKIE_SECURE === 'true'
      : nodeEnv === 'production';

  const adminBootstrapEmail =
    process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase() || null;

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin: process.env.CORS_ORIGIN ?? 'https://localhost:8443',
    cookieSecure,
    cookiePath: process.env.COOKIE_PATH ?? '/',
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
    adminBootstrapEmail,
  };
}