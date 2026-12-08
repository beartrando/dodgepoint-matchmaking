const intEnv = (name: string, fallback: number): number => {
    const value = Number(process.env[name] ?? fallback);

    if (!Number.isInteger(value)) {
        throw new Error(`${name} must be an integer, got "${process.env[name]}"`);
    }

    return value;
};

const queueTtl = intEnv("MATCHMAKING_QUEUE_TTL", 10);
const queueSweepInterval = intEnv("MATCHMAKING_QUEUE_SWEEP_INTERVAL", 5);

if (queueTtl <= 0 || queueSweepInterval <= 0) {
    throw new Error("MATCHMAKING_QUEUE_TTL and MATCHMAKING_QUEUE_SWEEP_INTERVAL must be positive");
}

const humanlessLeaveDelay = intEnv("MATCHMAKING_HUMANLESS_LEAVE_DELAY", 60);

if (humanlessLeaveDelay <= 0) {
    throw new Error("MATCHMAKING_HUMANLESS_LEAVE_DELAY must be positive");
}

const battleSize = intEnv("MATCHMAKING_BATTLE_SIZE", 20);
const battleStartSize = intEnv("MATCHMAKING_BATTLE_START_SIZE", 2);

if (battleStartSize < 2 || battleSize < battleStartSize) {
    throw new Error(
        `Matchmaking config requires 2 ≤ MATCHMAKING_BATTLE_START_SIZE (${battleStartSize}) ≤ MATCHMAKING_BATTLE_SIZE (${battleSize})`,
    );
}

const battleBots = intEnv("MATCHMAKING_BATTLE_BOTS", 10);
const botFreeSlots = intEnv("MATCHMAKING_BOT_FREE_SLOTS", 2);

if (botFreeSlots < 0 || botFreeSlots >= battleSize) {
    throw new Error(`Matchmaking config requires 0 ≤ MATCHMAKING_BOT_FREE_SLOTS (${botFreeSlots}) < MATCHMAKING_BATTLE_SIZE (${battleSize})`);
}

if (battleBots < 0 || battleBots >= battleSize) {
    throw new Error(`Matchmaking config requires 0 ≤ MATCHMAKING_BATTLE_BOTS (${battleBots}) < MATCHMAKING_BATTLE_SIZE (${battleSize})`);
}

/** Конфигурация подбора битв. */
export const domainBattleConfig = {
    /**
     * Размер комнаты: сколько участников одновременно в битве. Пока активных
     * участников меньше, битва неполная, и в неё добираются игроки — в том числе
     * в уже идущую (Kafka matchmaking.matched).
     */
    battleSize,
    /** Сколько участников нужно для старта: при наборе битва уходит в engine (MATCHED). */
    battleStartSize,
    /**
     * Срок жизни набирающейся битвы (CREATED) без heartbeat от ожидающего игрока, с.
     * Heartbeat — повторный initBattle (клиент опрашивает его раз в секунду);
     * брошенная битва истекает (TIMEOUT).
     */
    queueTtl,
    /** Как часто, с, проверять очередь на брошенные битвы. */
    queueSweepInterval,
    /**
     * Сколько секунд подряд в идущей битве должны быть только боты (люди в ней были),
     * чтобы ботам ушла команда выйти (Kafka bot.leave-request). Проверяется с периодом
     * queueSweepInterval. Боты уходят, участников 0 — engine завершает битву.
     */
    humanlessLeaveDelay,
    /**
     * Сколько ботов в каждой битве: при создании битвы человеком matchmaking шлёт
     * столько запросов bot.connecting-request ({battleId, slot}), бот-сервис сажает
     * в битву бота из своего пула по slot. 0 — ботов не звать.
     */
    battleBots,
    /**
     * Боты уступают места людям (DODGEPOINT-39): пока в битве есть боты, держится
     * столько свободных мест — когда до полной битвы не хватает меньше, боты по
     * одному выходят (bot.leave-request {battleId, profileId}), последние вошедшие первыми.
     */
    botFreeSlots,
};

export default domainBattleConfig;
