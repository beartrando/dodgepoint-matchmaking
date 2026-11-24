import ProfileId from "../../profile/value-objects/profile-id.vo";

/** Состав участников битвы. Предельный размер задаёт конфиг matchmaking (battleSize). */
export class BattlePlayerIds {
    constructor(
        readonly value: readonly ProfileId[],
    ) {
        if (value.length < 1) {
            throw new Error("Battle must contain at least one player");
        }

        if (new Set(value.map(id => id.value)).size !== value.length) {
            throw new Error("Players must be different");
        }
    }
}

export default BattlePlayerIds;
