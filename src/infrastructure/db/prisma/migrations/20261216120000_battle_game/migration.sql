-- TASK-60: игра клиента на битве; существующие битвы — Dodgepoint.
CREATE TYPE "Game" AS ENUM ('Dodgepoint', 'SpinSword');

ALTER TABLE "battles" ADD COLUMN "game" "Game" NOT NULL DEFAULT 'Dodgepoint';
