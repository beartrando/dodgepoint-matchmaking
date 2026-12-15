import BattleInitUseCase from "./battle-init";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";
import GameEnum from "../../../domain/battle/enums/game.enum";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import * as battleProto from "../../../contracts/proto/battle";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

/** Игры не смешиваются (TASK-60). */
describe("BattleInitUseCase: битвы разных игр", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;
    const id = (value: string) => new ProfileId(value);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(20, 2);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(repository, {enqueue} as unknown as JobService, "matchmaking.matched", "bot.connecting-request", 0);
    });

    it("игрок Spin Sword Arena не попадает в неполную битву Dodgepoint и наоборот", async () => {
        const dodge = await useCase.execute(id("d1"));
        const sword = await useCase.execute(id("s1"), null, null, false, false, false, GameEnum.SpinSword);
        const sword2 = await useCase.execute(id("s2"), null, null, false, false, false, GameEnum.SpinSword);
        const dodge2 = await useCase.execute(id("d2"));

        expect(sword.id).not.toEqual(dodge.id);
        expect(sword.game).toBe(GameEnum.SpinSword);
        expect(sword2.id).toEqual(sword.id);
        expect(dodge2.id).toEqual(dodge.id);
    });

    it("активная битва другой игры не возвращается — игрок получает битву своей игры", async () => {
        const dodge = await useCase.execute(id("p"));
        const sword = await useCase.execute(id("p"), null, null, false, false, false, GameEnum.SpinSword);

        expect(sword.id).not.toEqual(dodge.id);
        expect((await useCase.execute(id("p"), null, null, false, false, false, GameEnum.SpinSword)).id).toEqual(sword.id);
        expect((await useCase.execute(id("p"))).id).toEqual(dodge.id);
    });

    it("тренировка и «без ботов» — в своей игре; игра уходит в matchmaking.matched", async () => {
        const training = await useCase.execute(id("t"), null, null, false, false, true, GameEnum.SpinSword);
        const noBots = await useCase.execute(id("n"), null, null, false, true, false, GameEnum.SpinSword);

        expect(training.game).toBe(GameEnum.SpinSword);
        expect(noBots.game).toBe(GameEnum.SpinSword);
        const matched = enqueue.mock.calls.filter(([topic]) => topic === "matchmaking.matched").map(([, m]) => m);
        expect(matched.map(m => m.game)).toEqual([battleProto.Game.GAME_SPIN_SWORD, battleProto.Game.GAME_SPIN_SWORD]);
    });

    it("бот по battleId входит в битву любой игры", async () => {
        const sword = await useCase.execute(id("s1"), null, null, false, false, false, GameEnum.SpinSword);
        const bot = await useCase.execute(id("bot"), sword.id, ParticipantTypeEnum.Bot);

        expect(bot.id).toEqual(sword.id);
    });
});
