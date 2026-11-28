import * as grpc from '@grpc/grpc-js';
import * as matchmakingProto from '../../../contracts/proto/matchmaking';
import * as battleProto from '../../../contracts/proto/battle';
import logger from "@shared/logger";
import BattleInitUseCase from "../../../application/use-cases/battle/battle-init";
import callbackError from "./callback.error";
import MatchmakingProtoMapper from "../mappers/matchmaking.proto.mapper";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import * as emptyProto from "../../../contracts/proto/common/empty";
import BattleLeaveQueueUseCase from "../../../application/use-cases/battle/battle-leave-queue";
import BattleTouchQueueUseCase from "../../../application/use-cases/battle/battle-touch-queue";


export class MatchmakingHandler {
    constructor(
        private readonly initUseCase: BattleInitUseCase,
        private readonly leaveQueueUseCase: BattleLeaveQueueUseCase,
        private readonly touchQueueUseCase: BattleTouchQueueUseCase,
    ) {
    }

    async leave(
        call: grpc.ServerUnaryCall<matchmakingProto.BattleLeaveRequest, emptyProto.Empty>,
        callback: grpc.sendUnaryData<emptyProto.Empty>
    ) {
        try {
            const {profileId, battleId} = call.request;

            if (profileId && battleId) {
                await this.leaveQueueUseCase.execute(new ProfileId(profileId), new BattleId(battleId));
            }

            callback(null, emptyProto.Empty.create());
        } catch (err: any) {
            logger.error("Matchmaking leave failed", err);
            callbackError(callback, err);
        }
    }

    async touch(
        call: grpc.ServerUnaryCall<matchmakingProto.BattleTouchRequest, emptyProto.Empty>,
        callback: grpc.sendUnaryData<emptyProto.Empty>
    ) {
        try {
            await this.touchQueueUseCase.execute(
                call.request.presences
                    .filter(p => p.battleId && p.profileId)
                    .map(p => ({battleId: new BattleId(p.battleId), profileId: new ProfileId(p.profileId)})),
            );

            callback(null, emptyProto.Empty.create());
        } catch (err: any) {
            logger.error("Matchmaking touch failed", err);
            callbackError(callback, err);
        }
    }

    async init(
        call: grpc.ServerUnaryCall<matchmakingProto.BattleInitRequest, battleProto.BattleResponse>,
        callback: grpc.sendUnaryData<battleProto.BattleResponse>
    ) {

        try {
            const {profileId, battleId} = call.request;

            const battle = await this.initUseCase.execute(new ProfileId(profileId), battleId ? new BattleId(battleId) : null);

            const result = battleProto.BattleResponse.create({
                battle: MatchmakingProtoMapper.toProto(battle),
            });

            callback(null, result);

        } catch (err: any) {
            logger.error("Matchmaking init failed", err);
            callbackError(callback, err);
        }
    }
}

export default MatchmakingHandler;
