-- AlterTable: явно вышедшие игроки (TASK-19). Запоздавший Init с battleId
-- не возвращает их в битву; вернуться можно только с rejoin.
ALTER TABLE "battles" ADD COLUMN     "left_player_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
