export function museDailyLimit(detail: string) {
    return /今日视频次数已用完|每日视频生成数量上限|daily video generation limit/i.test(detail);
}

export function takeRounds<T>(configs: T[], count: number, byRound: boolean) {
    const takes = Array.from({ length: count }, (_, i) => i + 1);
    if (byRound) return takes.map(take => configs.map((cfgItem, segIdx) => ({ cfgItem, segIdx, take })));
    return [configs.flatMap((cfgItem, segIdx) => takes.map(take => ({ cfgItem, segIdx, take })))];
}
