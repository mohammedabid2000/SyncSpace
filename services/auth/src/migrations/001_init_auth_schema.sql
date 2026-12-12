CREATE SCHEMA IF NOT EXISTS auth;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'global_role' AND n.nspname = 'auth'
  ) THEN
    CREATE TYPE auth.global_role AS ENUM ('USER', 'ADMIN');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS auth.users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      VARCHAR(64) NOT NULL UNIQUE,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT,
  display_name  VARCHAR(100),
  global_role   auth.global_role NOT NULL DEFAULT 'USER',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth.refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth.oauth_accounts (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider          VARCHAR(32) NOT NULL,
  provider_user_id  VARCHAR(255) NOT NULL,
  email             VARCHAR(255) NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
  ON auth.refresh_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user_id
  ON auth.oauth_accounts (user_id);

UPDATE auth.users
SET display_name = username
WHERE display_name IS DISTINCT FROM username;