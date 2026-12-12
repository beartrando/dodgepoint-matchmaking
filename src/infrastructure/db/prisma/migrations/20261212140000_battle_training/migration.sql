-- AlterTable: тренировка (TASK-2) — личная битва игрока с ботами, подбор её не видит.
ALTER TABLE "battles" ADD COLUMN     "training" BOOLEAN NOT NULL DEFAULT false;
