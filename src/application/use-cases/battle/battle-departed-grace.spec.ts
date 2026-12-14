import BattleInitUseCase from "./battle-init";
import BattleUpdatedUseCase from "./battle-updated";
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
const GRACE = 10;
const HUMAN = new ProfileId("human-1");
const BOT = new ProfileId("bot-1");

/** TASK-43: запоздавший battle_updated не выкидывает вернувшегося игрока. */
describe("battle_updated после повторного входа (TASK-43)", () => {
    let clock: number;
    let repository: InMemoryBattleRepository;
    let enqueueTx: jest.Mock;
    let init: BattleInitUseCase;
    let updated: BattleUpdatedUseCase;
    let close: BattleCloseHumanlessUseCase;

    const now = () => new Date(clock);
    const advance = (seconds: number) => clock += seconds * 1000;
    const row = (battleId: BattleId) => repository.rows.get(battleId.value)!;
    const depart = (battleId: BattleId, ...ids: ProfileId[]) => updated.execute({
        battleId,
        status: BattleStatusEnum.Started,
        departedIds: ids,
    });

    beforeEach(() => {
        clock = 1_000_000;
        repository = new InMemoryBattleRepository(20, 2, now, GRACE);
        enqueueTx = jest.fn();
        const jobService = {enqueue: jest.fn(), enqueueTx} as unknown as JobService;

        init = new BattleInitUseCase(repository, jobService, "matchmaking.matched");
        updated = new BattleUpdatedUseCase(repository);
        close = new BattleCloseHumanlessUseCase(repository, jobService, "matchmaking.battle-close", TIMEOUT);
    });

    /** Идущая битва: человек и бот; человек выбыл. */
    const eliminated = async () => {
        const battle = await init.execute(HUMAN);
        await init.execute(BOT, battle.id, ParticipantTypeEnum.Bot);
        advance(60);
        await depart(battle.id, HUMAN);
        expect(row(battle.id).humanlessSince).not.toBeNull();
        return battle.id;
    };

    it("вернулся, затем пришёл устаревший «ушёл» — игрок остаётся активным, отсчёт без людей не идёт", async () => {
        const battleId = await eliminated();
        advance(5);

        await init.execute(HUMAN);
        expect(row(battleId).active).toContain(HUMAN.value);
        expect(row(battleId).humanlessSince).toBeNull();

        advance(1);
        await depart(battleId, HUMAN); // снимок снят до возвращения

        expect(row(battleId).active).toContain(HUMAN.value);
        expect(row(battleId).humanlessSince).toBeNull();

        advance(TIMEOUT + 1);
        expect(await close.execute(now())).toEqual([]);
        expect(row(battleId).status).toBe(BattleStatusEnum.Matched);
        expect(enqueueTx).not.toHaveBeenCalled();
    });

    it("после окна «ушёл» снова работает: игрок уходит, отсчёт идёт", async () => {
        const battleId = await eliminated();
        await init.execute(HUMAN);

        advance(GRACE);
        await depart(battleId, HUMAN);

        expect(row(battleId).active).not.toContain(HUMAN.value);
        expect(row(battleId).humanlessSince).not.toBeNull();
    });

    it("closeHumanless не закрывает битву с активным человеком даже при устаревшей отметке", async () => {
        const battleId = await eliminated();
        await init.execute(HUMAN);
        // отметка осталась, будто сброс не дошёл
        row(battleId).humanlessSince = now();

        advance(TIMEOUT + 1);

        expect(await close.execute(now())).toEqual([]);
        expect(row(battleId).status).toBe(BattleStatusEnum.Matched);
    });
});
