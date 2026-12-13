import BattleInitUseCase from "./battle-init";
import BattleLeaveUseCase from "./battle-leave";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import {NotFoundError} from "@shared/errors";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const A = new ProfileId("a");
const B = new ProfileId("b");
const C = new ProfileId("c");

describe("BattleLeaveUseCase: явный выход (TASK-19)", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let init: BattleInitUseCase;
    let leave: BattleLeaveUseCase;

    const matched = (): Array<{ joinedPlayerIds: string[]; leftPlayerIds: string[]; battle: { activePlayerIds: string[] } }> =>
        enqueue.mock.calls.filter(([topic]) => topic === "matchmaking.matched").map(([, message]) => message);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(20, 2);
        enqueue = jest.fn();
        const jobService = {enqueue} as unknown as JobService;
        init = new BattleInitUseCase(repository, jobService, "matchmaking.matched");
        leave = new BattleLeaveUseCase(repository, jobService, "matchmaking.matched");
    });

    it("из набирающейся битвы: игрок убран, опустевшая битва отменена, в engine ничего не уходит", async () => {
        const battle = await init.execute(A);

        expect(await leave.execute(A, battle.id)).toBe(true);

        expect((await repository.findById(battle.id))!.status.value).toBe(BattleStatusEnum.Cancelled);
        expect(matched()).toEqual([]);
    });

    it("из сформированной битвы: место освобождено, выход уходит в engine через matchmaking.matched", async () => {
        const battle = await init.execute(A);
        await init.execute(B);
        enqueue.mockClear();

        expect(await leave.execute(B, battle.id)).toBe(true);

        const after = (await repository.findById(battle.id))!;

        expect(after.status.value).toBe(BattleStatusEnum.Matched);
        expect(after.activePlayerIds.map(id => id.value)).toEqual(["a"]);
        expect(matched()).toEqual([expect.objectContaining({
            joinedPlayerIds: [],
            leftPlayerIds: ["b"],
            battle: expect.objectContaining({activePlayerIds: ["a"]}),
        })]);
    });

    it("повтор выхода ничего не меняет и в engine не уходит", async () => {
        const battle = await init.execute(A);
        await init.execute(B);
        await leave.execute(B, battle.id);
        enqueue.mockClear();

        expect(await leave.execute(B, battle.id)).toBe(false);
        expect(matched()).toEqual([]);
    });

    it("запоздавший heartbeat Init с battleId после выхода не возвращает игрока: NOT_FOUND", async () => {
        const battle = await init.execute(A);
        await init.execute(C);
        await leave.execute(A, battle.id);

        await expect(init.execute(A, battle.id)).rejects.toBeInstanceOf(NotFoundError);
        expect((await repository.findById(battle.id))!.activePlayerIds.map(id => id.value)).toEqual(["c"]);
    });

    it("«Играть» после выхода может вернуть в ту же идущую битву, отметка выхода снимается (TASK-33)", async () => {
        const battle = await init.execute(A);
        await init.execute(B);
        await leave.execute(A, battle.id);
        enqueue.mockClear();

        const next = await init.execute(A);

        expect(next.id.value).toBe(battle.id.value);
        expect(next.activePlayerIds.map(id => id.value)).toEqual(["b", "a"]);
        expect(matched()).toEqual([expect.objectContaining({joinedPlayerIds: ["a"], leftPlayerIds: []})]);
        expect(repository.rows.get(battle.id.value)!.left ?? []).toEqual([]);
    });

    it("rejoin возвращает вышедшего игрока в битву, после чего выход снова работает", async () => {
        const battle = await init.execute(A);
        await init.execute(B);
        await leave.execute(A, battle.id);
        enqueue.mockClear();

        const back = await init.execute(A, battle.id, null, true);

        expect(back.activePlayerIds.map(id => id.value)).toEqual(["b", "a"]);
        expect(matched()).toEqual([expect.objectContaining({joinedPlayerIds: ["a"], leftPlayerIds: []})]);
        expect(await leave.execute(A, battle.id)).toBe(true);
    });
});
