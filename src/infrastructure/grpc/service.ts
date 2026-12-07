import GrpcServer from "@shared/grpc-server";
import * as healthProto from '../../contracts/proto/common/health';
import * as matchmakingProto from '../../contracts/proto/matchmaking';
import HealthHandler from "./handlers/health.handler";
import MatchmakingHandler from "./handlers/matchmaking.handler";

export class GrpcService extends GrpcServer {
    constructor(
        port: number,
        healthHandler: HealthHandler,
        matchmakingHandler: MatchmakingHandler,
    ) {
        super({port});

        this.register(healthProto.HealthService, {
            check: healthHandler.check.bind(healthHandler),
            status: healthHandler.status.bind(healthHandler),
            livez: healthHandler.livez.bind(healthHandler),
            readyz: healthHandler.readyz.bind(healthHandler),
        });

        this.register(matchmakingProto.MatchmakingService, {
            init: matchmakingHandler.init.bind(matchmakingHandler),
            leave: matchmakingHandler.leave.bind(matchmakingHandler),
        });
    }
}

export default GrpcService;
