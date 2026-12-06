-- Profiles used to be auto-created with a generated identity
-- (username user_<id prefix>, email <id>@syncspace.local, display name
-- 'SyncSpace User'). Username and email are now overwritten from the access
-- token on the next room create/join; clear the generated display name so
-- the real username shows instead.
UPDATE "users"
SET "display_name" = NULL
WHERE "display_name" = 'SyncSpace User'
  AND "email" LIKE '%@syncspace.local';
