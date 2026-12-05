-- AlterTable: выход ботов из битвы без людей решает matchmaking (DODGEPOINT-24).
ALTER TABLE "battles" ADD COLUMN     "humans_seen" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "humanless_since" TIMESTAMP(3),
ADD COLUMN     "bots_leave_requested_at" TIMESTAMP(3);

-- Идущие битвы: люди считаются бывшими, если среди игроков есть кто-то не из bot_ids.
UPDATE "battles"
SET "humans_seen" = true
WHERE NOT ("player_ids" <@ "bot_ids");
