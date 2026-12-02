import * as engineProto from "../../../contracts/proto/engine";
import BattleRepository from "../../../domain/battle/battle.repository";
import BattleEntity from "../../../domain/battle/battle.entity";
import JobService from "../../../infrastructure/job/service";
import OrchestrationClient from "../../../infrastructure/grpc/clients/orchestration.client";
import {NotFoundError} from "@shared/errors";
import logger from "@shared/logger";
import MatchmakingProtoMapper from "../../../infrastructure/grpc/mappers/matchmaking.proto.mapper";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";

/** Сколько неудачных входов (битву заняли, engine отказал) допускается до создания своей битвы. */
const JOIN_ATTEMPTS = 3;
/**
 * Предел раундов «найти неполную → войти или создать». Отказ в создании (битву создал
 * параллельный Init) неудачей входа не считается, раунды ограничивают цикл при всплеске.
 */
const MAX_ROUNDS = 10;

/**
 * Подбор битвы для игрока. Matchmaking держит очередь неполных битв
 * (набирающихся CREATED и идущих MATCHED) и докидывает в них игроков по мере поступления.
 *
 *  1. Если указан battleId — вход именно в эту битву (если игрок уже активен в ней —
 *     она возвращается; выбывший или ушедший возвращается в неё как новый участник).
 *  2. Если игрок уже активен в битве — она и возвращается.
 *  3. Иначе — вход в самую старую неполную битву, где игрок ещё не был.
 *  4. Если таких нет — создаётся новая битва. Создание сериализовано
 *     (createIfNoIncomplete): если параллельный Init уже создал битву, игрок входит в неё.
 *     Если войти так и не удалось (JOIN_ATTEMPTS неудачных входов или MAX_ROUNDS раундов),
 *     битва создаётся без проверки.
 *
 * При входе: битва CREATED, набравшая battleStartSize, уходит в engine
 * (matchmaking.matched) и стартует; в идущую битву игрок добавляется
 * через orchestration → engine.Join.
 */
export class BattleInitUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly jobService: JobService,
        private readonly orchestrationClient: OrchestrationClient,
        private readonly matchmakingMatchedTopic: string,
    ) {
    }

    async execute(profileId: ProfileId, battleId?: BattleId | null): Promise<BattleEntity> {
        if (battleId) {
            const existing = await this.battleRepository.findById(battleId);

            if (existing?.activePlayerIds.some(id => id.equals(profileId))) {
                return existing;
            }

            const battle = await this.join(profileId, battleId);

            if (!battle) {
                throw new NotFoundError('battle ' + battleId.value);
            }

            return battle;
        }

        const current = await this.battleRepository.findActiveByProfileId(profileId);

        if (current) {
            return current;
        }

        let failedJoins = 0;

        for (let round = 0; round < MAX_ROUNDS && failedJoins < JOIN_ATTEMPTS; round++) {
            const candidate = await this.battleRepository.findIncompleteForProfile(profileId);

            if (candidate) {
                const battle = await this.join(profileId, candidate.id);

                if (battle) {
                    return battle;
                }

                failedJoins++;
                continue;
            }

            const created = await this.battleRepository.createIfNoIncomplete(BattleEntity.createNew(profileId), profileId);

            if (created) {
                return created;
            }
        }

        return this.battleRepository.save(BattleEntity.createNew(profileId));
    }

    private async join(profileId: ProfileId, battleId: BattleId): Promise<BattleEntity | null> {
        const result = await this.battleRepository.join(profileId, battleId);

        if (!result) {
            return null;
        }

        const {battle, previousStatus, rejoined} = result;

        if (previousStatus === BattleStatusEnum.Matched) {
            return this.joinRunning(profileId, battle, rejoined);
        }

        if (battle.status.value === BattleStatusEnum.Matched) {
            await this.jobService.enqueue(
                this.matchmakingMatchedTopic,
                MatchmakingProtoMapper.toProto(battle),
            );
        }

        return battle;
    }

    /** Добор в идущую битву: если engine не принял игрока, вход откатывается. */
    private async joinRunning(profileId: ProfileId, battle: BattleEntity, rejoined: boolean): Promise<BattleEntity | null> {
        try {
            const response = await this.orchestrationClient.joinBattle(engineProto.BattleJoinRequest.create({
                battleId: battle.id.value,
                profileId: profileId.value,
            }));

            if (response?.battle) {
                return battle;
            }

            logger.warn(`engine rejected join to battle ${battle.id.value}`, response?.error);
        } catch (err) {
            logger.error({err}, `join to running battle ${battle.id.value} failed`);
        }

        await this.battleRepository.revertJoin(profileId, battle.id, rejoined);

        return null;
    }
}

export default BattleInitUseCase;
