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

const emptyBattleTimeout = intEnv("MATCHMAKING_EMPTY_BATTLE_TIMEOUT", 300);

if (emptyBattleTimeout <= 0) {
    throw new Error("MATCHMAKING_EMPTY_BATTLE_TIMEOUT must be positive");
}

const departedGrace = intEnv("MATCHMAKING_DEPARTED_GRACE", 10);

if (departedGrace < 0) {
    throw new Error("MATCHMAKING_DEPARTED_GRACE must not be negative");
}

const battleSize = intEnv("MATCHMAKING_BATTLE_SIZE", 20);
const battleStartSize = intEnv("MATCHMAKING_BATTLE_START_SIZE", 2);

if (battleStartSize < 2 || battleSize < battleStartSize) {
    throw new Error(
        `Matchmaking config requires 2 ≤ MATCHMAKING_BATTLE_START_SIZE (${battleStartSize}) ≤ MATCHMAKING_BATTLE_SIZE (${battleSize})`,
    );
}

const battleBots = intEnv("MATCHMAKING_BATTLE_BOTS", 10);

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
     * Сколько секунд подряд в идущей битве может не быть людей (люди в ней были),
     * прежде чем matchmaking её завершит (TASK-32): FINISHED и команда engine
     * matchmaking.battle-close. Проверяется с периодом queueSweepInterval.
     */
    emptyBattleTimeout,
    /**
     * Сколько секунд после входа игрока matchmaking не верит battle_updated, где он
     * ушедший (TASK-43): такой снимок мог быть снят до его возвращения. Если игрок и правда
     * ушёл, следующий battle_updated (событие или heartbeat) уберёт его как обычно.
     */
    departedGrace,
    /**
     * Сколько ботов в каждой битве: при создании битвы человеком matchmaking шлёт
     * столько запросов bot.connecting-request ({battleId, slot}), бот-сервис сажает
     * в битву бота из своего пула по slot. 0 — ботов не звать.
     */
    battleBots,
};

export default domainBattleConfig;
