-- TASK-32: битву без людей завершает matchmaking, команды ботам выйти (bot.leave-request) больше нет.
ALTER TABLE "battles" DROP COLUMN "bots_leave_requested_at";
