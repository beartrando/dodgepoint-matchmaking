import BattleInitUseCase from "./battle-init";
import BattleUpdatedUseCase from "./battle-updated";
import BattleRepository, {BattleJoinResult} from "../../../domain/battle/battle.repository";
import BattleEntity from "../../../domain/battle/battle.entity";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleStatus from "../../../domain/battle/value-objects/battle-status.vo";
import BattlePlayerIds from "../../../domain/battle/value-objects/battle-player-ids.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const BATTLE_SIZE = 20;
const START_SIZE = 2;

type Row = {
    id: string;
    players: string[];
    active: string[];
    bots: string[];
    status: BattleStatusEnum;
    seq: number;
};

/** Отдать управление: между шагами репозитория вклиниваются параллельные Init. */
const yieldTurn = () => new Promise<void>(resolve => setImmediate(resolve));

/**
 * Репозиторий в памяти с гарантиями PrismaBattleRepository: join атомарен
 * (проверка размера и запись без await между ними), createIfNoIncomplete сериализован.
 */
class InMemoryBattleRepository implements BattleRepository {
    readonly rows = new Map<string, Row>();
    private seq = 0;
    private createLock: Promise<unknown> = Promise.resolve();

    constructor(private readonly size: number, private readonly startSize: number) {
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

    async findActiveByProfileId(profileId: ProfileId): Promise<BattleEntity | null> {
        await yieldTurn();
        const row = this.battles().find(r => this.isOpen(r) && r.active.includes(profileId.value));

        return row ? this.toEntity(row) : null;
    }

    async findIncompleteForProfile(profileId: ProfileId): Promise<BattleEntity | null> {
        await yieldTurn();
        const row = this.incomplete(profileId);

        return row ? this.toEntity(row) : null;
    }

    createIfNoIncomplete(battle: BattleEntity, profileId: ProfileId): Promise<BattleEntity | null> {
        const run = this.createLock.then(async () => {
            await yieldTurn();

            return this.incomplete(profileId) ? null : this.toEntity(this.insert(battle));
        });

        this.createLock = run.catch(() => undefined);

        return run;
    }

    async join(profileId: ProfileId, battleId: BattleId, type: ParticipantTypeEnum | null): Promise<BattleJoinResult | null> {
        await yieldTurn();
        const row = this.rows.get(battleId.value);

        if (!row || !this.isOpen(row) || row.active.length >= this.size || row.active.includes(profileId.value)) {
            return null;
        }

        const previousStatus = row.status;
        const rejoined = row.players.includes(profileId.value);

        if (!rejoined) {
            row.players.push(profileId.value);
        }
        row.active.push(profileId.value);

        if (type === ParticipantTypeEnum.Bot && !row.bots.includes(profileId.value)) {
            row.bots.push(profileId.value);
        }

        if (row.status === BattleStatusEnum.Created && row.active.length >= this.startSize) {
            row.status = BattleStatusEnum.Matched;
        }

        return {battle: this.toEntity(row), previousStatus};
    }

    async removeActive(battleId: BattleId, profileIds: ProfileId[]): Promise<void> {
        const row = this.rows.get(battleId.value)!;
        const departed = profileIds.map(id => id.value);

        row.active = row.active.filter(id => !departed.includes(id));
    }

    async close(battleId: BattleId, status: BattleStatusEnum): Promise<void> {
        const row = this.rows.get(battleId.value)!;

        row.status = status;
        row.active = [];
    }

    async leaveQueue(): Promise<boolean> {
        return false;
    }

    readonly touched: string[] = [];

    async touchQueue(presences: Array<{ battleId: BattleId; profileId: ProfileId }>): Promise<void> {
        this.touched.push(...presences.map(p => `${p.profileId.value}@${p.battleId.value}`));
    }

    async expireQueue(): Promise<BattleId[]> {
        return [];
    }

    private isOpen(row: Row): boolean {
        return row.status === BattleStatusEnum.Created || row.status === BattleStatusEnum.Matched;
    }

    private incomplete(profileId: ProfileId): Row | undefined {
        return this.battles()
            .filter(r => this.isOpen(r) && r.active.length < this.size && !r.players.includes(profileId.value))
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
            status: new BattleStatus(row.status),
        });
    }
}

const player = (n: number) => new ProfileId(`player-${n}`);
const players = (count: number, from = 1) => Array.from({length: count}, (_, i) => player(from + i));

