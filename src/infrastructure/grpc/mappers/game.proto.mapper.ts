import * as battleProto from "../../../contracts/proto/battle";
import GameEnum from "../../../domain/battle/enums/game.enum";

/** Игра клиента (TASK-60); неизвестное значение — Dodgepoint. */
export class GameProtoMapper {
    static toDomain(game: battleProto.Game | undefined): GameEnum {
        return game === battleProto.Game.GAME_SPIN_SWORD ? GameEnum.SpinSword : GameEnum.Dodgepoint;
    }

    static toProto(game: GameEnum): battleProto.Game {
        return game === GameEnum.SpinSword ? battleProto.Game.GAME_SPIN_SWORD : battleProto.Game.GAME_DODGEPOINT;
    }
}

export default GameProtoMapper;
