-- CreateTable
CREATE TABLE "room_neko_sessions" (
    "room_id" TEXT NOT NULL,
    "session_id" INTEGER NOT NULL,
    "http_port" INTEGER NOT NULL,
    "udp_port" INTEGER NOT NULL,
    "owner_password" TEXT NOT NULL,
    "viewer_password" TEXT NOT NULL,

    CONSTRAINT "room_neko_sessions_pkey" PRIMARY KEY ("room_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "room_neko_sessions_session_id_key" ON "room_neko_sessions"("session_id");

-- AddForeignKey
ALTER TABLE "room_neko_sessions" ADD CONSTRAINT "room_neko_sessions_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
