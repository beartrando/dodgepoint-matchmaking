import BattleInitUseCase from "./battle-init";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const BOTS = 10;
const HUMAN = new ProfileId("human-1");
const HUMAN_2 = new ProfileId("human-2");

describe("BattleInitUseCase: 10 ботов в каждой битве", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;

    const botRequests = (): Array<{ battleId: string; slot: number }> => enqueue.mock.calls
        .filter(([topic]) => topic === "bot.connecting-request")
        .map(([, message]) => message);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(20, 2);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
            "bot.connecting-request",
            BOTS,
        );
    });

    it("человек создал битву — в неё зовутся 10 ботов, слоты 0…9", async () => {
        const battle = await useCase.execute(HUMAN);

        expect(botRequests()).toEqual(
            Array.from({length: BOTS}, (_, slot) => ({battleId: battle.id.value, slot})),
        );
    });

    it("вход в существующую битву ботов не зовёт", async () => {
        await useCase.execute(HUMAN);
        enqueue.mockClear();

        await useCase.execute(HUMAN_2);

        expect(botRequests()).toEqual([]);
    });

    it("повторный Init ждущего игрока (heartbeat) ботов не зовёт", async () => {
        await useCase.execute(HUMAN);
        enqueue.mockClear();

        await useCase.execute(HUMAN);

        expect(botRequests()).toEqual([]);
    });

    it("первый вошедший бот добирает битву до старта: она уходит в engine", async () => {
        const battle = await useCase.execute(HUMAN);
        const bot = new ProfileId("bot-0");

        await useCase.execute(bot, battle.id, ParticipantTypeEnum.Bot);

        expect(repository.rows.get(battle.id.value)!.status).toBe(BattleStatusEnum.Matched);
        expect(enqueue.mock.calls.some(([topic]) => topic === "matchmaking.matched")).toBe(true);
    });

    it("битву, созданную ботом, ботами не наполняем", async () => {
        await useCase.execute(new ProfileId("bot-0"), null, ParticipantTypeEnum.Bot);

        expect(botRequests()).toEqual([]);
    });
});

describe("BattleInitUseCase: боты места не уступают, кнопка «без ботов» (TASK-21)", () => {
    const SIZE = 20;
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;

    beforeEach(() => {
        repository = new InMemoryBattleRepository(SIZE, 2);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
            "bot.connecting-request",
            BOTS,
        );
    });

    it("арена почти полна — matchmaking ботов не выгоняет: уходят они сами", async () => {
        const battle = await useCase.execute(HUMAN);
        for (let i = 0; i < BOTS; i++) {
            await useCase.execute(new ProfileId(`bot-${i}`), battle.id, ParticipantTypeEnum.Bot);
        }
        for (let i = 0; i < 8; i++) {
            await useCase.execute(new ProfileId(`guest-${i}`), battle.id); // 19 участников
        }

        expect((await repository.findById(battle.id))!.activePlayerIds).toHaveLength(SIZE - 1);
    });

    it("«без ботов»: своя новая битва, сразу в engine, ботов не зовут", async () => {
        const open = await useCase.execute(HUMAN_2); // неполная обычная битва есть
        enqueue.mockClear();

        const battle = await useCase.execute(HUMAN, null, null, false, true);

        expect(battle.id.value).not.toBe(open.id.value);
        expect(battle.noBots).toBe(true);
        expect(battle.status.value).toBe(BattleStatusEnum.Matched);
        expect(enqueue.mock.calls.filter(([topic]) => topic === "bot.connecting-request")).toEqual([]);
        expect(enqueue.mock.calls.filter(([topic]) => topic === "matchmaking.matched").map(([, m]) => m.joinedPlayerIds))
            .toEqual([["human-1"]]);
    });

    it("«без ботов»: бот в такую битву не входит, человек входит", async () => {
        const battle = await useCase.execute(HUMAN, null, null, false, true);

        await expect(useCase.execute(new ProfileId("bot-0"), battle.id, ParticipantTypeEnum.Bot)).rejects.toThrow();
        const joined = await useCase.execute(HUMAN_2, battle.id);

        expect(joined.activePlayerIds.map(id => id.value)).toEqual(["human-1", "human-2"]);
        expect(joined.botIds).toEqual([]);
    });

    const noBots = (profileId: ProfileId) => useCase.execute(profileId, null, null, false, true);
    const matchedJoined = () => enqueue.mock.calls
        .filter(([topic]) => topic === "matchmaking.matched")
        .map(([, m]) => m.joinedPlayerIds);

    it("TASK-39: двое «без ботов» одновременно — одна битва", async () => {
        const [a, b] = await Promise.all([noBots(HUMAN), noBots(HUMAN_2)]);

        expect(a.id.value).toBe(b.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(repository.battles()[0].active).toEqual(["human-1", "human-2"]);
        expect(enqueue.mock.calls.filter(([topic]) => topic === "bot.connecting-request")).toEqual([]);
    });

    it("TASK-39: «без ботов» входит в уже идущую битву «без ботов», а не создаёт новую", async () => {
        const first = await noBots(HUMAN);
        enqueue.mockClear();

        const second = await noBots(HUMAN_2);

        expect(second.id.value).toBe(first.id.value);
        expect(second.noBots).toBe(true);
        // Добор в идущую битву: engine получает только нового игрока.
        expect(matchedJoined()).toEqual([["human-2"]]);
    });

    it("TASK-39: обычное «Играть» при неполной битве «без ботов» садит в неё", async () => {
        const quiet = await noBots(HUMAN);

        const regular = await useCase.execute(HUMAN_2);

        expect(regular.id.value).toBe(quiet.id.value);
        expect(regular.botIds).toEqual([]);
    });

    it("«без ботов» у игрока, который уже в битве, — возвращается его битва", async () => {
        const current = await useCase.execute(HUMAN);

        const battle = await useCase.execute(HUMAN, null, null, false, true);

        expect(battle.id.value).toBe(current.id.value);
    });
});
