import BattleStatus from "./battle-status.vo";
import BattleStatusEnum from "../enums/battle-status.enum";

const {Created, Matched, Finished, Cancelled, TimeOut} = BattleStatusEnum;

const canOverwrite = (incoming: BattleStatusEnum, stored: BattleStatusEnum): boolean =>
    BattleStatus.create(incoming).overwritableStatuses().includes(stored);

describe("BattleStatus: приоритет при закрытии битвы", () => {
    it("FINISHED главнее CANCELLED и TIMEOUT", () => {
        expect(canOverwrite(Finished, Cancelled)).toBe(true);
        expect(canOverwrite(Finished, TimeOut)).toBe(true);
        expect(canOverwrite(Cancelled, Finished)).toBe(false);
        expect(canOverwrite(TimeOut, Finished)).toBe(false);
    });

    it("CANCELLED и TIMEOUT закрывают битву из очереди", () => {
        for (const stored of [Created, Matched]) {
            expect(canOverwrite(Cancelled, stored)).toBe(true);
            expect(canOverwrite(TimeOut, stored)).toBe(true);
        }
    });

    it("в список не попадает Unknown — его нельзя сохранить", () => {
        expect(BattleStatus.create(Finished).overwritableStatuses()).not.toContain(BattleStatusEnum.Unknown);
    });
});
