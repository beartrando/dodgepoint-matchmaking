import BattleEntity from "./battle.entity";
import BattleId from "./value-objects/battle-id.vo";
import ProfileId from "../profile/value-objects/profile-id.vo";
import BattleStatusEnum from "./enums/battle-status.enum";

/** Результат присоединения: битва после входа, её статус до входа и был ли это возврат. */
export type BattleJoinResult = {
    battle: BattleEntity;
    previousStatus: BattleStatusEnum;
    /** Игрок уже бывал в этой битве (выбыл или ушёл) и вернулся. */
    rejoined: boolean;
};

export interface BattleRepository {

    findById(id: BattleId): Promise<BattleEntity | null>;

    save(battle: BattleEntity): Promise<BattleEntity>;

    /** Битва (CREATED или MATCHED), в которой игрок сейчас активен. */
    findActiveByProfileId(profileId: ProfileId): Promise<BattleEntity | null>;

    /** Самая старая неполная битва (CREATED или MATCHED), в которую игрок ещё не входил. */
    findIncompleteForProfile(profileId: ProfileId): Promise<BattleEntity | null>;

    /**
     * Атомарно посадить игрока в неполную битву; null — не получилось (заполнена,
     * закончилась, игрок в ней уже активен). Выбывший или ушедший может вернуться.
     */
    join(profileId: ProfileId, battleId: BattleId): Promise<BattleJoinResult | null>;

    /**
     * Откатить вход игрока (engine не принял добор). При откате возврата игрок
     * остаётся в истории битвы (player_ids), убирается только из активных.
     */
    revertJoin(profileId: ProfileId, battleId: BattleId, rejoined: boolean): Promise<void>;

    /** Исключить ушедших игроков из активных: место освобождается для добора. */
    removeActive(battleId: BattleId, profileIds: ProfileId[]): Promise<void>;

    /** Перевести битву в терминальный статус. */
    close(battleId: BattleId, status: BattleStatusEnum): Promise<void>;
}

export default BattleRepository;
