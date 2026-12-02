import BattleInitUseCase from "./battle-init";
import BattleEntity from "../../../domain/battle/battle.entity";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import BattleStatus from "../../../domain/battle/value-objects/battle-status.vo";
import BattlePlayerIds from "../../../domain/battle/value-objects/battle-player-ids.vo";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleRepository from "../../../domain/battle/battle.repository";
import JobService from "../../../infrastructure/job/service";
import OrchestrationClient from "../../../infrastructure/grpc/clients/orchestration.client";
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
    let orchestration: jest.Mocked<OrchestrationClient>;
    let useCase: BattleInitUseCase;

    beforeEach(() => {
        repository = {
            findById: jest.fn(),
            save: jest.fn(),
            findActiveByProfileId: jest.fn(),
            findIncompleteForProfile: jest.fn(),
            createIfNoIncomplete: jest.fn(),
            join: jest.fn(),
            revertJoin: jest.fn(),
            removeActive: jest.fn(),
            close: jest.fn(),
        };
        orchestration = {joinBattle: jest.fn()} as unknown as jest.Mocked<OrchestrationClient>;
        useCase = new BattleInitUseCase(
            repository,
            {enqueue: jest.fn()} as unknown as JobService,
            orchestration,
            "matchmaking.matched",
        );
    });

    it("возвращает битву, если игрок в ней уже активен, без повторного входа", async () => {
        const current = battle([PLAYER, BOT], [PLAYER, BOT]);
        repository.findById.mockResolvedValue(current);

        await expect(useCase.execute(BOT, BATTLE_ID)).resolves.toBe(current);
        expect(repository.join).not.toHaveBeenCalled();
    });

    it("выбывший возвращается в идущую битву через engine.Join", async () => {
        const before = battle([PLAYER, BOT], [PLAYER]);
        const after = battle([PLAYER, BOT], [PLAYER, BOT]);
        repository.findById.mockResolvedValue(before);
        repository.join.mockResolvedValue({battle: after, previousStatus: BattleStatusEnum.Matched, rejoined: true});
        orchestration.joinBattle.mockResolvedValue({battle: {id: BATTLE_ID.value}} as never);

        await expect(useCase.execute(BOT, BATTLE_ID)).resolves.toBe(after);
        expect(orchestration.joinBattle).toHaveBeenCalledWith(
            expect.objectContaining({battleId: BATTLE_ID.value, profileId: BOT.value}),
        );
        expect(repository.revertJoin).not.toHaveBeenCalled();
    });

    it("если engine не принял возврат — откат сохраняет игрока в истории битвы", async () => {
        const after = battle([PLAYER, BOT], [PLAYER, BOT]);
        repository.findById.mockResolvedValue(battle([PLAYER, BOT], [PLAYER]));
        repository.join.mockResolvedValue({battle: after, previousStatus: BattleStatusEnum.Matched, rejoined: true});
        orchestration.joinBattle.mockResolvedValue(null);

        await expect(useCase.execute(BOT, BATTLE_ID)).rejects.toBeInstanceOf(NotFoundError);
        expect(repository.revertJoin).toHaveBeenCalledWith(BOT, after.id, true);
    });

    it("если битва недоступна (заполнена или закончилась) — NotFoundError", async () => {
        repository.findById.mockResolvedValue(battle([PLAYER, BOT], [PLAYER]));
        repository.join.mockResolvedValue(null);

        await expect(useCase.execute(BOT, BATTLE_ID)).rejects.toBeInstanceOf(NotFoundError);
    });
});
