import logger from "@shared/logger";
import BattleExpireQueueUseCase from "../../application/use-cases/battle/battle-expire-queue";

/** Периодическая очистка очереди от брошенных набирающихся битв. Запуски не перекрываются. */
export class QueueSweeper {
    private timer: NodeJS.Timeout | null = null;
    private running = false;

    constructor(
        private readonly expireUseCase: BattleExpireQueueUseCase,
        /** Интервал, с. */
        private readonly interval: number,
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
        } finally {
            this.running = false;
        }
    }
}

export default QueueSweeper;
