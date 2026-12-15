import {MatchmakingHandler} from "./matchmaking.handler";
import BattleInitUseCase from "../../../application/use-cases/battle/battle-init";
import BattleEntity from "../../../domain/battle/battle.entity";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";
import BattlePlayerIds from "../../../domain/battle/value-objects/battle-player-ids.vo";
import ProfileId from "../../../domain/profile/value-objects/profile-id.vo";
import BattleStatus from "../../../domain/battle/value-objects/battle-status.vo";
import BattleStatusEnum from "../../../domain/battle/enums/battle-status.enum";
import ParticipantTypeEnum from "../../../domain/battle/enums/participant-type.enum";
import {ParticipantType} from "../../../contracts/proto/battle";
import GameEnum from "../../../domain/battle/enums/game.enum";

function makeBattle(id: string): BattleEntity {
    return BattleEntity.create({
        id: new BattleId(id),
        playerIds: new BattlePlayerIds([new ProfileId('profile-1')]),
        status: new BattleStatus(BattleStatusEnum.Matched),
    });
}

describe('MatchmakingHandler', () => {
    let handler: MatchmakingHandler;
    let useCase: jest.Mocked<BattleInitUseCase>;

    beforeEach(() => {
        useCase = {
            execute: jest.fn(),
        } as unknown as jest.Mocked<BattleInitUseCase>;

        handler = new MatchmakingHandler(useCase, {} as any);
    });

    function runInit(request: any) {
        const callback = jest.fn();
        return handler
            .init({request} as any, callback)
            .then(() => callback.mock.calls[0]);
    }

    it("возвращает свойства битвы", async () => {
        useCase.execute.mockResolvedValue(makeBattle('battle-1'));

        const [err, result] = await runInit({profileId: 'profile-1', battleId: 'battle-1'});

        expect(err).toBeNull();
        expect(result.properties.id).toBe('battle-1');
        expect(useCase.execute).toHaveBeenCalledWith(
            expect.anything(),
            expect.anything(),
            null,
            false,
            false,
            false,
            GameEnum.Dodgepoint,
        );
    });

    it("type = BOT передаётся в вход как Bot; в ответе bot_ids и active_player_ids", async () => {
        useCase.execute.mockResolvedValue(BattleEntity.create({
            id: new BattleId('battle-1'),
            playerIds: new BattlePlayerIds([new ProfileId('profile-1'), new ProfileId('bot-1')]),
            activePlayerIds: [new ProfileId('bot-1')],
            botIds: [new ProfileId('bot-1')],
            status: new BattleStatus(BattleStatusEnum.Matched),
        }));

        const [err, result] = await runInit({profileId: 'bot-1', battleId: '', type: ParticipantType.PARTICIPANT_TYPE_BOT});

        expect(err).toBeNull();
        expect(useCase.execute).toHaveBeenCalledWith(expect.anything(), null, ParticipantTypeEnum.Bot, false, false, false, GameEnum.Dodgepoint);
        expect(result.properties.botIds).toEqual(['bot-1']);
        expect(result.properties.activePlayerIds).toEqual(['bot-1']);
    });
});
