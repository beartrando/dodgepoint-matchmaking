/** Отслеживание битвы без людей: из чего matchmaking решает, когда ботам выходить. */
export type HumanlessState = {
    /** В битве уже были люди (кто-то не из bot_ids). */
    humansSeen: boolean;
    /** С какого момента в битве только боты; null — люди есть или ещё не появлялись. */
    humanlessSince: Date | null;
};

/**
 * Новое состояние после изменения состава битвы (вход, уход). Человек среди
 * активных — люди были, отсчёт сброшен. Людей нет, но они были — отсчёт идёт
 * с первого такого момента. Людей ещё не было — отсчёта нет.
 *
 * PrismaBattleRepository делает то же самое в SQL (join, removeActive).
 */
export function trackHumanless(
    state: HumanlessState,
    activeIds: string[],
    botIds: string[],
    now: Date,
): HumanlessState {
    if (activeIds.some(id => !botIds.includes(id))) {
        return {humansSeen: true, humanlessSince: null};
    }

    if (!state.humansSeen) {
        return {humansSeen: false, humanlessSince: null};
    }

    return {humansSeen: true, humanlessSince: state.humanlessSince ?? now};
}
