import BattlePlayerIds from "./value-objects/battle-player-ids.vo";
import BattleStatus from "./value-objects/battle-status.vo";
import BattleStatusEnum from "./enums/battle-status.enum";
import BattleId from "./value-objects/battle-id.vo";
import ProfileId from "../profile/value-objects/profile-id.vo";
import ParticipantTypeEnum from "./enums/participant-type.enum";
import GameEnum from "./enums/game.enum";

export type BattleEntityProps = {
    id?: BattleId;
    playerIds: BattlePlayerIds;
    activePlayerIds?: ProfileId[];
    botIds?: ProfileId[];
    humansSeen?: boolean;
    humanlessSince?: Date | null;
    status?: BattleStatus;
    noBots?: boolean;
    training?: boolean;
    game?: GameEnum;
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
        /** В битве уже были люди (кто-то не из botIds). */
        readonly humansSeen: boolean,
        /** С какого момента в битве только боты; null — люди есть или ещё не появлялись. */
        readonly humanlessSince: Date | null,
        public status: BattleStatus,
        readonly createdAt: Date,
        readonly updatedAt: Date,
        /** Битва «без ботов» (TASK-21): ботов не зовут, бот в неё не входит. */
        readonly noBots: boolean = false,
        /** Тренировка (TASK-2): личная битва игрока с ботами, подбор её не видит. */
        readonly training: boolean = false,
        /** Игра клиента (TASK-60): подбор не смешивает битвы разных игр. */
        readonly game: GameEnum = GameEnum.Dodgepoint,
    ) {
    }

    static create(props: BattleEntityProps): BattleEntity {
        const now = new Date();

        return new BattleEntity(
            props.id ?? BattleId.create(),
            props.playerIds,
            props.activePlayerIds ?? [...props.playerIds.value],
            props.botIds ?? [],
            props.humansSeen ?? false,
            props.humanlessSince ?? null,
            props.status ?? new BattleStatus(BattleStatusEnum.Created),
            props.createdAt ?? now,
            props.updatedAt ?? now,
            props.noBots ?? false,
            props.training ?? false,
            props.game ?? GameEnum.Dodgepoint,
        );
    }

    static createNew(
        profileId: ProfileId,
        type: ParticipantTypeEnum | null = null,
        noBots: boolean = false,
        training: boolean = false,
        game: GameEnum = GameEnum.Dodgepoint,
    ): BattleEntity {
        return BattleEntity.create({
            playerIds: new BattlePlayerIds([profileId]),
            botIds: type === ParticipantTypeEnum.Bot ? [profileId] : [],
            humansSeen: type !== ParticipantTypeEnum.Bot,
            noBots,
            training,
            game,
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
