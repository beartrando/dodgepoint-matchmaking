import * as grpc from '@grpc/grpc-js';
import * as orchestrationProto from '../../../contracts/proto/orchestration';
import * as engineProto from '../../../contracts/proto/engine';
import * as battleProto from '../../../contracts/proto/battle';
import {GrpcClientManager} from '@shared/grpc-client-manager';

/** Клиент orchestration: добор игрока в идущую битву. */
export class OrchestrationClient {
    private readonly manager: GrpcClientManager<orchestrationProto.OrchestrationClient>;

    constructor(private readonly url: string) {
        this.manager = new GrpcClientManager(
            () => new orchestrationProto.OrchestrationClient(this.url, grpc.credentials.createInsecure()),
        );
    }

    async joinBattle(
        request: engineProto.BattleJoinRequest,
        metadata: grpc.Metadata = new grpc.Metadata(),
    ): Promise<battleProto.BattleResponse | null> {
        return this.manager.call((client, callback) => client.joinBattle(request, metadata, callback));
    }
}

export default OrchestrationClient;
