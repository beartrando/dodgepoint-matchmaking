import BattleRepository, {BattleCloseCommand, BattleJoinResult} from "../../../../domain/battle/battle.repository";
import BattleEntity from "../../../../domain/battle/battle.entity";
import BattleStatusEnum from "../../../../domain/battle/enums/battle-status.enum";
import BattleStatus from "../../../../domain/battle/value-objects/battle-status.vo";
import BattlePlayerIds from "../../../../domain/battle/value-objects/battle-player-ids.vo";
import BattleId from "../../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../../domain/profile/value-objects/profile-id.vo";
import ParticipantTypeEnum from "../../../../domain/battle/enums/participant-type.enum";
import {trackHumanless} from "../../../../domain/battle/services/humanless";
import GameEnum from "../../../../domain/battle/enums/game.enum";

export type Row = {
    id: string;
    players: string[];
    active: string[];
    bots: string[];
    status: BattleStatusEnum;
    seq: number;
    humansSeen: boolean;
    humanlessSince: Date | null;
    /** Явно вышедшие (TASK-19). */
    left?: string[];
    /** Последний вход игрока (TASK-43). */
    joinedAt?: Record<string, Date>;
    /** Битва «без ботов» (TASK-21). */
    noBots?: boolean;
    /** Тренировка (TASK-2). */
    training?: boolean;
    /** Игра (TASK-60). */
    game?: GameEnum;
};

/** Отдать управление: между шагами репозитория вклиниваются параллельные Init. */
const yieldTurn = () => new Promise<void>(resolve => setImmediate(resolve));

/**
 * Репозиторий в памяти с гарантиями PrismaBattleRepository: join атомарен
 * (проверка размера и запись без await между ними), createIfNoIncomplete сериализован.
 */
export class InMemoryBattleRepository implements BattleRepository {
    readonly rows = new Map<string, Row>();
    private seq = 0;
    private createLock: Promise<unknown> = Promise.resolve();

    constructor(
        private readonly size: number,
        private readonly startSize: number,
        /** Часы для отсчёта «только боты». */
        private readonly now: () => Date = () => new Date(),
        /** Сколько секунд после входа игнорировать его «ушёл» (TASK-43). */
        private readonly departedGrace: number = 0,
    ) {
    }

    battles(): Row[] {
        return [...this.rows.values()];
    }

    async findById(id: BattleId): Promise<BattleEntity | null> {
        await yieldTurn();
        const row = this.rows.get(id.value);

        return row ? this.toEntity(row) : null;
    }

    async save(battle: BattleEntity): Promise<BattleEntity> {
        await yieldTurn();

        return this.toEntity(this.insert(battle));
    }

    async findActiveByProfileId(profileId: ProfileId, game: GameEnum | null = null): Promise<BattleEntity | null> {
        await yieldTurn();
        const row = this.battles().find(r => this.isOpen(r) && r.active.includes(profileId.value) && this.ofGame(r, game));

        return row ? this.toEntity(row) : null;
    }

    async findIncompleteForProfile(profileId: ProfileId, noBotsOnly: boolean = false, game: GameEnum | null = null): Promise<BattleEntity | null> {
        await yieldTurn();
        const row = this.incomplete(profileId, noBotsOnly, game);

        return row ? this.toEntity(row) : null;
    }

