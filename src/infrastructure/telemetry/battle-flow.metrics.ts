import {getMeter, type Meter} from "@shared/otel";
import logger from "@shared/logger";

/**
 * Что произошло с игроком в matchmaking:
 * queued — ждёт в набирающейся битве; matched — битва сформирована и уходит в engine;
 * joined — добор в идущую; republished — engine о приёме не сообщил, отправлено заново;
 * rejected — битва недоступна (истекла, заполнена, игрок из неё вышел).
 */
export type BattleFlowStep = "queued" | "matched" | "joined" | "republished" | "rejected";

export interface BattleFlowObserver {
    step(step: BattleFlowStep, battleId: string, profileId: string): void;
}

/**
 * Путь игрока в битву (TASK-17): счётчик matchmaking.battle.flow{step} и строка лога
 * с battleId — по нему видно, где битва остановилась. Heartbeat очереди не считается.
 */
export class BattleFlowMetrics implements BattleFlowObserver {
    private readonly counter;

    constructor(meter: Meter = getMeter()) {
        this.counter = meter.createCounter("matchmaking.battle.flow", {description: "Шаги входа игрока в битву"});

        for (const step of ["queued", "matched", "joined", "republished", "rejected"]) {
            this.counter.add(0, {step});
        }
    }

    step(step: BattleFlowStep, battleId: string, profileId: string): void {
        this.counter.add(1, {step});

        if (step === "republished") {
            logger.warn({step, battleId, profileId}, "battle flow: engine has not confirmed the player");
        } else {
            logger.info({step, battleId, profileId}, "battle flow");
        }
    }
}

export default BattleFlowMetrics;
