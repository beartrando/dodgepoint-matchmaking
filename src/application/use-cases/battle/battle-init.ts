import BattleRepository from "../../../domain/battle/battle.repository";
import BattleEntity from "../../../domain/battle/battle.entity";
import JobService from "../../../infrastructure/job/service";
import {NotFoundError} from "@shared/errors";
import MatchmakingProtoMapper from "../../../infrastructure/grpc/mappers/matchmaking.proto.mapper";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";

/** Сообщение bot.connecting-request: посадить бота slot из пула бот-сервиса в битву. */
export type BotConnectingRequest = { battleId: string; slot: number };

/** Сообщение bot.leave-request этому боту (DODGEPOINT-39): уступить место людям. */
export type BotYieldRequest = { battleId: string; profileId: string };

/** Боты уступают места людям: топик команды выйти, размер битвы, сколько мест держать свободными. */
export type BotYieldConfig = { topic: string; battleSize: number; freeSlots: number };

/** Сколько неудачных входов (битву заняли) допускается до создания своей битвы. */
const JOIN_ATTEMPTS = 3;
/**
 * Предел раундов «найти неполную → войти или создать». Отказ в создании (битву создал
 * параллельный Init) неудачей входа не считается, раунды ограничивают цикл при всплеске.
 */
const MAX_ROUNDS = 10;

/**
 * Вход в битву (initBattle). Matchmaking держит очередь неполных битв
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
 * Бот сообщает о себе сам (type = Bot): при входе и создании битвы он попадает
 * в bot_ids битвы. Признаку доверяем.
 *
 * Боты в битве (DODGEPOINT-14): когда битву создаёт человек, matchmaking шлёт
 * battleBots запросов bot.connecting-request ({battleId, slot}); боты входят
 * в неё по battleId, первый же бот добирает битву до старта. Пул ботов общий
 * (DODGEPOINT-39): в новую битву заходят только свободные боты.
 *
 * Боты уступают места (DODGEPOINT-39, [botYield]): после каждого входа, если
 * свободных мест меньше freeSlots, а в битве есть боты, лишним ботам уходит
 * bot.leave-request {battleId, profileId} — последние вошедшие первыми. Выбор
 * детерминирован: повтор до того, как бот вышел, просит выйти того же бота.
 *
 * Повторный Init игрока, ждущего в набирающейся битве, — heartbeat очереди
 * (клиент опрашивает initBattle раз в секунду).
 *
 * О входе engine узнаёт из Kafka matchmaking.matched (BattleMatched): битва CREATED,
 * набравшая battleStartSize, уходит в engine со всеми активными игроками; в идущую
 * битву игрок добавляется тем же сообщением. На поле игрок появляется, когда
 * подключится к streaming (BattleStart); не подключившегося engine выводит по таймауту,
 * и место освобождается по engine.battle_updated.
 */
export class BattleInitUseCase {
    constructor(
        private readonly battleRepository: BattleRepository,
        private readonly jobService: JobService,
        private readonly matchmakingMatchedTopic: string,
        private readonly botConnectingRequestTopic: string = "bot.connecting-request",
        /** Сколько ботов звать в созданную битву. */
        private readonly battleBots: number = 0,
        private readonly botYield: BotYieldConfig | null = null,
    ) {
    }

    async execute(
        profileId: ProfileId,
        battleId?: BattleId | null,
        type: ParticipantTypeEnum | null = null,
    ): Promise<BattleEntity> {
        if (battleId) {
            const existing = await this.battleRepository.findById(battleId);

            if (existing?.activePlayerIds.some(id => id.equals(profileId))) {
                return this.touched(existing, profileId);
            }

            const battle = await this.join(profileId, battleId, type);

            if (!battle) {
                throw new NotFoundError('battle ' + battleId.value);
            }

            return battle;
        }

        const current = await this.battleRepository.findActiveByProfileId(profileId);

        if (current) {
            return this.touched(current, profileId);
        }

        let failedJoins = 0;

        for (let round = 0; round < MAX_ROUNDS && failedJoins < JOIN_ATTEMPTS; round++) {
            const candidate = await this.battleRepository.findIncompleteForProfile(profileId);

            if (candidate) {
                const battle = await this.join(profileId, candidate.id, type);

                if (battle) {
                    return battle;
                }

                failedJoins++;
                continue;
            }

            const created = await this.battleRepository.createIfNoIncomplete(BattleEntity.createNew(profileId, type), profileId);

            if (created) {
                return this.withBots(created, type);
            }
        }

        return this.withBots(await this.battleRepository.save(BattleEntity.createNew(profileId, type)), type);
    }

    /** Битву создал человек — позвать в неё ботов. */
    private async withBots(battle: BattleEntity, type: ParticipantTypeEnum | null): Promise<BattleEntity> {
        if (type === ParticipantTypeEnum.Bot) {
            return battle;
        }

        for (let slot = 0; slot < this.battleBots; slot++) {
            const request: BotConnectingRequest = {battleId: battle.id.value, slot};

            await this.jobService.enqueue(this.botConnectingRequestTopic, request);
        }

        return battle;
    }

    /** Игрок ждёт в набирающейся битве: heartbeat продлевает её жизнь в очереди. */
    private async touched(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity> {
        if (battle.status.value === BattleStatusEnum.Created) {
            await this.battleRepository.touchQueue([{battleId: battle.id, profileId}]);
        }

        return battle;
    }

    private async join(
        profileId: ProfileId,
        battleId: BattleId,
        type: ParticipantTypeEnum | null,
    ): Promise<BattleEntity | null> {
        const result = await this.battleRepository.join(profileId, battleId, type);

        if (!result) {
            return null;
        }

        const {battle, previousStatus} = result;

        await this.yieldToHumans(battle);

        if (previousStatus === BattleStatusEnum.Matched) {
            // Добор в идущую битву.
            await this.matched(battle, [profileId]);
        } else if (battle.status.value === BattleStatusEnum.Matched) {
            // Битва набрала battleStartSize — старт со всеми, кто сейчас в ней.
            await this.matched(battle, battle.activePlayerIds);
        }

        return battle;
    }

    /** Свободных мест меньше freeSlots — лишние боты выходят (последние вошедшие первыми). */
    private async yieldToHumans(battle: BattleEntity): Promise<void> {
        if (!this.botYield) {
            return;
        }

        const {topic, battleSize, freeSlots} = this.botYield;
        const excess = battle.activePlayerIds.length - (battleSize - freeSlots);

        if (excess <= 0) {
            return;
        }

        const bots = battle.activePlayerIds.filter(id => battle.botIds.some(bot => bot.equals(id)));

        for (const bot of bots.slice(-excess).reverse()) {
            const request: BotYieldRequest = {battleId: battle.id.value, profileId: bot.value};

            await this.jobService.enqueue(topic, request);
        }
    }

    private async matched(battle: BattleEntity, joined: ProfileId[]): Promise<void> {
        await this.jobService.enqueue(
            this.matchmakingMatchedTopic,
            MatchmakingProtoMapper.toMatched(battle, joined),
        );
    }
}

export default BattleInitUseCase;
