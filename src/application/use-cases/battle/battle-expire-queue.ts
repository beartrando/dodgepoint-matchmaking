import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";

/**
 * Набирающиеся битвы, по которым дольше queueTtl не было heartbeat
 * (игрок ушёл, а сигнал Leave потерялся — например, при перезапуске streaming),
 * переводятся в TIMEOUT и выпадают из очереди.
 */
export class BattleExpireQueueUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        /** Срок жизни набирающейся битвы без heartbeat, с. */
        private readonly queueTtl: number,
    ) {
    }

    async execute(now: Date = new Date()): Promise<BattleId[]> {
        return this.battleRepository.expireQueue(new Date(now.getTime() - this.queueTtl * 1000));
    }
}

export default BattleExpireQueueUseCase;
