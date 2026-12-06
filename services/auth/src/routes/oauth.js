import crypto from 'node:crypto';
import { issueRefreshSession } from './auth.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 300;

function getStateCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: config.cookiePath,
  };
}

function safeStateEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

async function exchangeCodeForGoogleToken(config, code) {
  const formBody = new URLSearchParams({
    code,
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    redirect_uri: config.googleRedirectUri,
    grant_type: 'authorization_code',
  });

  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  if (!response.ok) {
    throw new Error(`Google token exchange failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data.access_token) {
    throw new Error('Google token response missing access_token');
  }
  return data.access_token;
}

async function fetchGoogleUserProfile(googleAccessToken) {
  const response = await fetch(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${googleAccessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Google userinfo request failed with status ${response.status}`);
  }

  const profile = await response.json();
  return {
    googleSub: profile.sub,
    email: profile.email?.trim().toLowerCase(),
    emailVerified: profile.email_verified === true,
    displayName: profile.name?.trim() || null,
  };
}

async function pickUniqueUsername(db, email) {
  const rawBase = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);

  const base = rawBase.length >= 3 ? rawBase : `user_${rawBase || 'sync'}`;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate =
      attempt === 0 ? base : `${base}_${crypto.randomInt(1000, 9999)}`;

    const exists = await db.query(
      'SELECT 1 FROM auth.users WHERE username = $1',
      [candidate],
    );
    if (exists.rows.length === 0) {
      return candidate;
    }
  }

  return `user_${crypto.randomBytes(6).toString('hex')}`;
}

async function findOrCreateGoogleUser(db, config, profile) {
  const oauthResult = await db.query(
    `SELECT user_id
    FROM auth.oauth_accounts
    WHERE provider = 'google' AND provider_user_id = $1`,
    [profile.googleSub],
  );

  if (oauthResult.rows.length > 0) {
    return oauthResult.rows[0].user_id;
  }

  const existingUser = await db.query(
    `SELECT id FROM auth.users WHERE email = $1`,
    [profile.email],
  );

  if (existingUser.rows.length > 0) {
    const userId = existingUser.rows[0].id;

    await db.query(
      `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
      VALUES ($1, 'google', $2, $3)
      ON CONFLICT (provider, provider_user_id) DO NOTHING`,
      [userId, profile.googleSub, profile.email],
    );

    return userId;
  }

  const username = await pickUniqueUsername(db, profile.email);
  const displayName = (profile.displayName || username).slice(0, 100);
  const globalRole =
    config.adminBootstrapEmail && profile.email === config.adminBootstrapEmail
      ? 'ADMIN'
      : 'USER';

  const createdUser = await db.query(
    `INSERT INTO auth.users (username, email, password_hash, display_name, global_role)
    VALUES ($1, $2, NULL, $3, $4)
    RETURNING id`,
    [username, profile.email, displayName, globalRole],
  );

  const newUserId = createdUser.rows[0].id;

  await db.query(
    `INSERT INTO auth.oauth_accounts (user_id, provider, provider_user_id, email)
    VALUES ($1, 'google', $2, $3)
    ON CONFLICT (provider, provider_user_id) DO NOTHING`,
    [newUserId, profile.googleSub, profile.email],
  );

  return newUserId;
}

export async function oauthRoutes(fastify) {
  fastify.get(
    '/auth/google',
    {
      schema: {
        tags: ['OAuth'],
        summary: 'Hop 1: Redirect browser to Google OAuth 2.0 consent screen',
      },
    },
    async (_request, reply) => {
      if (!fastify.config.googleEnabled) {
        return reply
          .code(503)
          .send({ error: 'Google OAuth is not configured on this server' });
      }

      const state = crypto.randomBytes(32).toString('base64url');

      reply.setCookie(OAUTH_STATE_COOKIE, state, {
        ...getStateCookieOptions(fastify.config),
        maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
      });

      const params = new URLSearchParams({
        client_id: fastify.config.googleClientId,
        redirect_uri: fastify.config.googleRedirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account',
      });

      return reply.redirect(`${GOOGLE_AUTH_URL}?${params.toString()}`);
    },
  );

  fastify.get(
    '/auth/google/callback',
    {
      schema: {
        tags: ['OAuth'],
        summary: 'Hops 3-7: Verify state, exchange code, link/create user, set session & redirect',
      },
    },
    async (request, reply) => {
      if (!fastify.config.googleEnabled) {
        return reply
          .code(503)
          .send({ error: 'Google OAuth is not configured on this server' });
      }

      const { code, state, error } = request.query ?? {};
      const cookieState = request.cookies?.[OAUTH_STATE_COOKIE];

      reply.clearCookie(OAUTH_STATE_COOKIE, getStateCookieOptions(fastify.config));

      if (error) {
        return reply.redirect(`${fastify.config.frontendUrl}/signin?oauth_error=cancelled`);
      }

      if (!state || !cookieState || !safeStateEqual(state, cookieState)) {
        return reply.code(403).send({ error: 'Invalid or missing OAuth state' });
      }

      if (typeof code !== 'string' || code.length === 0) {
        return reply.code(400).send({ error: 'Missing OAuth authorization code' });
      }

      try {
        const googleAccessToken = await exchangeCodeForGoogleToken(
          fastify.config,
          code,
        );

        const profile = await fetchGoogleUserProfile(googleAccessToken);

        if (!profile.googleSub || !profile.email || !profile.emailVerified) {
          return reply
            .code(403)
            .send({ error: 'Google account email must be verified' });
        }

        const userId = await findOrCreateGoogleUser(
          fastify.db,
          fastify.config,
          profile,
        );

        await issueRefreshSession(fastify, reply, userId);

        return reply.redirect(`${fastify.config.frontendUrl}/home`);
      } catch (err) {
        request.log.error({ err }, 'Google OAuth callback failed');
        return reply.code(502).send({ error: 'Google authentication failed' });
      }
    },
  );
}