    createIfNoIncomplete(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity | null> {
        const run = this.createLock.then(async () => {
            await yieldTurn();

            return this.incomplete(profileId, battle.noBots, battle.game) ? null : this.toEntity(this.insert(battle));
        });

        this.createLock = run.catch(() => undefined);

        return run;
    }

    async join(profileId: ProfileId, battleId: BattleId, type: ParticipantTypeEnum | null, rejoin: boolean = false): Promise<BattleJoinResult | null> {
        await yieldTurn();
        const row = this.rows.get(battleId.value);

        if (!row || !this.isOpen(row) || row.active.length >= this.size || row.active.includes(profileId.value)) {
            return null;
        }

        if (!rejoin && row.left?.includes(profileId.value)) {
            return null;
        }

        if (type === ParticipantTypeEnum.Bot && row.noBots) {
            return null;
        }

        if (row.training && type !== ParticipantTypeEnum.Bot && !row.players.includes(profileId.value)) {
            return null;
        }

        row.left = (row.left ?? []).filter(id => id !== profileId.value);
        row.joinedAt = {...row.joinedAt, [profileId.value]: this.now()};

        const previousStatus = row.status;
        const rejoined = row.players.includes(profileId.value);

        if (!rejoined) {
            row.players.push(profileId.value);
        }
        row.active.push(profileId.value);

        if (type === ParticipantTypeEnum.Bot && !row.bots.includes(profileId.value)) {
            row.bots.push(profileId.value);
        }

        this.track(row);

        if (row.status === BattleStatusEnum.Created && row.active.length >= this.startSize) {
            row.status = BattleStatusEnum.Matched;
        }

        return {battle: this.toEntity(row), previousStatus};
    }

    async removeActive(battleId: BattleId, profileIds: ProfileId[]): Promise<void> {
        const row = this.rows.get(battleId.value)!;
        const graceFrom = this.now().getTime() - this.departedGrace * 1000;
        const departed = profileIds.map(id => id.value)
            .filter(id => (row.joinedAt?.[id]?.getTime() ?? -Infinity) <= graceFrom);

        if (!row.active.some(id => departed.includes(id))) {
            return;
        }

        row.active = row.active.filter(id => !departed.includes(id));
        this.track(row);
    }

    async close(battleId: BattleId, status: BattleStatusEnum): Promise<void> {
        const row = this.rows.get(battleId.value)!;

        row.status = status;
        row.active = [];
    }

    async leave(profileId: ProfileId, battleId: BattleId): Promise<BattleJoinResult | null> {
        await yieldTurn();
        const row = this.rows.get(battleId.value);

        if (!row || !this.isOpen(row) || !row.active.includes(profileId.value)) {
            return null;
        }

        const previousStatus = row.status;

        row.active = row.active.filter(id => id !== profileId.value);
        row.left = [...(row.left ?? []).filter(id => id !== profileId.value), profileId.value];

        if (previousStatus === BattleStatusEnum.Created) {
            if (!row.active.length) {
                row.status = BattleStatusEnum.Cancelled;
            }
        } else {
            this.track(row);
        }

        return {battle: this.toEntity(row), previousStatus};
    }

    readonly touched: string[] = [];

    async touchQueue(presences: Array<{ battleId: BattleId; profileId: ProfileId }>): Promise<void> {
        this.touched.push(...presences.map(p => `${p.profileId.value}@${p.battleId.value}`));
    }

    async expireQueue(): Promise<BattleId[]> {
        return [];
    }

    /** Как в Postgres: ошибка command откатывает закрытие всех битв проверки. */
    async closeHumanless(since: Date, command: BattleCloseCommand): Promise<BattleId[]> {
        const due = this.battles().filter(r =>
            r.status === BattleStatusEnum.Matched
            && r.humanlessSince !== null
            && r.humanlessSince.getTime() <= since.getTime()
            && r.active.every(id => r.bots.includes(id)),
        );
        const before = due.map(r => ({...r, active: [...r.active]}));

        due.forEach(r => {
            r.status = BattleStatusEnum.Finished;
            r.active = [];
        });

        try {
            for (const row of due) {
                await command(new BattleId(row.id), undefined);
            }
        } catch (err) {
            before.forEach(saved => this.rows.set(saved.id, saved));
            throw err;
        }

        return due.map(r => new BattleId(r.id));
    }

    private track(row: Row): void {
        const state = trackHumanless(row, row.active, row.bots, this.now());

        row.humansSeen = state.humansSeen;
        row.humanlessSince = state.humanlessSince;
    }

    private isOpen(row: Row): boolean {
        return row.status === BattleStatusEnum.Created || row.status === BattleStatusEnum.Matched;
    }

    private ofGame(row: Row, game: GameEnum | null): boolean {
        return game === null || (row.game ?? GameEnum.Dodgepoint) === game;
    }

    private incomplete(profileId: ProfileId, noBotsOnly: boolean = false, game: GameEnum | null = null): Row | undefined {
        return this.battles()
            .filter(r => this.isOpen(r) && !r.training && r.active.length < this.size && !r.active.includes(profileId.value))
            .filter(r => !noBotsOnly || r.noBots)
            .filter(r => this.ofGame(r, game))
            .sort((a, b) => a.seq - b.seq)[0];
    }

    private insert(battle: BattleEntity): Row {
        const row: Row = {
            id: battle.id.value,
            players: battle.playerIds.value.map(id => id.value),
            active: battle.activePlayerIds.map(id => id.value),
            bots: battle.botIds.map(id => id.value),
            status: battle.status.value,
            seq: this.seq++,
            humansSeen: battle.humansSeen,
            humanlessSince: battle.humanlessSince,
            noBots: battle.noBots,
            training: battle.training,
            game: battle.game,
        };

        this.rows.set(row.id, row);

        return row;
    }

    private toEntity(row: Row): BattleEntity {
        return BattleEntity.create({
            id: new BattleId(row.id),
            playerIds: new BattlePlayerIds(row.players.map(id => new ProfileId(id))),
            activePlayerIds: row.active.map(id => new ProfileId(id)),
            botIds: row.bots.map(id => new ProfileId(id)),
            humansSeen: row.humansSeen,
            humanlessSince: row.humanlessSince,
            status: new BattleStatus(row.status),
            noBots: row.noBots ?? false,
            training: row.training ?? false,
            game: row.game ?? GameEnum.Dodgepoint,
        });
    }
}


export default InMemoryBattleRepository;
