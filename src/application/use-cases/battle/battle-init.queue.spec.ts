import BattleInitUseCase from "./battle-init";
import BattleUpdatedUseCase from "./battle-updated";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import JobService from "../../../infrastructure/job/service";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import InMemoryBattleRepository from "./testing/in-memory-battle.repository";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const BATTLE_SIZE = 20;
const START_SIZE = 2;

const player = (n: number) => new ProfileId(`player-${n}`);
const players = (count: number, from = 1) => Array.from({length: count}, (_, i) => player(from + i));

describe("BattleInitUseCase: добор в битву размером 20", () => {
    let repository: InMemoryBattleRepository;
    let enqueue: jest.Mock;
    let useCase: BattleInitUseCase;

    /** Кого engine должен принять, по сообщениям matchmaking.matched. */
    const joinedPerMessage = (): string[][] => enqueue.mock.calls.map(([, message]) => message.joinedPlayerIds);

    beforeEach(() => {
        repository = new InMemoryBattleRepository(BATTLE_SIZE, START_SIZE);
        enqueue = jest.fn();
        useCase = new BattleInitUseCase(
            repository,
            {enqueue} as unknown as JobService,
            "matchmaking.matched",
        );
    });

    it("второй, третий и двадцатый игрок входят в одну битву, двадцать первый получает новую", async () => {
        const battleIds: string[] = [];

        for (const profileId of players(21)) {
            battleIds.push((await useCase.execute(profileId)).id.value);
        }

        const first = battleIds[0];

        expect(battleIds.slice(0, 20).every(id => id === first)).toBe(true);
        expect(battleIds[20]).not.toBe(first);

        const battle = repository.rows.get(first)!;

        expect(battle.active).toHaveLength(20);
        expect(battle.status).toBe(BattleStatusEnum.Matched);
        // Старт — при втором участнике (оба в сообщении); третий…двадцатый — каждый своим сообщением.
        expect(joinedPerMessage()).toEqual([
            [player(1).value, player(2).value],
            ...players(18, 3).map(profileId => [profileId.value]),
        ]);
        expect(enqueue.mock.calls.every(([topic, message]) => topic === "matchmaking.matched" && message.battle.id === first))
            .toBe(true);
        expect(repository.rows.get(battleIds[20])!.status).toBe(BattleStatusEnum.Created);
    });

    it("два игрока, одновременно начавшие поиск при пустой очереди, попадают в одну битву", async () => {
        const [a, b] = await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);

        expect(a.id.value).toBe(b.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(repository.battles()[0].status).toBe(BattleStatusEnum.Matched);
    });

    it("одновременные Init не превышают размер битвы и не плодят полупустые битвы", async () => {
        await Promise.all(players(50).map(profileId => useCase.execute(profileId)));

        const sizes = repository.battles().map(b => b.active.length).sort((x, y) => y - x);

        expect(sizes).toEqual([20, 20, 10]);
    });

    it("повторный Init ждущего игрока возвращает его битву и продлевает её в очереди", async () => {
        const first = await useCase.execute(player(1));
        const again = await useCase.execute(player(1));

        expect(again.id.value).toBe(first.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(repository.touched).toEqual([`${player(1).value}@${first.id.value}`]);
        expect(enqueue).not.toHaveBeenCalled();
    });

    it("повторный Init в сформированной битве очередь не трогает, приём уходит в engine заново (TASK-17)", async () => {
        await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);
        enqueue.mockClear();

        await useCase.execute(player(1));

        expect(repository.touched).toEqual([]);
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue.mock.calls[0][1].joinedPlayerIds).toEqual([player(1).value]);
    });

    it("выбывший возвращается в свою идущую битву по battleId — engine получает только его", async () => {
        const [a] = await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);

        await new BattleUpdatedUseCase(repository).execute({
            battleId: a.id,
            status: BattleStatusEnum.Started,
            departedIds: [player(2)],
        });
        enqueue.mockClear();

        const back = await useCase.execute(player(2), a.id);

        expect(back.id.value).toBe(a.id.value);
        expect(joinedPerMessage()).toEqual([[player(2).value]]);
        expect(repository.rows.get(a.id.value)!.players).toEqual([player(1).value, player(2).value]);
    });

    it("«Играть» без battleId возвращает выбывшего в его прошлую неполную битву (TASK-33)", async () => {
        const [a] = await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);

        await new BattleUpdatedUseCase(repository).execute({
            battleId: a.id,
            status: BattleStatusEnum.Started,
            departedIds: [player(2)],
        });
        enqueue.mockClear();

        const back = await useCase.execute(player(2));

        expect(back.id.value).toBe(a.id.value);
        expect(repository.battles()).toHaveLength(1);
        expect(joinedPerMessage()).toEqual([[player(2).value]]);
        expect(repository.rows.get(a.id.value)!.players).toEqual([player(1).value, player(2).value]);
    });

    it("TASK-41: публикация matched не удалась — init отвечает ошибкой, а не битвой; повторный init публикует заново", async () => {
        const first = await useCase.execute(player(1));
        enqueue.mockRejectedValueOnce(new Error("publish failed"));

        // Второй игрок формирует битву, но сообщение в engine не записалось: успеха клиент не получает.
        await expect(useCase.execute(player(2))).rejects.toThrow("publish failed");
        expect(repository.rows.get(first.id.value)!.status).toBe(BattleStatusEnum.Matched);

        // Клиент повторяет init (с id или без) — matchmaking видит его в битве и отправляет приём заново.
        const again = await useCase.execute(player(2), first.id);

        expect(again.id.value).toBe(first.id.value);
        expect(joinedPerMessage().at(-1)).toEqual([player(2).value]);
        expect(enqueue).toHaveBeenLastCalledWith("matchmaking.matched", expect.anything());
    });

    it("вышедший освобождает место: в полную битву снова входит новый игрок", async () => {
        for (const profileId of players(20)) {
            await useCase.execute(profileId);
        }

        const battle = repository.battles()[0];
        const updated = new BattleUpdatedUseCase(repository);

        await updated.execute({
            battleId: new BattleId(battle.id),
            status: BattleStatusEnum.Started,
            departedIds: [player(5)],
        });

        const newcomer = await useCase.execute(player(21));

        expect(newcomer.id.value).toBe(battle.id);
        expect(battle.active).toHaveLength(20);
        expect(battle.active).toContain(player(21).value);
        expect(repository.battles()).toHaveLength(1);
    });

    describe("боты (type = Bot)", () => {
        const BOT = new ProfileId("bot-1");
        const messages = (): any[] => enqueue.mock.calls.map(([, message]) => message);

        it("бот, создавший битву, попадает в bot_ids; при старте в engine уходят bot_ids и active_player_ids", async () => {
            const created = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            expect(created.botIds.map(id => id.value)).toEqual([BOT.value]);

            await useCase.execute(player(1));

            expect(messages()).toHaveLength(1);
            expect(messages()[0].battle.botIds).toEqual([BOT.value]);
            expect(messages()[0].battle.activePlayerIds).toEqual([BOT.value, player(1).value]);
            expect(messages()[0].joinedPlayerIds).toEqual([BOT.value, player(1).value]);
        });

        it("бот, добранный в идущую битву, дописывается в bot_ids; люди туда не попадают", async () => {
            await Promise.all([useCase.execute(player(1)), useCase.execute(player(2))]);
            enqueue.mockClear();

            const battle = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            expect(battle.botIds.map(id => id.value)).toEqual([BOT.value]);
            expect(messages()[0].battle.botIds).toEqual([BOT.value]);
            expect(messages()[0].battle.activePlayerIds).toEqual([player(1).value, player(2).value, BOT.value]);
            expect(messages()[0].joinedPlayerIds).toEqual([BOT.value]);
        });

        it("бот, вернувшийся по battleId после выбывания, в bot_ids не дублируется", async () => {
            await useCase.execute(player(1));
            const battle = await useCase.execute(BOT, null, ParticipantTypeEnum.Bot);

            await new BattleUpdatedUseCase(repository).execute({
                battleId: battle.id,
                status: BattleStatusEnum.Started,
                departedIds: [BOT],
            });

            const back = await useCase.execute(BOT, battle.id, ParticipantTypeEnum.Bot);

            expect(back.botIds.map(id => id.value)).toEqual([BOT.value]);
            expect(back.activePlayerIds.map(id => id.value)).toEqual([player(1).value, BOT.value]);
        });

        it("человек без типа в bot_ids не попадает", async () => {
            const battle = await useCase.execute(player(1));

            expect(battle.botIds).toEqual([]);
        });
    });
});
