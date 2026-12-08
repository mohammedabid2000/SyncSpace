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
  
  const corsOrigin = process.env.CORS_ORIGIN ?? 'https://localhost:8443';

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || null;
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || null;
  const googleRedirectUri = process.env.GOOGLE_REDIRECT_URI?.trim() || null;
  const googleEnabled = Boolean(
    googleClientId && googleClientSecret && googleRedirectUri,
  );
  const frontendUrl = (process.env.FRONTEND_URL?.trim() || corsOrigin).replace(/\/$/, '');

  return {
    nodeEnv,
    port,
    host: '0.0.0.0',
    databaseUrl,
    jwtSecret,
    corsOrigin,
    cookieSecure,
    cookiePath: process.env.COOKIE_PATH ?? '/',
    refreshTokenDays: Number(process.env.REFRESH_TOKEN_DAYS ?? 7),
    adminBootstrapEmail,
    googleClientId,
    googleClientSecret,
    googleRedirectUri,
    googleEnabled,
    frontendUrl,
  };
}