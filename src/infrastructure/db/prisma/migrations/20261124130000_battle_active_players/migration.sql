-- AlterTable
ALTER TABLE "battles" ADD COLUMN     "active_player_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];


-- Backfill: в существующих битвах активны все вошедшие игроки.
UPDATE "battles" SET "active_player_ids" = "player_ids";
