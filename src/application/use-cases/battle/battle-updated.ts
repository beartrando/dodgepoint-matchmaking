import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";

export type BattleUpdate = {
    battleId: BattleId;
    status: BattleStatusEnum;
    /** Участники, покинувшие битву (вышли или выбыли). */
    departedIds: ProfileId[];
};

/**
 * Обновление битвы из engine: ушедшие участники освобождают места
 * (битва снова неполная и попадает в очередь добора), завершённая битва
 * убирается из очереди.
 */
export class BattleUpdatedUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
    ) {
    }

    async execute(update: BattleUpdate): Promise<void> {
        if (update.status === BattleStatusEnum.Finished || update.status === BattleStatusEnum.Cancelled) {
            await this.battleRepository.close(update.battleId, update.status);
            return;
        }

        await this.battleRepository.removeActive(update.battleId, update.departedIds);
    }
}

export default BattleUpdatedUseCase;
