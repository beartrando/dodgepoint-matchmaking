import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";

/**
 * Игрок ушёл, не дождавшись старта (streaming: соединение закрыто): он убирается
 * из набирающейся битвы, опустевшая битва отменяется. Из идущей битвы его
 * выводит engine по таймауту отключения.
 */
export class BattleLeaveQueueUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
    ) {
    }

    async execute(profileId: ProfileId, battleId: BattleId): Promise<boolean> {
        return this.battleRepository.leaveQueue(profileId, battleId);
    }
}

export default BattleLeaveQueueUseCase;
