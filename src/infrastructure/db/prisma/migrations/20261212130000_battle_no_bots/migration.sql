-- AlterTable: битва «без ботов» (TASK-21) — ботов не зовут, бот в неё не входит.
ALTER TABLE "battles" ADD COLUMN     "no_bots" BOOLEAN NOT NULL DEFAULT false;
