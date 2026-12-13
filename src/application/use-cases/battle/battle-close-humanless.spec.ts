import BattleInitUseCase from "./battle-init";
import BattleUpdatedUseCase from "./battle-updated";
import BattleLeaveUseCase from "./battle-leave";
import BattleCloseHumanlessUseCase from "./battle-close-humanless";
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

const TIMEOUT = 300;
const TOPIC = "matchmaking.battle-close";
const HUMAN = new ProfileId("human-1");
const HUMAN_2 = new ProfileId("human-2");
const BOT = new ProfileId("bot-1");
const BOT_2 = new ProfileId("bot-2");

describe("BattleCloseHumanlessUseCase: завершение битвы без людей (TASK-32)", () => {
    let clock: number;
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let enqueueTx: jest.Mock;
    let init: BattleInitUseCase;
    let updated: BattleUpdatedUseCase;
    let close: BattleCloseHumanlessUseCase;

    const now = () => new Date(clock);
    const advance = (seconds: number) => clock += seconds * 1000;
    const commands = (): string[] => enqueueTx.mock.calls
        .filter(([topic]) => topic === TOPIC)
        .map(([, message]) => message.battleId);
    const status = async (battleId: BattleId) => (await repository.findById(battleId))!.status.value;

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
        enqueueTx = jest.fn();
        const jobService = {enqueue, enqueueTx} as unknown as JobService;

        init = new BattleInitUseCase(repository, jobService, "matchmaking.matched");
        updated = new BattleUpdatedUseCase(repository);
        close = new BattleCloseHumanlessUseCase(repository, jobService, TOPIC, TIMEOUT);
    });

    /** Идущая битва: человек и бот. */
    async function battleWithHumanAndBot(): Promise<BattleId> {
        const battle = await init.execute(HUMAN);
        await bot(BOT);

        return battle.id;
    }

    it("последний человек ушёл — через 5 минут, не раньше, FINISHED и команда engine", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT - 1);
        expect(await close.execute(now())).toEqual([]);
        expect(await status(battleId)).toBe(BattleStatusEnum.Matched);

        advance(1);
        expect((await close.execute(now())).map(id => id.value)).toEqual([battleId.value]);
        expect(commands()).toEqual([battleId.value]);
        expect(await status(battleId)).toBe(BattleStatusEnum.Finished);
        expect((await repository.findById(battleId))!.activePlayerIds).toEqual([]);
    });

    it("явный выход последнего человека тоже запускает отсчёт", async () => {
        const battleId = await battleWithHumanAndBot();

        await new BattleLeaveUseCase(repository, {enqueue} as unknown as JobService, "matchmaking.matched")
            .execute(HUMAN, battleId);
        advance(TIMEOUT);
        await close.execute(now());

        expect(commands()).toEqual([battleId.value]);
    });

    it("команда одна: закрытая битва повторно не закрывается", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT);
        await close.execute(now());
        advance(TIMEOUT);
        await close.execute(now());

        expect(commands()).toEqual([battleId.value]);
    });

    it("человек вернулся до истечения — отсчёт сброшен и идёт заново", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT - 10);
        await init.execute(HUMAN, battleId);
        advance(10);
        await close.execute(now());
        expect(commands()).toEqual([]);

        await depart(battleId, HUMAN);
        advance(TIMEOUT - 1);
        await close.execute(now());
        expect(commands()).toEqual([]);

        advance(1);
        await close.execute(now());
        expect(commands()).toEqual([battleId.value]);
    });

    it("добрался новый человек — отсчёт сброшен", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT - 10);
        expect((await init.execute(HUMAN_2)).id.value).toBe(battleId.value);
        advance(TIMEOUT);
        await close.execute(now());

        expect(commands()).toEqual([]);
    });

    it("после закрытия вход в битву не проходит: человек попадает в другую", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT);
        await close.execute(now());

        // Вход по id закрытой битвы — как в любую завершённую: битвы для входа нет.
        await expect(init.execute(HUMAN, battleId)).rejects.toThrow("not found");
        expect((await init.execute(HUMAN_2)).id.value).not.toBe(battleId.value);
        expect(await repository.join(BOT_2, battleId, ParticipantTypeEnum.Bot)).toBeNull();
        expect(await status(battleId)).toBe(BattleStatusEnum.Finished);
    });

    it("людей в битве не было — не закрывается", async () => {
        const battle = await bot(BOT);
        await bot(BOT_2);

        await depart(battle.id, BOT_2);
        advance(TIMEOUT * 10);
        await close.execute(now());

        expect(commands()).toEqual([]);
    });

    it("выбывание и возврат бота отсчёт не сбрасывают", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT - 10);
        await depart(battleId, BOT);
        await bot(BOT, battleId);
        advance(10);
        await close.execute(now());

        expect(commands()).toEqual([battleId.value]);
    });

    it("человек, не подтвердивший старт, держит битву, пока engine его не выведет", async () => {
        const battleId = await battleWithHumanAndBot();

        await init.execute(HUMAN_2);
        await depart(battleId, HUMAN);
        advance(TIMEOUT);
        await close.execute(now());
        expect(commands()).toEqual([]);

        await depart(battleId, HUMAN_2);
        advance(TIMEOUT);
        await close.execute(now());
        expect(commands()).toEqual([battleId.value]);
    });

    it("команду поставить не удалось — битва не закрыта, следующая проверка повторяет", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        advance(TIMEOUT);
        enqueueTx.mockRejectedValueOnce(new Error("pg-boss down"));

        await expect(close.execute(now())).rejects.toThrow("pg-boss down");
        expect(await status(battleId)).toBe(BattleStatusEnum.Matched);

        expect((await close.execute(now())).map(id => id.value)).toEqual([battleId.value]);
        expect(await status(battleId)).toBe(BattleStatusEnum.Finished);
    });

    it("завершённая engine битва не закрывается повторно", async () => {
        const battleId = await battleWithHumanAndBot();

        await depart(battleId, HUMAN);
        await updated.execute({battleId, status: BattleStatusEnum.Finished, departedIds: []});
        advance(TIMEOUT);
        await close.execute(now());

        expect(commands()).toEqual([]);
    });
});
