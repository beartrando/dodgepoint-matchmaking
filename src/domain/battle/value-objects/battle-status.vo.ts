import BattleStatusEnum from "../enums/battle-status.enum";

/** Статусы, которые могут быть сохранены (Unknown — только признак ошибки маппинга). */
const ALL = Object.values(BattleStatusEnum).filter(status => status !== BattleStatusEnum.Unknown);
const FINAL = [BattleStatusEnum.Finished, BattleStatusEnum.Cancelled, BattleStatusEnum.TimeOut];

export class BattleStatus {
    constructor(
        readonly value: BattleStatusEnum,
    ) {
    }

    static create(status: BattleStatusEnum) {
        return new BattleStatus(status);
    }

    equals(other: BattleStatus): boolean {
        return this.value === other.value;
    }

    isFinal(): boolean {
        return FINAL.includes(this.value);
    }

    /**
     * Сохранённые статусы, которые можно заменить этим. Приоритет:
     *  - Finished заменяет любой статус;
     *  - Cancelled и TimeOut заменяют любой, кроме Finished;
     *  - нефинальный статус не заменяет финальный.
     */
    overwritableStatuses(): BattleStatusEnum[] {
        if (this.value === BattleStatusEnum.Finished) {
            return [...ALL];
        }

        if (this.isFinal()) {
            return ALL.filter(status => status !== BattleStatusEnum.Finished);
        }

        return ALL.filter(status => !FINAL.includes(status));
    }
}

export default BattleStatus;
