import logger from "@shared/logger";
import UseCaseInterface from "../interfaces/use-case.interface";
import BattleUpdatedUseCase from "../../../application/use-cases/battle/battle-updated";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";

/**
 * engine.battle_terminated → битва убирается из очереди добора. Причина (завершение
 * или отмена) здесь неизвестна, поэтому битва закрывается как CANCELLED; итоговый
 * FINISHED приходит в engine.battle_updated и по приоритету перезаписывает CANCELLED.
 */
export class BattleTerminatedConsumer implements UseCaseInterface<{ battleId: string }> {
    constructor(
        private readonly battleUpdatedUseCase: BattleUpdatedUseCase,
    ) {
    }

    async execute(topic: string, partition: number, messages: { battleId: string }[]): Promise<void> {
        // по порядку: ошибка одного сообщения логируется и не мешает остальным
        for (const message of messages) {
            await this.handle(message);
        }
    }

    private async handle(message: { battleId: string }): Promise<void> {
        try {
            if (!message.battleId) {
                return;
            }

            await this.battleUpdatedUseCase.execute({
                battleId: new BattleId(message.battleId),
                status: BattleStatusEnum.Cancelled,
                departedIds: [],
            });
        } catch (error) {
            logger.error(`[Kafka] Failed to process battle termination`, {rawValue: message.battleId, error});
        }
    }
}

export default BattleTerminatedConsumer;
