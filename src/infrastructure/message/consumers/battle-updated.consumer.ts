import * as battleProto from "../../../contracts/proto/battle";
import logger from "@shared/logger";
import UseCaseInterface from "../interfaces/use-case.interface";
import BattleUpdatedUseCase from "../../../application/use-cases/battle/battle-updated";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatusProtoMapper from "../../grpc/mappers/battle/battle-status.proto.mapper";

const DEPARTED = new Set([
    battleProto.ParticipantState.PARTICIPANT_ELIMINATED,
    battleProto.ParticipantState.PARTICIPANT_LEFT,
]);

/** engine.battle_updated → освобождение мест ушедших участников. */
export class BattleUpdatedConsumer implements UseCaseInterface<battleProto.BattleObject> {
    constructor(
        private readonly battleUpdatedUseCase: BattleUpdatedUseCase,
    ) {
    }

    async execute(topic: string, partition: number, messages: battleProto.BattleObject[]): Promise<void> {
        // по порядку: ошибка одного сообщения логируется и не мешает остальным
        for (const message of messages) {
            await this.handle(message);
        }
    }

    private async handle(message: battleProto.BattleObject): Promise<void> {
        try {
            if (!message.id) {
                return;
            }

            await this.battleUpdatedUseCase.execute({
                battleId: new BattleId(message.id),
                status: BattleStatusProtoMapper.toDomain(message.status).value,
                departedIds: (message.participants ?? [])
                    .filter(p => DEPARTED.has(p.state))
                    .map(p => new ProfileId(p.profileId)),
            });
        } catch (error) {
            logger.error(`[Kafka] Failed to process battle update`, {rawValue: message.id, error});
        }
    }
}

export default BattleUpdatedConsumer;
