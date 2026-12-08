import DbService from "../infrastructure/db/service";
import MessageService from "../infrastructure/message/service";
import JobService from "../infrastructure/job/service";
import HealthUseCase from "../application/use-cases/health/health";
import StatusUseCase from "../application/use-cases/health/status";
import LivezUseCase from "../application/use-cases/health/livez";
import ReadyzUseCase from "../application/use-cases/health/readyz";
import HealthHandler from "../infrastructure/grpc/handlers/health.handler";
import GrpcService from "../infrastructure/grpc/service";
import grpcConfig from "../infrastructure/grpc/config";
import Application from "../application/application";
import jobConfig from "../infrastructure/job/config";
import messageConfig from "../infrastructure/message/configs/message.config";
import messageProducersConfig from "../infrastructure/message/configs/producers.config";
import PrismaBattleRepository from "../infrastructure/db/repositories/prisma-battle.repository";
import domainBattleConfig from "../domain/battle/config/config";
import BattleInitUseCase from "../application/use-cases/battle/battle-init";
import BattleLeaveQueueUseCase from "../application/use-cases/battle/battle-leave-queue";
import BattleExpireQueueUseCase from "../application/use-cases/battle/battle-expire-queue";
import BattleHumanlessLeaveUseCase from "../application/use-cases/battle/battle-humanless-leave";
import QueueSweeper from "../infrastructure/queue/queue-sweeper";
import MatchmakingHandler from "../infrastructure/grpc/handlers/matchmaking.handler";
import BattleUpdatedUseCase from "../application/use-cases/battle/battle-updated";
import BattleUpdatedConsumer from "../infrastructure/message/consumers/battle-updated.consumer";
import BattleTerminatedConsumer from "../infrastructure/message/consumers/battle-terminated.consumer";
import messageConsumersConfig from "../infrastructure/message/configs/consumers.config";

function buildApplication() {

    const messageService = new MessageService(messageConfig);
    const jobService = new JobService(jobConfig, messageConfig, messageProducersConfig);
    const dbService = new DbService();

    const battleRepository = new PrismaBattleRepository(
        dbService.client,
        domainBattleConfig.battleSize,
        domainBattleConfig.battleStartSize,
    );

    const battleInitUseCase = new BattleInitUseCase(
        battleRepository,
        jobService,
        messageProducersConfig.matchmakingMatched,
        messageProducersConfig.botConnectingRequest,
        domainBattleConfig.battleBots,
        {
            topic: messageProducersConfig.botLeaveRequest,
            battleSize: domainBattleConfig.battleSize,
            freeSlots: domainBattleConfig.botFreeSlots,
        },
    );

    // События engine: освобождение мест и завершение битв
    const battleUpdatedUseCase = new BattleUpdatedUseCase(battleRepository);
    const battleUpdatedConsumer = new BattleUpdatedConsumer(battleUpdatedUseCase);
    const battleTerminatedConsumer = new BattleTerminatedConsumer(battleUpdatedUseCase);

    messageService.addConsumer(
        messageConsumersConfig.battleUpdated,
        battleUpdatedConsumer.execute.bind(battleUpdatedConsumer),
    );
    messageService.addConsumer(
        messageConsumersConfig.battleTerminated,
        battleTerminatedConsumer.execute.bind(battleTerminatedConsumer),
    );

    const healthUseCase = new HealthUseCase(dbService, messageService, jobService);
    const statusUseCase = new StatusUseCase();
    const livezUseCase = new LivezUseCase();
    const readyzUseCase = new ReadyzUseCase();

    const healthHandler = new HealthHandler(healthUseCase, statusUseCase, livezUseCase, readyzUseCase);
    const matchmakingHandler = new MatchmakingHandler(
        battleInitUseCase,
        new BattleLeaveQueueUseCase(battleRepository),
    );

    const queueSweeper = new QueueSweeper(
        new BattleExpireQueueUseCase(battleRepository, domainBattleConfig.queueTtl),
        domainBattleConfig.queueSweepInterval,
        new BattleHumanlessLeaveUseCase(
            battleRepository,
            jobService,
            messageProducersConfig.botLeaveRequest,
            domainBattleConfig.humanlessLeaveDelay,
        ),
    );

    const grpcService = new GrpcService(grpcConfig.port, healthHandler, matchmakingHandler);

    return new Application(grpcService, dbService, jobService, messageService, queueSweeper);
}

export default buildApplication;
