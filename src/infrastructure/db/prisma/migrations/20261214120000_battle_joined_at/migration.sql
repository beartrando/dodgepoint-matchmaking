-- TASK-43: время последнего входа игрока — запоздавший battle_updated не выкидывает вернувшегося
ALTER TABLE "battles" ADD COLUMN "joined_at" JSONB NOT NULL DEFAULT '{}';
