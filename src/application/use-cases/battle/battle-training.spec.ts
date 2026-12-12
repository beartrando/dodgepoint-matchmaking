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

const HUMAN = new ProfileId("human-1");
const HUMAN_2 = new ProfileId("human-2");

describe("BattleInitUseCase: engine не подтвердил приём (TASK-17)", () => {
    const setup = () => {
        const enqueue = jest.fn();
        const flow = {step: jest.fn()};
        const useCase = new BattleInitUseCase(
            new InMemoryBattleRepository(20, 2), {enqueue} as unknown as JobService,
            "matchmaking.matched", "bot.connecting-request", 0, flow,
        );

        return {enqueue, flow, useCase};
    };

    it("повторный Init в сформированной битве — matchmaking.matched уходит заново", async () => {
        const {enqueue, flow, useCase} = setup();
        const battle = await useCase.execute(HUMAN);
        await useCase.execute(HUMAN_2);
        enqueue.mockClear();

        await useCase.execute(HUMAN, battle.id);
        await useCase.execute(HUMAN);

        expect(enqueue.mock.calls.map(([topic, m]) => [topic, m.battle.id, m.joinedPlayerIds])).toEqual([
            ["matchmaking.matched", battle.id.value, ["human-1"]],
            ["matchmaking.matched", battle.id.value, ["human-1"]],
        ]);
        expect(flow.step.mock.calls.map(([step]) => step)).toEqual(["queued", "matched", "matched", "republished", "republished"]);
    });

    it("heartbeat в очереди ничего в engine не шлёт", async () => {
        const {enqueue, useCase} = setup();
        const battle = await useCase.execute(HUMAN);

        await useCase.execute(HUMAN, battle.id);

        expect(enqueue).not.toHaveBeenCalled();
    });
});

describe("BattleInitUseCase: тренировка (TASK-2)", () => {
    let enqueue: jest.Mock;
    let repository: InMemoryBattleRepository;
    let useCase: BattleInitUseCase;

    const sent = (topic: string) => enqueue.mock.calls.filter(([t]) => t === topic).map(([, message]) => message);
    const train = (id: ProfileId) => useCase.execute(id, null, null, false, false, true);

    beforeEach(() => {
        enqueue = jest.fn();
        repository = new InMemoryBattleRepository(20, 2);
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
            "bot.connecting-request",
            10,
        );
    });

    it("своя новая битва стартует сразу, engine узнаёт о тренировке, зовутся 10 ботов", async () => {
        const open = await useCase.execute(HUMAN_2); // неполная обычная битва есть
        enqueue.mockClear();

        const battle = await train(HUMAN);

        expect(battle.id.value).not.toBe(open.id.value);
        expect(battle.status.value).toBe(BattleStatusEnum.Matched);
        expect(sent("matchmaking.matched")).toEqual([
            expect.objectContaining({joinedPlayerIds: ["human-1"], training: true}),
        ]);
        expect(sent("bot.connecting-request")).toHaveLength(10);
    });

    it("обычный Play в тренировку не попадает, по battleId чужой человек не входит", async () => {
        const training = await train(HUMAN);

        const other = await useCase.execute(HUMAN_2);

        expect(other.id.value).not.toBe(training.id.value);
        await expect(useCase.execute(new ProfileId("human-3"), training.id)).rejects.toThrow();
    });

    it("боты входят, сообщение о боте тоже помечено тренировкой; выбывший игрок возвращается", async () => {
        const training = await train(HUMAN);
        enqueue.mockClear();

        await useCase.execute(new ProfileId("bot-0"), training.id, ParticipantTypeEnum.Bot);
        await repository.removeActive(training.id, [HUMAN]);
        const back = await useCase.execute(HUMAN, training.id);

        expect(back.activePlayerIds.map(id => id.value)).toEqual(["bot-0", "human-1"]);
        expect(sent("matchmaking.matched").map(m => m.training)).toEqual([true, true]);
    });

    it("обычная битва тренировкой не помечена", async () => {
        const battle = await useCase.execute(HUMAN);
        await useCase.execute(HUMAN_2);

        expect(battle.training).toBe(false);
        expect(sent("matchmaking.matched").map(m => m.training)).toEqual([false]);
    });
});
