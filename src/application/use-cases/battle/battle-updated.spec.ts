import BattleUpdatedUseCase from "./battle-updated";
import BattleInitUseCase from "./battle-init";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const A = new ProfileId("a");
const B = new ProfileId("b");

/** TASK-44: битва, которую matchmaking уже завершил, но engine ещё ведёт (зомби), закрывается в engine. */
describe("BattleUpdatedUseCase: зомби-битвы engine (TASK-44)", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleUpdatedUseCase;

    const closes = () => enqueue.mock.calls.filter(([topic]) => topic === "matchmaking.battle-close").map(([, m]) => m);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(20, 2);
        enqueue = jest.fn();
        useCase = new BattleUpdatedUseCase(repository, {jobService: {enqueue}, topic: "matchmaking.battle-close"});
    });

    const matchedBattle = async () => {
        const init = new BattleInitUseCase(repository, {enqueue: jest.fn()} as unknown as JobService, "matchmaking.matched");
        const battle = await init.execute(A);
        await init.execute(B);
        return battle.id;
    };

    it("идущая битва, завершённая в matchmaking, — в engine уходит команда закрытия", async () => {
        const battleId = await matchedBattle();
        await repository.close(battleId, BattleStatusEnum.Finished);

        await useCase.execute({battleId, status: BattleStatusEnum.Started, departedIds: []});

        expect(closes()).toEqual([{battleId: battleId.value}]);
    });

    it("битва, которую matchmaking не знает, — тоже закрывается", async () => {
        await useCase.execute({battleId: new BattleId("unknown"), status: BattleStatusEnum.Started, departedIds: []});

        expect(closes()).toEqual([{battleId: "unknown"}]);
    });

    it("живая битва не закрывается: ушедшие освобождают места, как раньше", async () => {
        const battleId = await matchedBattle();

        await useCase.execute({battleId, status: BattleStatusEnum.Started, departedIds: [B]});

        expect(closes()).toEqual([]);
        expect((await repository.findById(battleId))!.activePlayerIds.map(id => id.value)).toEqual(["a"]);
    });

    it("завершение из engine закрывает битву в matchmaking без команды обратно", async () => {
        const battleId = await matchedBattle();

        await useCase.execute({battleId, status: BattleStatusEnum.Finished, departedIds: []});

        expect((await repository.findById(battleId))!.status.value).toBe(BattleStatusEnum.Finished);
        expect(closes()).toEqual([]);
    });
});
