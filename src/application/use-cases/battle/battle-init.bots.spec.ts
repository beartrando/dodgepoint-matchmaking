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

describe("BattleInitUseCase: боты уступают места людям (DODGEPOINT-39)", () => {
    const SIZE = 20;
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;

    const yields = (): string[] => enqueue.mock.calls
        .filter(([topic]) => topic === "bot.leave-request")
        .map(([, message]) => message.profileId);

    /** Битва человека с 10 ботами, затем ещё [humans] людей. */
    const fill = async (humans: number) => {
        const battle = await useCase.execute(HUMAN);
        for (let i = 0; i < BOTS; i++) {
            await useCase.execute(new ProfileId(`bot-${i}`), battle.id, ParticipantTypeEnum.Bot);
        }
        for (let i = 0; i < humans; i++) {
            await useCase.execute(new ProfileId(`guest-${i}`), battle.id);
        }
        return battle;
    };

    beforeEach(() => {
        repository = new InMemoryBattleRepository(SIZE, 2);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
            "bot.connecting-request",
            BOTS,
            {topic: "bot.leave-request", battleSize: SIZE, freeSlots: 2},
        );
    });

    it("пока свободно больше двух мест — боты сидят", async () => {
        await fill(7); // 1 + 10 + 7 = 18: свободно ровно 2

        expect(yields()).toEqual([]);
    });

    it("свободных меньше двух — выходит последний вошедший бот; ещё человек — следующий", async () => {
        const battle = await fill(8); // 19

        expect(yields()).toEqual(["bot-9"]);

        // bot-9 ещё не вышел, вошёл ещё один: просим тех же — bot-9 повторно и bot-8
        enqueue.mockClear();
        await useCase.execute(new ProfileId("guest-x"), battle.id);
        expect(yields()).toEqual(["bot-9", "bot-8"]);
    });

    it("бот вышел — место освободилось, новые люди вытесняют следующих по одному", async () => {
        const battle = await fill(8);
        await repository.removeActive(battle.id, [new ProfileId("bot-9")]);
        enqueue.mockClear();

        await useCase.execute(new ProfileId("guest-y"), battle.id); // снова 19

        expect(yields()).toEqual(["bot-8"]);
    });

    it("ботов нет — команд нет", async () => {
        repository = new InMemoryBattleRepository(4, 2);
        useCase = new BattleInitUseCase(repository, {enqueue} as unknown as JobService, "matchmaking.matched",
            "bot.connecting-request", 0, {topic: "bot.leave-request", battleSize: 4, freeSlots: 2});
        const battle = await useCase.execute(HUMAN);
        await useCase.execute(HUMAN_2, battle.id);
        await useCase.execute(new ProfileId("h3"), battle.id);

        expect(yields()).toEqual([]);
    });
});