describe("BattleInitUseCase: добор в битву размером 20", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;

    /** Кого engine должен принять, по сообщениям matchmaking.matched. */
    const joinedPerMessage = (): string[][] => enqueue.mock.calls.map(([, message]) => message.joinedPlayerIds);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(BATTLE_SIZE, START_SIZE);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
        );
    });

    it("второй, третий и двадцатый игрок входят в одну битву, двадцать первый получает новую", async () => {
        const battleIds: string[] = [];

        for (const profileId of players(21)) {
            battleIds.push((await useCase.execute(profileId)).id.value);
        }

        const first = battleIds[0];

        expect(battleIds.slice(0, 20).every(id => id === first)).toBe(true);
        expect(battleIds[20]).not.toBe(first);

        const battle = repository.rows.get(first)!;

        expect(battle.active).toHaveLength(20);
        expect(battle.status).toBe(BattleStatusEnum.Matched);
        // Старт — при втором участнике (оба в сообщении); третий…двадцатый — каждый своим сообщением.
        expect(joinedPerMessage()).toEqual([
            [player(1).value, player(2).value],
            ...players(18, 3).map(profileId => [profileId.value]),
        ]);
        expect(enqueue.mock.calls.every(([topic, message]) => topic === "matchmaking.matched" && message.battle.id === first))
            .toBe(true);
        expect(repository.rows.get(battleIds[20])!.status).toBe(BattleStatusEnum.Created);
    });

    it("два игрока, одновременно начавшие поиск при пустой очереди, попадают в одну битву", async () => {
        const [a, b] = await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);

        expect(a.id.value).toBe(b.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(repository.battles()[0].status).toBe(BattleStatusEnum.Matched);
    });

    it("одновременные Init не превышают размер битвы и не плодят полупустые битвы", async () => {
        await Promise.all(players(50).map(profileId => useCase.execute(profileId)));

        const sizes = repository.battles().map(b => b.active.length).sort((x, y) => y - x);

        expect(sizes).toEqual([20, 20, 10]);
    });

    it("повторный Init ждущего игрока возвращает его битву и продлевает её в очереди", async () => {
        const first = await useCase.execute(player(1));
        const again = await useCase.execute(player(1));

        expect(again.id.value).toBe(first.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(repository.touched).toEqual([`${player(1).value}@${first.id.value}`]);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it("повторный Init в идущей битве очередь не трогает и в engine не уходит", async () => {
        await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);
        enqueue.mockClear();

        await useCase.execute(player(1));

        expect(repository.touched).toEqual([]);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it("выбывший возвращается в свою идущую битву по battleId — engine получает только его", async () => {
        const [a] = await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);

        await new BattleUpdatedUseCase(repository).execute({
            battleId: a.id,
            status: BattleStatusEnum.Started,
            departedIds: [player(2)],
        });
        enqueue.mockClear();

        const back = await useCase.execute(player(2), a.id);

        expect(back.id.value).toBe(a.id.value);
        expect(joinedPerMessage()).toEqual([[player(2).value]]);
        expect(repository.rows.get(a.id.value)!.players).toEqual([player(1).value, player(2).value]);
    });

    it("вышедший освобождает место: в полную битву снова входит новый игрок", async () => {
        for (const profileId of players(20)) {
            await useCase.execute(profileId);
        }

        const battle = repository.battles()[0];
        const updated = new BattleUpdatedUseCase(repository);

        await updated.execute({
            battleId: new BattleId(battle.id),
            status: BattleStatusEnum.Started,
            departedIds: [player(5)],
        });

        const newcomer = await useCase.execute(player(21));

        expect(newcomer.id.value).toBe(battle.id);
        expect(battle.active).toHaveLength(20);
        expect(battle.active).toContain(player(21).value);
        expect(repository.battles()).toHaveLength(1);
    });

    it("вышедший не возвращается в свою битву автоматически — ему создаётся новая", async () => {
        for (const profileId of players(3)) {
            await useCase.execute(profileId);
        }

        const battle = repository.battles()[0];

        await new BattleUpdatedUseCase(repository).execute({
            battleId: new BattleId(battle.id),
            status: BattleStatusEnum.Started,
            departedIds: [player(2)],
        });

        const again = await useCase.execute(player(2));

        expect(again.id.value).not.toBe(battle.id);
    });

    describe("боты (type = Bot)", () => {
        const BOT = new ProfileId("bot-1");
        const messages = (): any[] => enqueue.mock.calls.map(([, message]) => message);

        it("бот, создавший битву, попадает в bot_ids; при старте в engine уходят bot_ids и active_player_ids", async () => {
            const created = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            expect(created.botIds.map(id => id.value)).toEqual([BOT.value]);

            await useCase.execute(player(1));

            expect(messages()).toHaveLength(1);
            expect(messages()[0].battle.botIds).toEqual([BOT.value]);
            expect(messages()[0].battle.activePlayerIds).toEqual([BOT.value, player(1).value]);
            expect(messages()[0].joinedPlayerIds).toEqual([BOT.value, player(1).value]);
        });

        it("бот, добранный в идущую битву, дописывается в bot_ids; люди туда не попадают", async () => {
            await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);
            enqueue.mockClear();

            const battle = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            expect(battle.botIds.map(id => id.value)).toEqual([BOT.value]);
            expect(messages()[0].battle.botIds).toEqual([BOT.value]);
            expect(messages()[0].battle.activePlayerIds).toEqual([player(1).value, player(2).value, BOT.value]);
            expect(messages()[0].joinedPlayerIds).toEqual([BOT.value]);
        });

        it("бот, вернувшийся по battleId после выбывания, в bot_ids не дублируется", async () => {
            await useCase.execute(player(1));
            const battle = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            await new BattleUpdatedUseCase(repository).execute({
                battleId: battle.id,
                status: BattleStatusEnum.Started,
                departedIds: [BOT],
            });

            const back = await useCase.execute(BOT, battle.id, ParticipantTypeEnum.Bot);

            expect(back.botIds.map(id => id.value)).toEqual([BOT.value]);
            expect(back.activePlayerIds.map(id => id.value)).toEqual([player(1).value, BOT.value]);
        });

        it("человек без типа в bot_ids не попадает", async () => {
            const battle = await useCase.execute(player(1));

            expect(battle.botIds).toEqual([]);
        });
    });
});
