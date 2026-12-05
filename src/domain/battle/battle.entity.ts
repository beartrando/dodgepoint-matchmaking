import BattlePlayerIds from "./value-objects/battle-player-ids.vo";
import BattleStatus from "./value-objects/battle-status.vo";
import BattleStatusEnum from "./enums/battle-status.enum";
import BattleId from "./value-objects/battle-id.vo";
import ProfileId from "../profile/value-objects/profile-id.vo";
import ParticipantTypeEnum from "./enums/participant-type.enum";

export type BattleEntityProps = {
    id?: BattleId;
    playerIds: BattlePlayerIds;
    activePlayerIds?: ProfileId[];
    botIds?: ProfileId[];
    status?: BattleStatus;
    createdAt?: Date;
    updatedAt?: Date;
};

export class BattleEntity {
    constructor(
        readonly id: BattleId,
        readonly playerIds: BattlePlayerIds,
        /** Игроки, которые сейчас в битве; ушедшие исключаются. */
        readonly activePlayerIds: ProfileId[],
        /** Боты, когда-либо входившие в битву. */
        readonly botIds: ProfileId[],
        public status: BattleStatus,
        readonly createdAt: Date,
        readonly updatedAt: Date,
    ) {
    }

    static create(props: BattleEntityProps): BattleEntity {
        const now = new Date();

        return new BattleEntity(
            props.id ?? BattleId.create(),
            props.playerIds,
            props.activePlayerIds ?? [...props.playerIds.value],
            props.botIds ?? [],
            props.status ?? new BattleStatus(BattleStatusEnum.Created),
            props.createdAt ?? now,
            props.updatedAt ?? now,
        );
    }

    static createNew(profileId: ProfileId, type: ParticipantTypeEnum | null = null): BattleEntity {
        return BattleEntity.create({
            playerIds: new BattlePlayerIds([profileId]),
            botIds: type === ParticipantTypeEnum.Bot ? [profileId] : [],
        });
    }

    cancel(): BattleEntity {
        this.status = BattleStatus.create(BattleStatusEnum.Cancelled);
        return this;
    }

    timeout(): BattleEntity {
        this.status = BattleStatus.create(BattleStatusEnum.TimeOut);
        return this;
    }

    final(): boolean {
        return this.finished()
            || this.status.equals(BattleStatus.create(BattleStatusEnum.Cancelled))
            || this.status.equals(BattleStatus.create(BattleStatusEnum.TimeOut));
    }

    finished(): boolean {
        return this.status.equals(BattleStatus.create(BattleStatusEnum.Finished));
    }
}

export default BattleEntity;
