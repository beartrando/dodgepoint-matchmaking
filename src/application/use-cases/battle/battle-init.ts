import BattleRepository from "../../../domain/battle/battle.repository";
import BattleEntity from "../../../domain/battle/battle.entity";
import JobService from "../../../infrastructure/job/service";
import {NotFoundError} from "@shared/errors";
import MatchmakingProtoMapper from "../../../infrastructure/grpc/mappers/matchmaking.proto.mapper";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleStatus from "../../../domain/battle/value-objects/battle-status.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import GameEnum from "../../../domain/battle/enums/game.enum";
import type {BattleFlowObserver} from "../../../infrastructure/telemetry/battle-flow.metrics";

/** Сообщение bot.connecting-request: посадить бота slot из пула бот-сервиса в битву. */
export type BotConnectingRequest = { battleId: string; slot: number };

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
 *     она возвращается; выбывший возвращается в неё как новый участник). Вышедший сам
 *     (TASK-19) возвращается только с rejoin: без него Init — NOT_FOUND, чтобы
 *     запоздавший heartbeat после выхода не вернул игрока в очередь.
 *  2. Если игрок уже активен в битве — она и возвращается.
 *  3. Иначе — вход в самую старую неполную битву, участвовал ли в ней игрок раньше
 *     или нет (TASK-33): «Играть» — новое намерение, поэтому вход с rejoin и отметка
 *     выхода не мешает.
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
 * Боты уходят с арены сами (TASK-21): от 15 участников каждый бот раз в 5 с решает,
 * уйти ли (бот-сервис). «Без ботов» (noBots, TASK-39): игрок входит в самую старую неполную
 * битву «без ботов», нет такой — создаётся новая (сериализовано, как обычная) и сразу уходит
 * в engine. Ботов в неё не зовут, бот в неё не входит; обычное «Играть» в неё попадает.
 *
 * Тренировка (training, TASK-2): всегда новая личная битва, сразу уходит в engine, в неё
 * зовут ботов (в engine они не стреляют). Подбор её не видит, другой человек в неё не входит.
 *
 * Игра (game, TASK-60): человек находит и создаёт только битвы своей игры; активная битва
 * другой игры не возвращается (её участник выйдет по таймауту engine). Бот входит по battleId
 * и игру не выбирает.
 *
 * Повторный Init игрока, ждущего в набирающейся битве, — heartbeat очереди
 * (клиент опрашивает initBattle раз в секунду).
 *
 * Повторный Init игрока, который по данным matchmaking уже в сформированной битве, —
 * признак, что engine его приём не подтвердил (иначе orchestration нашла бы идущую битву
 * в battle). Сообщение matchmaking.matched отправляется заново (TASK-17); для engine
 * повтор безвреден: битва не создаётся второй раз, активный участник не трогается.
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
        private readonly flow?: BattleFlowObserver,
    ) {
    }

    async execute(
        profileId: ProfileId,
        battleId?: BattleId | null,
        type: ParticipantTypeEnum | null = null,
        rejoin: boolean = false,
        noBots: boolean = false,
        training: boolean = false,
        game: GameEnum = GameEnum.Dodgepoint,
    ): Promise<BattleEntity> {
        const bot = type === ParticipantTypeEnum.Bot;
        const ofGame = bot ? null : game;

        if (battleId) {
            const existing = await this.battleRepository.findById(battleId);

            if (existing?.activePlayerIds.some(id => id.equals(profileId))) {
                return this.touched(existing, profileId);
            }

            const battle = await this.join(profileId, battleId, type, rejoin);

            if (!battle) {
                this.flow?.step("rejected", battleId.value, profileId.value);
                throw new NotFoundError('battle ' + battleId.value);
            }

            return battle;
        }

        const current = await this.battleRepository.findActiveByProfileId(profileId, ofGame);

        if (current) {
            return this.touched(current, profileId);
        }

        if (type !== ParticipantTypeEnum.Bot) {
            if (training) {
                return this.withBots(await this.startAlone(BattleEntity.createNew(profileId, type, false, true, game)), type);
            }

        }

        const onlyNoBots = noBots && type !== ParticipantTypeEnum.Bot;
        let failedJoins = 0;

        for (let round = 0; round < MAX_ROUNDS && failedJoins < JOIN_ATTEMPTS; round++) {
            const candidate = await this.battleRepository.findIncompleteForProfile(profileId, onlyNoBots, ofGame);

            if (candidate) {
                const battle = await this.join(profileId, candidate.id, type, true);

                if (battle) {
                    return battle;
                }

                failedJoins++;
                continue;
            }

            const created = await this.battleRepository.createIfNoIncomplete(this.newBattle(profileId, type, onlyNoBots, game), profileId);

            if (created) {
                return this.opened(created, profileId, type);
            }
        }

        return this.opened(await this.battleRepository.save(this.newBattle(profileId, type, onlyNoBots, game)), profileId, type);
    }

    /**
     * Новая битва для подбора. «Без ботов» (TASK-39) второго игрока не ждёт — сразу
     * MATCHED и уходит в engine; следующий «без ботов» входит в неё добором.
     */
    private newBattle(profileId: ProfileId, type: ParticipantTypeEnum | null, noBots: boolean, game: GameEnum): BattleEntity {
        const battle = BattleEntity.createNew(profileId, type, noBots, false, game);

        if (noBots) {
            battle.status = new BattleStatus(BattleStatusEnum.Matched);
        }

        return battle;
    }

    /** Битва создана подбором: «без ботов» — в engine, обычная — в очередь, ботов зовут. */
    private async opened(battle: BattleEntity, profileId: ProfileId, type: ParticipantTypeEnum | null): Promise<BattleEntity> {
        if (battle.noBots) {
            await this.matched(battle, battle.activePlayerIds);
            this.flow?.step("matched", battle.id.value, profileId.value);

            return battle;
        }

        this.flow?.step("queued", battle.id.value, profileId.value);

        return this.withBots(battle, type);
    }

    /**
     * Тренировка (TASK-2): всегда своя новая битва, без поиска неполных. Второго игрока
     * не ждём — битва сразу уходит в engine (MATCHED).
     */
    private async startAlone(created: BattleEntity): Promise<BattleEntity> {
        created.status = new BattleStatus(BattleStatusEnum.Matched);

        const battle = await this.battleRepository.save(created);

        await this.matched(battle, battle.activePlayerIds);
        battle.activePlayerIds.forEach(id => this.flow?.step("matched", battle.id.value, id.value));

        return battle;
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

    /**
     * Игрок уже в битве. Набирается — heartbeat продлевает её жизнь в очереди;
     * сформирована — engine приём не подтвердил, сообщение отправляется заново.
     */
    private async touched(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity> {
        if (battle.status.value === BattleStatusEnum.Created) {
            await this.battleRepository.touchQueue([{battleId: battle.id, profileId}]);
        } else if (battle.status.value === BattleStatusEnum.Matched) {
            await this.matched(battle, [profileId]);
            this.flow?.step("republished", battle.id.value, profileId.value);
        }

        return battle;
    }

    private async join(
        profileId: ProfileId,
        battleId: BattleId,
        type: ParticipantTypeEnum | null,
        rejoin: boolean = false,
    ): Promise<BattleEntity | null> {
        const result = await this.battleRepository.join(profileId, battleId, type, rejoin);

        if (!result) {
            return null;
        }

        const {battle, previousStatus} = result;

        if (previousStatus === BattleStatusEnum.Matched) {
            // Добор в идущую битву.
            await this.matched(battle, [profileId]);
            this.flow?.step("joined", battle.id.value, profileId.value);
        } else if (battle.status.value === BattleStatusEnum.Matched) {
            // Битва набрала battleStartSize — старт со всеми, кто сейчас в ней.
            await this.matched(battle, battle.activePlayerIds);
            battle.activePlayerIds.forEach(id => this.flow?.step("matched", battle.id.value, id.value));
        } else {
            this.flow?.step("queued", battle.id.value, profileId.value);
        }

        return battle;
    }

    private async matched(battle: BattleEntity, joined: ProfileId[]): Promise<void> {
        await this.jobService.enqueue(
            this.matchmakingMatchedTopic,
            MatchmakingProtoMapper.toMatched(battle, joined),
        );
    }
}

export default BattleInitUseCase;
