export const weeklyVideoMessage = "Muse 该账号本周视频次数已用完。请在 Muse 查看恢复时间，次数恢复后再重试。";

export function museWeeklyVideoLimit(detail: string) {
    return /每周视频生成数量上限|本周视频次数已用完|视频(?:生成)?额度已达(?:近|过去)\s*7\s*天上限|(?:近|过去)\s*7\s*天的视频(?:生成)?额度(?:昨天)?(?:已(?:经)?用完|仍未恢复)|weekly video generation limit|weekly limit for video generation|weekly video quota/i.test(detail);
}

export function museDailyLimit(detail: string) {
    return /今日视频次数已用完|每日视频生成数量上限|daily video generation limit/i.test(detail);
}

export function takeRounds<T>(configs: T[], count: number, byRound: boolean) {
    const takes = Array.from({ length: count }, (_, i) => i + 1);
    if (byRound) return takes.map(take => configs.map((cfgItem, segIdx) => ({ cfgItem, segIdx, take })));
    return [configs.flatMap((cfgItem, segIdx) => takes.map(take => ({ cfgItem, segIdx, take })))];
}
