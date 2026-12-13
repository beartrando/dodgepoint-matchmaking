import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import JobService from "../../../infrastructure/job/service";
import type {SqlExecutor} from "@shared/pg-boss-manager";

/** Сообщение matchmaking.battle-close: engine завершить битву. */
export type BattleCloseCommandMessage = { battleId: string };

/**
 * Завершение битвы без людей (TASK-32). В идущей битве люди были, и уже timeout
 * секунд их нет (отсчёт humanless_since ведут join, leave и removeActive, см.
 * trackHumanless): битва переходит в FINISHED, вход в неё закрыт, и в той же
 * транзакции ставится команда engine — matchmaking.battle-close. Engine завершает
 * битву, боты по снимку FINISHED её забывают.
 */
export class BattleCloseHumanlessUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly jobService: JobService,
        private readonly battleCloseTopic: string,
        /** Сколько секунд подряд без людей, с. */
        private readonly timeout: number,
    ) {
    }

    async execute(now: Date = new Date()): Promise<BattleId[]> {
        return this.battleRepository.closeHumanless(
            new Date(now.getTime() - this.timeout * 1000),
            async (battleId, tx) => {
                const message: BattleCloseCommandMessage = {battleId: battleId.value};

                await this.jobService.enqueueTx(this.battleCloseTopic, message, tx as SqlExecutor);
            },
        );
    }
}

export default BattleCloseHumanlessUseCase;
