UPDATE "users"
SET "display_name" = "username"
WHERE "display_name" IS DISTINCT FROM "username";
