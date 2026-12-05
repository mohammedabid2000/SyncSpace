import crypto from 'node:crypto';
import { issueRefreshSession } from './auth.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const OAUTH_STATE_COOKIE = 'oauth_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 300;

function getStateCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'Lax',
    path: config.cookiePath,
  };
}

export async function oaouthRoutes(fastify) {
  fastify.get(
    '/auth/google',
    {
      schema: {
        tags: ['OAuth'],
        summary: 'Hop 1: Redirect browser to Google OAuth 2.0 constent screen',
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
}