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
