CREATE TABLE "room_invitations" (
    "room_id" TEXT NOT NULL REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "recipient_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "sender_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seen_at" TIMESTAMP(3),
    CONSTRAINT "room_invitations_pkey" PRIMARY KEY ("room_id", "recipient_id")
);
CREATE INDEX "room_invitations_recipient_id_seen_at_idx" ON "room_invitations"("recipient_id", "seen_at");
