import BattleExpireQueueUseCase from "./battle-expire-queue";
import BattleRepository from "../../../domain/battle/battle.repository";
import BattleId from "../../../domain/battle/value-objects/battle-id.vo";

describe("BattleExpireQueueUseCase", () => {
    it("истекают набирающиеся битвы без heartbeat дольше queueTtl", async () => {
        const expired = [new BattleId("b1")];
        const repository = {expireQueue: jest.fn().mockResolvedValue(expired)} as unknown as BattleRepository;
        const now = new Date("2026-01-01T00:10:00.000Z");

        const result = await new BattleExpireQueueUseCase(repository, 90).execute(now);

        expect(repository.expireQueue).toHaveBeenCalledWith(new Date("2026-01-01T00:08:30.000Z"));
        expect(result).toBe(expired);
    });
});
