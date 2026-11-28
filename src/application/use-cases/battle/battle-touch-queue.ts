import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";

export type BattlePresence = { battleId: BattleId; profileId: ProfileId };

/** Heartbeat очереди: игроки на связи продлевают жизнь своих набирающихся битв. */
export class BattleTouchQueueUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
    ) {
    }

    async execute(presences: BattlePresence[]): Promise<void> {
        await this.battleRepository.touchQueue(presences);
    }
}

export default BattleTouchQueueUseCase;
