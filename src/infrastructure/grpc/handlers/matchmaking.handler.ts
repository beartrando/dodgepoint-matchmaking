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
import BattleLeaveUseCase from "../../../application/use-cases/battle/battle-leave";
import ParticipantTypeProtoMapper from "../mappers/battle/participant-type.proto.mapper";
import GameProtoMapper from "../mappers/game.proto.mapper";


export class MatchmakingHandler {
    constructor(
        private readonly initUseCase: BattleInitUseCase,
        private readonly leaveUseCase: BattleLeaveUseCase,
    ) {
    }

    async leave(
        call: grpc.ServerUnaryCall<matchmakingProto.BattleLeaveRequest, emptyProto.Empty>,
        callback: grpc.sendUnaryData<emptyProto.Empty>
    ) {
        try {
            const {profileId, battleId} = call.request;

            if (profileId && battleId) {
                await this.leaveUseCase.execute(new ProfileId(profileId), new BattleId(battleId));
            }

            callback(null, emptyProto.Empty.create());
        } catch (err: any) {
            logger.error("Matchmaking leave failed", err);
            callbackError(callback, err);
        }
    }

    async init(
        call: grpc.ServerUnaryCall<matchmakingProto.BattleInitRequest, battleProto.BattlePropertiesResponse>,
        callback: grpc.sendUnaryData<battleProto.BattlePropertiesResponse>
    ) {

        try {
            const {profileId, battleId, type, rejoin, noBots, training, game} = call.request;

            const battle = await this.initUseCase.execute(
                new ProfileId(profileId),
                battleId ? new BattleId(battleId) : null,
                ParticipantTypeProtoMapper.toDomain(type),
                rejoin === true,
                noBots === true,
                training === true,
                GameProtoMapper.toDomain(game),
            );

            const result = battleProto.BattlePropertiesResponse.create({
                properties: MatchmakingProtoMapper.toProperties(battle),
            });

            callback(null, result);

        } catch (err: any) {
            logger.error("Matchmaking init failed", err);
            callbackError(callback, err);
        }
    }
}

export default MatchmakingHandler;
