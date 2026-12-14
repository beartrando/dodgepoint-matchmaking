import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import JobService from "../../../infrastructure/job/service";
import logger from "@shared/logger";

export type BattleUpdate = {
    battleId: BattleId;
    status: BattleStatusEnum;
    /** Участники, покинувшие битву (вышли или выбыли). */
    departedIds: ProfileId[];
};

/** Куда отправлять команду закрытия битвы в engine (matchmaking.battle-close). */
export type BattleCloser = {
    jobService: Pick<JobService, "enqueue">;
    topic: string;
};

/**
 * Обновление битвы из engine: ушедшие участники освобождают места
 * (битва снова неполная и попадает в очередь добора), завершённая битва
 * убирается из очереди.
 *
 * Идущая в engine битва, которую matchmaking уже завершил или не знает
 * (зомби, TASK-35/TASK-44), закрывается командой в engine: иначе она тикает
 * вечно и держит ботов пула занятыми.
 */
export class BattleUpdatedUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly closer?: BattleCloser,
    ) {
    }

    async execute(update: BattleUpdate): Promise<void> {
        if (update.status === BattleStatusEnum.Finished || update.status === BattleStatusEnum.Cancelled) {
            await this.battleRepository.close(update.battleId, update.status);
            return;
        }

        if (this.closer && await this.closedHere(update.battleId)) {
            logger.warn({battleId: update.battleId.value, status: update.status}, "engine battle is closed in matchmaking: close it in engine");
            await this.closer.jobService.enqueue(this.closer.topic, {battleId: update.battleId.value});
            return;
        }

        await this.battleRepository.removeActive(update.battleId, update.departedIds);
    }

    /** matchmaking битву не ведёт: её нет или она уже завершена. */
    private async closedHere(battleId: BattleId): Promise<boolean> {
        const battle = await this.battleRepository.findById(battleId);

        return !battle
            || battle.status.value === BattleStatusEnum.Finished
            || battle.status.value === BattleStatusEnum.Cancelled
            || battle.status.value === BattleStatusEnum.TimeOut;
    }
}

export default BattleUpdatedUseCase;
