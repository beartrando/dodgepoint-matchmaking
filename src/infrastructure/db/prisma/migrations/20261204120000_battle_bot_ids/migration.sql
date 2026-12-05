-- AlterTable: боты битвы (сами сообщают о себе при входе, DODGEPOINT-10).
ALTER TABLE "battles" ADD COLUMN     "bot_ids" TEXT[] DEFAULT ARRAY[]::TEXT[];
