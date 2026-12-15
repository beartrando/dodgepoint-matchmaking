import BattleEntity from "./battle.entity";
import BattleId from "./value-objects/battle-id.vo";
import ProfileId from "../profile/value-objects/profile-id.vo";
import BattleStatusEnum from "./enums/battle-status.enum";
import ParticipantTypeEnum from "./enums/participant-type.enum";
import GameEnum from "./enums/game.enum";

/** Результат присоединения: битва после входа и её статус до входа. */
export type BattleJoinResult = {
    battle: BattleEntity;
    previousStatus: BattleStatusEnum;
};

/** Результат явного выхода: битва после выхода и её статус до выхода. */
export type BattleLeaveResult = BattleJoinResult;

/**
 * Отправка команды о закрытой битве в той же транзакции, что и закрытие.
 * tx — транзакция хранилища (для Prisma — Prisma.TransactionClient); ошибка
 * откатывает закрытие.
 */
export type BattleCloseCommand = (battleId: BattleId, tx: unknown) => Promise<void>;

export interface BattleRepository {

    findById(id: BattleId): Promise<BattleEntity | null>;

    save(battle: BattleEntity): Promise<BattleEntity>;

    /** Битва (CREATED или MATCHED), в которой игрок сейчас активен. */
    /** game — только битвы этой игры (TASK-60); null — любой. */
    findActiveByProfileId(profileId: ProfileId, game?: GameEnum | null): Promise<BattleEntity | null>;

    /**
     * Самая старая неполная битва (CREATED или MATCHED), где игрок сейчас не активен;
     * участвовал ли он в ней раньше — неважно (TASK-33). noBotsOnly — только битвы
     * «без ботов» (TASK-39); иначе подходят любые, в том числе «без ботов».
     */
    findIncompleteForProfile(profileId: ProfileId, noBotsOnly?: boolean, game?: GameEnum | null): Promise<BattleEntity | null>;

    /**
     * Создать битву, только если для игрока нет неполной битвы (для битвы «без ботов» —
     * неполной битвы «без ботов», TASK-39). Проверка и создание
     * сериализованы между экземплярами: null — неполная битва появилась (её создал
     * параллельный Init), в неё нужно входить.
     */
    createIfNoIncomplete(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity | null>;

    /**
     * Атомарно посадить игрока в неполную битву; null — не получилось (заполнена,
     * закончилась, игрок в ней уже активен, игрок вышел из неё сам, а rejoin не задан).
     * Выбывший может вернуться; вышедший сам — только с rejoin (TASK-19), тогда отметка выхода снимается.
     * Бот (type = Bot) дописывается в bot_ids. Вошёл человек — люди в битве были,
     * отсчёт «только боты» сброшен (trackHumanless).
     */
    join(profileId: ProfileId, battleId: BattleId, type: ParticipantTypeEnum | null, rejoin?: boolean): Promise<BattleJoinResult | null>;

    /**
     * Исключить ушедших игроков из активных: место освобождается для добора.
     * Остались только боты, а люди были — начинается отсчёт «только боты» (trackHumanless).
     */
    removeActive(battleId: BattleId, profileIds: ProfileId[]): Promise<void>;

    /**
     * Перевести битву в терминальный статус с учётом приоритета статусов
     * (BattleStatus.overwritableStatuses): FINISHED главнее CANCELLED и TIMEOUT.
     */
    close(battleId: BattleId, status: BattleStatusEnum): Promise<void>;

    /**
     * Явный выход (TASK-19): игрок убирается из активных набирающейся (CREATED) или
     * идущей (MATCHED) битвы и отмечается вышедшим (в истории player_ids он остаётся).
     * Опустевшая CREATED-битва отменяется; в MATCHED — отсчёт «только боты», как removeActive.
     * null — игрок в этой битве не активен (повтор, битва закончилась): ничего не меняется.
     */
    leave(profileId: ProfileId, battleId: BattleId): Promise<BattleLeaveResult | null>;

    /** Heartbeat (повторный Init): отметить, что игроки ждут в своих набирающихся битвах. */
    touchQueue(presences: Array<{ battleId: BattleId; profileId: ProfileId }>): Promise<void>;

    /** Набирающиеся битвы без heartbeat с момента since переводятся в TIMEOUT; возвращаются их id. */
    expireQueue(since: Date): Promise<BattleId[]>;

    /**
     * Завершить идущие (MATCHED) битвы, где людей нет с момента since или раньше
     * (TASK-32): FINISHED, активных нет. Для каждой в той же транзакции вызывается
     * command; его ошибка откатывает всё — следующая проверка повторит. Закрытие и
     * join одной битвы — по одному UPDATE под блокировкой строки: проходит что-то одно.
     */
    closeHumanless(since: Date, command: BattleCloseCommand): Promise<BattleId[]>;
}

export default BattleRepository;
