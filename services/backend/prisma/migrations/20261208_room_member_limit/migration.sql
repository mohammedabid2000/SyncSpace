ALTER TABLE "rooms" ADD COLUMN "max_members" INTEGER CHECK ("max_members" >= 1);
