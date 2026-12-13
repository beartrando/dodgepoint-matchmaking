import logger from "@shared/logger";
import BattleExpireQueueUseCase from "../../application/use-cases/battle/battle-expire-queue";
import BattleCloseHumanlessUseCase from "../../application/use-cases/battle/battle-close-humanless";

/**
 * Периодическая проверка битв: очистка очереди от брошенных набирающихся битв
 * и завершение битв без людей (TASK-32). Запуски не перекрываются.
 */
export class QueueSweeper {
    private timer: NodeJS.Timeout | null = null;
    private running = false;

    constructor(
        private readonly expireUseCase: BattleExpireQueueUseCase,
        /** Интервал, с. */
        private readonly interval: number,
        private readonly closeHumanlessUseCase: BattleCloseHumanlessUseCase,
    ) {
    }

    start(): void {
        if (this.timer) {
            return;
        }

        this.timer = setInterval(() => void this.sweep(), this.interval * 1000);
    }

    stop(): void {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    private async sweep(): Promise<void> {
        if (this.running) {
            return;
        }

        this.running = true;

        try {
            const expired = await this.expireUseCase.execute();

            if (expired.length) {
                logger.info({battleIds: expired.map(id => id.value)}, "⌛ Abandoned queue battles expired");
            }
        } catch (err) {
            logger.error({err}, "queue sweep failed");
        }

        try {
            const closed = await this.closeHumanlessUseCase.execute();

            if (closed.length) {
                logger.info({battleIds: closed.map(id => id.value)}, "🏁 Humanless battles closed");
            }
        } catch (err) {
            logger.error({err}, "humanless sweep failed");
        } finally {
            this.running = false;
        }
    }
}

export default QueueSweeper;
