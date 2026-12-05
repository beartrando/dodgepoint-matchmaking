import logger from "@shared/logger";
import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import JobService from "../../../infrastructure/job/service";

/** Сообщение bot.leave-request: ботам выйти из битвы. */
export type BotLeaveRequest = { battleId: string };

/**
 * Выход ботов из битвы без людей (DODGEPOINT-24). Решает matchmaking: в идущей
 * битве люди были, и humanlessLeaveDelay секунд подряд в ней только боты
 * (отсчёт ведут join и removeActive, см. trackHumanless). Тогда ботам один раз
 * уходит команда bot.leave-request; боты выходят сами, участников 0 — engine
 * завершает битву. Не удалось отправить — отметка снимается, следующая проверка повторит.
 */
export class BattleHumanlessLeaveUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly jobService: JobService,
        private readonly botLeaveRequestTopic: string,
        /** Сколько секунд подряд только боты, с. */
        private readonly leaveDelay: number,
    ) {
    }

    async execute(now: Date = new Date()): Promise<BattleId[]> {
        const claimed = await this.battleRepository.claimHumanless(new Date(now.getTime() - this.leaveDelay * 1000));
        const sent: BattleId[] = [];

        for (const battleId of claimed) {
            const message: BotLeaveRequest = {battleId: battleId.value};

            try {
                await this.jobService.enqueue(this.botLeaveRequestTopic, message);
                sent.push(battleId);
            } catch (err) {
                logger.error({err, battleId: battleId.value}, "bot leave request failed");
                await this.battleRepository.releaseHumanlessClaim(battleId);
            }
        }

        return sent;
    }
}

export default BattleHumanlessLeaveUseCase;
