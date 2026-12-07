-- DropForeignKey
ALTER TABLE "rooms" DROP CONSTRAINT "rooms_workspace_id_fkey";

-- DropForeignKey
ALTER TABLE "workspaces" DROP CONSTRAINT "workspaces_owner_id_fkey";

-- AlterTable
ALTER TABLE "rooms" DROP COLUMN "workspace_id";

-- DropTable
DROP TABLE "workspaces";
