import BattleInitUseCase from "./battle-init";
import BattleEntity from "../../../domain/battle/battle.entity";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleStatus from "../../../domain/battle/value-objects/battle-status.vo";
import BattlePlayerIds from "../../../domain/battle/value-objects/battle-player-ids.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleRepository from "../../../domain/battle/battle.repository";
import JobService from "../../../infrastructure/job/service";
import {NotFoundError} from "@shared/errors";

jest.mock("@shared/logger", () => ({
    __esModule: true,
    default: {log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn()},
}));

const BOT = new ProfileId("bot");
const PLAYER = new ProfileId("player");
const BATTLE_ID = new BattleId("battle-1");

const battle = (players: ProfileId[], active: ProfileId[], status = BattleStatusEnum.Matched): BattleEntity =>
    BattleEntity.create({
        id: BATTLE_ID,
        playerIds: new BattlePlayerIds(players),
        activePlayerIds: active,
        status: new BattleStatus(status),
    });

describe("BattleInitUseCase: вход по battleId", () => {
    let repository: jest.Mocked<BattleRepository>;
    let useCase: BattleInitUseCase;

    beforeEach(() => {
        repository = {
            findById: jest.fn(),
            save: jest.fn(),
            findActiveByProfileId: jest.fn(),
            findIncompleteForProfile: jest.fn(),
            createIfNoIncomplete: jest.fn(),
            join: jest.fn(),
            removeActive: jest.fn(),
            close: jest.fn(),
            leaveQueue: jest.fn(),
            touchQueue: jest.fn(),
            expireQueue: jest.fn(),
        };
        useCase = new BattleInitUseCase(
            repository,
            {enqueue: jest.fn()} as unknown as JobService,
            "matchmaking.matched",
        );
    });

    it("возвращает битву, если игрок в ней уже активен, без повторного входа", async () => {
        const current = battle([PLAYER, BOT], [PLAYER, BOT]);
        repository.findById.mockResolvedValue(current);

        await expect(useCase.execute(BOT, BATTLE_ID)).resolves.toBe(current);
        expect(repository.join).not.toHaveBeenCalled();
    });

    it("если битва недоступна (заполнена или закончилась) — NotFoundError", async () => {
        repository.findById.mockResolvedValue(battle([PLAYER, BOT], [PLAYER]));
        repository.join.mockResolvedValue(null);

        await expect(useCase.execute(BOT, BATTLE_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
});
