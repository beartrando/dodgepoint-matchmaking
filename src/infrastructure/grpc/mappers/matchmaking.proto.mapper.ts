import * as battleProto from "../../../contracts/proto/battle";
import * as matchmakingProto from "../../../contracts/proto/matchmaking";
import BattleEntity from "../../../domain/battle/battle.entity";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatusProtoMapper from "./battle/battle-status.proto.mapper";
import GameProtoMapper from "./game.proto.mapper";

export class MatchmakingProtoMapper {
    /** Свойства битвы в том виде, в каком их знает matchmaking. Карту задаёт engine. */
    static toProperties(battle: BattleEntity): battleProto.BattleProperties {
        return battleProto.BattleProperties.create({
            id: battle.id.value,
            status: BattleStatusProtoMapper.toProto(battle.status),
            playerIds: battle.playerIds.value.map(id => id.value),
            botIds: battle.botIds.map(id => id.value),
            activePlayerIds: battle.activePlayerIds.map(id => id.value),
            createdAt: battle.createdAt,
        });
    }

    /**
     * Сообщение matchmaking.matched: свойства битвы, кого engine должен принять
     * и кто вышел сам (TASK-19).
     */
    static toMatched(battle: BattleEntity, joined: ProfileId[], left: ProfileId[] = []): matchmakingProto.BattleMatched {
        return matchmakingProto.BattleMatched.create({
            battle: MatchmakingProtoMapper.toProperties(battle),
            joinedPlayerIds: joined.map(id => id.value),
            leftPlayerIds: left.map(id => id.value),
            training: battle.training,
            game: GameProtoMapper.toProto(battle.game),
        });
    }
}

export default MatchmakingProtoMapper;
