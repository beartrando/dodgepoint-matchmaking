import {Battle} from "@prisma/client";

import BattleEntity from "../../../domain/battle/battle.entity";
import BattlePlayerIds from "../../../domain/battle/value-objects/battle-player-ids.vo";
import BattleStatusMapper from "./battle/status.mapper";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import GameEnum from "../../../domain/battle/enums/game.enum";

/**
 * left_player_ids меняют только join и leave (TASK-19), joined_at — только join (TASK-43):
 * save их не перезаписывает.
 */
type BattleSaveData = Omit<
    Battle,
    "createdAt" | "updatedAt" | "leftPlayerIds" | "joinedAt"
>;

export class BattleDbMapper {

    static toPersistence(battle: BattleEntity): BattleSaveData {
        return {
            id: battle.id.value,
            playerIds: battle.playerIds.value.map((id: ProfileId) => id.value),
            activePlayerIds: battle.activePlayerIds.map((id: ProfileId) => id.value),
            botIds: battle.botIds.map((id: ProfileId) => id.value),
            humansSeen: battle.humansSeen,
            humanlessSince: battle.humanlessSince,
            status: BattleStatusMapper.toPersistence(battle.status),
            noBots: battle.noBots,
            training: battle.training,
            game: battle.game,
        };
    }

    static toDomain(battle: Battle): BattleEntity {
        return BattleEntity.create({
            id: new BattleId(battle.id),
            playerIds: new BattlePlayerIds(battle.playerIds.map((id: string) => new ProfileId(id))),
            activePlayerIds: battle.activePlayerIds.map((id: string) => new ProfileId(id)),
            botIds: battle.botIds.map((id: string) => new ProfileId(id)),
            humansSeen: battle.humansSeen,
            humanlessSince: battle.humanlessSince,
            status: BattleStatusMapper.toDomain(battle.status),
            createdAt: battle.createdAt,
            updatedAt: battle.updatedAt,
            noBots: battle.noBots,
            training: battle.training,
            game: battle.game as GameEnum,
        });
    }
}

export default BattleDbMapper;
