-- The initial migration predates the current backend User model.
-- Keep the legacy password_hash column for existing data, but allow the
-- backend to create users without a password in this table.
ALTER TABLE "users" ADD COLUMN "avatar" TEXT;
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
