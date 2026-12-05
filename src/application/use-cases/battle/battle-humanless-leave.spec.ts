import BattleInitUseCase from "./battle-init";
import BattleUpdatedUseCase from "./battle-updated";
import BattleHumanlessLeaveUseCase from "./battle-humanless-leave";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const DELAY = 60;
const HUMAN = new ProfileId("human-1");
const HUMAN_2 = new ProfileId("human-2");
const BOT = new ProfileId("bot-1");
const BOT_2 = new ProfileId("bot-2");

describe("BattleHumanlessLeaveUseCase: ботам выйти из битвы без людей", () => {
    let clock: number;
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let init: BattleInitUseCase;
    let updated: BattleUpdatedUseCase;
    let humanless: BattleHumanlessLeaveUseCase;

    const now = () => new Date(clock);
    const advance = (seconds: number) => clock += seconds * 1000;
    const leaveRequests = (): string[] => enqueue.mock.calls
        .filter(([topic]) => topic === "bot.leave-request")
        .map(([, message]) => message.battleId);

    const depart = (battleId: BattleId, ...ids: ProfileId[]) => updated.execute({
        battleId,
        status: BattleStatusEnum.Started,
        departedIds: ids,
    });

    const bot = (id: ProfileId, battleId: BattleId | null = null) => init.execute(id, battleId, ParticipantTypeEnum.Bot);

    beforeEach(() => {
        clock = 1_000_000;
        repository = new InMemoryBattleRepository(20, 2, now);
        enqueue = jest.fn();
        const jobService = {enqueue} as unknown as JobService;

        init = new BattleInitUseCase(repository, jobService, "matchmaking.matched");
        updated = new BattleUpdatedUseCase(repository);
        humanless = new BattleHumanlessLeaveUseCase(repository, jobService, "bot.leave-request", DELAY);
    });

    /** Идущая битва: человек и бот. */
    async function battleWithHumanAndBot(): Promise<BattleId> {
        const battle = await init.execute(HUMAN);
        await bot(BOT);

        return battle.id;
    }

    it("последний человек ушёл — команда ботам через 60 с, не раньше", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY - 1);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);

        advance(1);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("команда отправляется один раз", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY);
        await humanless.execute(now());
        advance(DELAY);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("человек вернулся до истечения — отсчёт сброшен", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY - 10);
        await init.execute(HUMAN, battleId);
        advance(10);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);

        await depart(battleId, HUMAN);
        advance(DELAY - 1);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);

        advance(1);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("добрался новый человек — отсчёт сброшен", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY - 10);
        await init.execute(HUMAN_2);
        advance(DELAY);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);
    });

    it("людей в битве не было — команды нет", async () => {
        const battle = await bot(BOT);
        await bot(BOT_2);

        await depart(battle.id, BOT_2);
        advance(DELAY * 10);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);
    });

    it("выбывание и возврат бота отсчёт не сбрасывают", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY - 10);
        await depart(battleId, BOT);
        await bot(BOT, battleId);
        advance(10);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("человек, не подтвердивший старт, держит битву, пока engine его не выведет", async () => {
        const battleId = await battleWithHumanAndBot();

        // Добрался второй человек и не подключился (BattleStart): он активен.
        await init.execute(HUMAN_2);
        await depart(battleId, HUMAN);
        advance(DELAY);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);

        // engine вывел его по startTimeout — отсчёт пошёл.
        await depart(battleId, HUMAN_2);
        advance(DELAY);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("не удалось отправить — следующая проверка повторяет", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(DELAY);
        enqueue.mockImplementation(async (topic: string) => {
            if (topic === "bot.leave-request") {
                throw new Error("pg-boss down");
            }
        });

        expect(await humanless.execute(now())).toEqual([]);

        enqueue.mockReset();
        const sent = await humanless.execute(now());

        expect(sent.map(id => id.value)).toEqual([battleId.value]);
        expect(leaveRequests()).toEqual([battleId.value]);
    });

    it("завершённая битва команд не получает", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        await updated.execute({battleId, status: BattleStatusEnum.Finished, departedIds: []});
        advance(DELAY);
        await humanless.execute(now());

        expect(leaveRequests()).toEqual([]);
    });
});
