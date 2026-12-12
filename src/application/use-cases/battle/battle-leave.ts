import BattleRepository from "../../../domain/battle/battle.repository";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import MatchmakingProtoMapper from "../../../infrastructure/grpc/mappers/matchmaking.proto.mapper";

/**
 * Явный выход игрока (TASK-19) — единственный путь выхода клиента (HTTP battle/leave).
 *
 *  - Набирающаяся (CREATED) битва: игрок убирается из очереди, опустевшая битва отменяется.
 *  - Сформированная или идущая (MATCHED): игрок убирается из активных, место освобождается
 *    для добора, а выход уходит в engine тем же топиком matchmaking.matched
 *    (left_player_ids) — после приёма игрока, а не раньше: топик один, порядок сохраняется.
 *    engine выводит и подключившегося, и принятого, но ещё не подключившегося.
 *
 * Игрок отмечается вышедшим: запоздавший Init с battleId (heartbeat очереди) его в битву
 * не возвращает, вернуться можно только с rejoin. Повтор выхода ничего не меняет.
 *
 * @returns true — игрок был в битве и вышел.
 */
export class BattleLeaveUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly jobService: JobService,
        private readonly matchmakingMatchedTopic: string,
    ) {
    }

    async execute(profileId: ProfileId, battleId: BattleId): Promise<boolean> {
        const result = await this.battleRepository.leave(profileId, battleId);

        if (!result) {
            return false;
        }

        if (result.previousStatus === BattleStatusEnum.Matched) {
            await this.jobService.enqueue(
                this.matchmakingMatchedTopic,
                MatchmakingProtoMapper.toMatched(result.battle, [], [profileId]),
            );
        }

        return true;
    }
}

export default BattleLeaveUseCase;
