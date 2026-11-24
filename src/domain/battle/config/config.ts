const intEnv = (name: string, fallback: number): number => {
    const value = Number(process.env[name] ?? fallback);

    if (!Number.isInteger(value)) {
        throw new Error(`${name} must be an integer, got "${process.env[name]}"`);
    }

    return value;
};

const battleSize = intEnv("MATCHMAKING_BATTLE_SIZE", 2);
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
     * в уже идущую (через orchestration → engine.Join).
     */
    battleSize,
    /** Сколько участников нужно для старта: при наборе битва уходит в engine (MATCHED). */
    battleStartSize,
};

export default domainBattleConfig;
