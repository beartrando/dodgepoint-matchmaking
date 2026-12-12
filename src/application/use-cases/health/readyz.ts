import * as healthProto from "../../../contracts/proto/common/health";
import type MessageService from "../../../infrastructure/message/service";

/** Готов, пока работают все Kafka consumer'ы: без них сервис жив, но битвы не обрабатывает (TASK-18). */
export class ReadyzUseCase {
    constructor(
        private readonly messageService: Pick<MessageService, "consumersRunning">,
    ) {
    }

    async execute(): Promise<healthProto.ReadyStatus> {
        return {ready: this.messageService.consumersRunning()};
    }
}

export default ReadyzUseCase;
