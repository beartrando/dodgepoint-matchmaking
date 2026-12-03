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

const battleSize = intEnv("MATCHMAKING_BATTLE_SIZE", 20);
const battleStartSize = intEnv("MATCHMAKING_BATTLE_START_SIZE", 2);

if (battleStartSize < 2 || battleSize < battleStartSize) {
    throw new Error(
        `Matchmaking config requires 2 ≤ MATCHMAKING_BATTLE_START_SIZE (${battleStartSize}) ≤ MATCHMAKING_BATTLE_SIZE (${battleSize})`,
    );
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
};

export default domainBattleConfig;
