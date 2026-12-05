export const messageProducersConfig: Record<string, string> = {
    matchmakingMatched: process.env.MESSAGE_PRODUCER_TOPIC_MATCHMAKING_MATCHED ?? 'matchmaking.matched',
    botConnectingRequest: process.env.MESSAGE_PRODUCER_TOPIC_BOT_CONNECTING_REQUEST ?? 'bot.connecting-request',
    botLeaveRequest: process.env.MESSAGE_PRODUCER_TOPIC_BOT_LEAVE_REQUEST ?? 'bot.leave-request',
};
export default messageProducersConfig;
