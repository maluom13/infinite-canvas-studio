export type MuseQuotaInfo = {
    plan?: string;
    weeklyUsedPct?: number | null;
    weeklyReset?: string;
    extraLeft?: string;
    extraUsedPct?: number | null;
    extraExpires?: string;
    checkedAt?: number | null;
};

export type MuseAccountInfo = {
    weeklyVideoLimitedAt?: number;
    videoDays?: { day: string; firstLimit?: string; timeouts?: number }[];
    id?: string;
    label?: string;
    status?: string;
    ready?: boolean;
    enabled?: boolean;
    expiresAt?: number | null;
    expiresEstimated?: boolean;
    useCount?: number;
    lastUsed?: number | null;
    note?: string;
    createdAt?: number | null;
    lastKeepalive?: number | null;
    syncedAt?: number | null;
    cookieCount?: number | null;
    essentialOk?: boolean | null;
    proxyServer?: string;
    quota?: MuseQuotaInfo | null;
    videoCapabilities?: Record<string, { success?: number; failure?: number }>;
};

export type NoteSeverity = "none" | "ok" | "info" | "error";

const OK_NOTE_RE = /^(?:会话正常|会话有效|保活成功|登录成功|检测正常|测试通过|session\s+ok|ok\b)/i;
const INFO_NOTE_RE = /^(?:已更新\s*cookie|代理已修改|已同步|待验证|测试未确认)/i;
// 网络探测失败不会证明 Cookie 失效。保留上一次可用状态，并用信息色提示用户稍后重试。
const TRANSIENT_NOTE_RE = /(?:保活未确认|暂时无法确认|网络请求失败|连接失败|连接超时|安全连接失败|连接中断|Timeout|SSLError|ConnectionError|ProxyError|请求超时)/i;

export function hasMuseNetworkIssue(account: MuseAccountInfo) {
    return TRANSIENT_NOTE_RE.test(account.note || "");
}

export function museAccountNote(account: MuseAccountInfo) {
    const note = account.note || "";
    if (hasMuseNetworkIssue(account)) {
        const reason = /超时|Timeout/i.test(note) ? "连接超时" : /SSL|安全连接/i.test(note) ? "安全连接失败"
            : /ProxyError|代理连接失败/i.test(note) ? "代理连接失败" : "暂时无法确认连接";
        return reason + "，请检查网络后再点「检查登录」。本次未确认登录失效。";
    }
    if (isMuseLoginInvalid(account)) return "登录已失效，请重新登录。若不再使用，可移除本机记录。";
    return note;
}

/** 清理建议只针对明确的登录失效，不能把整个「异常或停用」分组当作失效。 */
export function isMuseLoginInvalid(account: MuseAccountInfo) {
    const note = account.note || "";
    if (account.enabled === false || account.ready || TRANSIENT_NOTE_RE.test(note)
        || /(?:额度|次数|限额).{0,8}(?:不足|已满|用完|耗尽|达到|上限)|验证码|待验证/.test(note)) return false;
    if (account.status === "expired" && !account.expiresEstimated) return true;
    return (account.status === "error" || account.status === "expired") &&
        /会话认证失败|保活认证失败|(?:登录态?|会话|cookie)(?:已|已被)?(?:过期|失效|无效)|未登录|session (?:expired|invalid)/i.test(note);
}

/**
 * 区分 Muse2API 写入的 account.note 到底是「正常检测结果」还是「真正异常」。
 * 以前只要 note 非空就套橙色「最近一次异常：」框，导致「会话正常 (VM: UNKNOWN)」也被当成报错。
 */
export function classifyAccountNote(note?: string | null, status?: string): NoteSeverity {
    const text = (note || "").trim();
    if (!text) return "none";
    if (TRANSIENT_NOTE_RE.test(text)) return "info";
    if (status === "error" || status === "expired") return "error";
    if (OK_NOTE_RE.test(text) && !/(失败|异常|过期|失效|error|timeout|超时|denied|401|403)/i.test(text)) {
        return "ok";
    }
    if (INFO_NOTE_RE.test(text)) return "info";
    return "error";
}

const MONTH_MAP: Record<string, number> = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
};

/**
 * 解析「12月12日」「Sep 30」「2026-12-12」这类重置日期，判断相比 checkedAt 之后是否已经跨过重置日。
 */
export function hasWeeklyResetPassed(quota?: MuseQuotaInfo | null, nowMs = Date.now()): boolean {
    const resetRaw = (quota?.weeklyReset || "").trim();
    const checkedAt = quota?.checkedAt;
    if (!resetRaw || !checkedAt) return false;
    const checkedMs = checkedAt * 1000;
    if (!Number.isFinite(checkedMs) || checkedMs >= nowMs) return false;

    let month = 0;
    let day = 0;
    let explicitYear = 0;

    const zh = /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日?/.exec(resetRaw);
    if (zh) {
        explicitYear = zh[1] ? Number(zh[1]) : 0;
        month = Number(zh[2]);
        day = Number(zh[3]);
    } else {
        const iso = /(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(resetRaw);
        if (iso) {
            explicitYear = Number(iso[1]);
            month = Number(iso[2]);
            day = Number(iso[3]);
        } else {
            const en = /([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s*(\d{4}))?/.exec(resetRaw);
            if (en) {
                month = MONTH_MAP[en[1].toLowerCase()] || 0;
                day = Number(en[2]);
                explicitYear = en[3] ? Number(en[3]) : 0;
            }
        }
    }

    if (!month || !day || month > 12 || day > 31) return false;
    const checkedDate = new Date(checkedMs);
    const year = explicitYear || checkedDate.getFullYear();
    let candidate = new Date(year, month - 1, day, 0, 0, 0, 0).getTime();
    // 跨年情况（如 12月28日 检查，重置日是 1月4日）
    if (!explicitYear && candidate + 86_400_000 < checkedMs) {
        candidate = new Date(year + 1, month - 1, day, 0, 0, 0, 0).getTime();
    }
    return checkedMs < candidate && nowMs >= candidate;
}

const STALE_QUOTA_MS = 12 * 3_600_000;

export function getQuotaFreshness(quota?: MuseQuotaInfo | null, nowMs = Date.now()): {
    missing: boolean;
    stale: boolean;
    resetPassed: boolean;
} {
    if (!quota || !quota.checkedAt) {
        return { missing: true, stale: true, resetPassed: false };
    }
    const resetPassed = hasWeeklyResetPassed(quota, nowMs);
    const ageMs = nowMs - quota.checkedAt * 1000;
    return {
        missing: false,
        stale: resetPassed || ageMs > STALE_QUOTA_MS,
        resetPassed,
    };
}

export function isWeeklyQuotaExhausted(quota?: MuseQuotaInfo | null, nowMs = Date.now()): boolean {
    if (!quota || typeof quota.weeklyUsedPct !== "number") return false;
    if (quota.weeklyUsedPct < 100) return false;
    // 已经跨过重置日说明缓存里的 100% 可能已刷新，仍标记待检测但不误判为铁定不可用
    return !hasWeeklyResetPassed(quota, nowMs);
}

export function hasMuseExtraQuota(quota?: MuseQuotaInfo | null, nowMs = Date.now()): boolean {
    const expiry = quota?.extraExpires?.trim() || "";
    if (/已过期|^expired$/i.test(expiry)) return false;
    const date = /^(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})日?$/.exec(expiry);
    if (date && new Date(+date[1], +date[2] - 1, +date[3] + 1).getTime() <= nowMs) return false;
    const left = parseMuseTokenCount(quota?.extraLeft);
    if (left != null) return left > 0;
    return typeof quota?.extraUsedPct === "number" && quota.extraUsedPct >= 0 && quota.extraUsedPct < 100;
}

/** 周额度用完后仍可使用剩余赠送词元。 */
export function isMuseAccountUsable(account: MuseAccountInfo, nowMs = Date.now()): boolean {
    if (!account.ready || account.enabled === false) return false;
    return !isWeeklyQuotaExhausted(account.quota, nowMs) || hasMuseExtraQuota(account.quota, nowMs);
}

export function videoLimitedToday(account: MuseAccountInfo, today = new Date().toLocaleDateString("sv-SE")) {
    return !!account.videoDays?.some(row => row.day === today && row.firstLimit);
}

/** 今日视频次数独立于词元。只有新鲜且明确耗尽的双额度才能让整批进入待机。 */
export function videoQuotaEmpty(account: MuseAccountInfo, now = Date.now()) {
    const quota = account.quota;
    if (getQuotaFreshness(quota, now).stale || !isWeeklyQuotaExhausted(quota, now)) return false;
    return (quota?.extraUsedPct ?? 0) >= 100 || parseMuseTokenCount(quota?.extraLeft) === 0;
}

export function videoLimitReason(account: MuseAccountInfo, now = Date.now()) {
    if (videoLimitedToday(account, new Date(now).toLocaleDateString("sv-SE"))) return "今日视频次数已用完";
    const at = account.weeklyVideoLimitedAt;
    if (at && at > 0 && at * 1000 <= now && now - at * 1000 <= STALE_QUOTA_MS) return "本周视频次数已用完";
    if (videoQuotaEmpty(account, now)) return "周额度和赠送额度已用完";
    return null;
}

export function videoTimeoutsToday(account: MuseAccountInfo, today = new Date().toLocaleDateString("sv-SE")) {
    return account.videoDays?.find(row => row.day === today)?.timeouts ?? 0;
}

export function groupMuseAccounts<T extends MuseAccountInfo>(accounts: T[], now = Date.now()) {
    const groups: Record<"available" | "limited" | "unknown" | "offline", T[]> =
        { available: [], limited: [], unknown: [], offline: [] };
    for (const account of accounts) {
        const quota = account.quota;
        if (!account.ready || account.enabled === false || /工作区暂未分配|未返回 assigned/.test(account.note || "")) {
            groups.offline.push(account);
        } else if (videoLimitReason(account, now)) {
            groups.limited.push(account);
        } else if (getQuotaFreshness(quota, now).stale ||
            (!(typeof quota?.weeklyUsedPct === "number" && quota.weeklyUsedPct < 100) && !hasMuseExtraQuota(quota, now))) {
            groups.unknown.push(account);
        } else {
            groups.available.push(account);
        }
    }
    return groups;
}

export function videoCapacity(accounts: MuseAccountInfo[], now = Date.now()) {
    const ready = accounts.filter(a => a.ready && a.enabled !== false);
    let daily = 0, weekly = 0, empty = 0;
    for (const account of ready) {
        switch (videoLimitReason(account, now)) {
            case "今日视频次数已用完": daily++; break;
            case "本周视频次数已用完": weekly++; break;
            case "周额度和赠送额度已用完": empty++; break;
        }
    }
    return { available: ready.length - daily - weekly - empty, daily, weekly, empty, ready: ready.length };
}

/** 「剩余 8.9 亿个词元」→ 词元数（用于汇总与排序）。 */
export function parseMuseTokenCount(text?: string | null): number | null {
    if (!text) return null;
    const match = /([\d.]+)\s*(亿|万|千|billion|million|thousand|b|m|k)?/i.exec(text);
    if (!match) return null;
    const base = Number(match[1]);
    if (!Number.isFinite(base)) return null;
    const unit = (match[2] || "").toLowerCase();
    const scale: Record<string, number> = {
        亿: 1e8,
        万: 1e4,
        千: 1e3,
        billion: 1e9,
        b: 1e9,
        million: 1e6,
        m: 1e6,
        thousand: 1e3,
        k: 1e3,
    };
    return base * (scale[unit] ?? 1);
}

export function summarizeMuseAccounts(accounts: MuseAccountInfo[], nowMs = Date.now()) {
    const readyList = accounts.filter((item) => item.ready);
    let usable = 0;
    let exhausted = 0;
    let stale = 0;
    let tokenTotal = 0;
    let tokenKnown = 0;
    let weeklySum = 0;
    let weeklyKnown = 0;
    let nearestExpiry: number | null = null;

    for (const item of readyList) {
        const weekly = item.quota?.weeklyUsedPct;
        const isExhausted = !isMuseAccountUsable(item, nowMs);
        const freshness = getQuotaFreshness(item.quota, nowMs);
        if (freshness.stale) stale += 1;
        if (isExhausted) {
            exhausted += 1;
        } else {
            usable += 1;
        }
        if (typeof weekly === "number") {
            weeklySum += weekly;
            weeklyKnown += 1;
        }
        if (!isExhausted && hasMuseExtraQuota(item.quota, nowMs)) {
            const tokens = parseMuseTokenCount(item.quota?.extraLeft);
            if (tokens != null) {
                tokenTotal += tokens;
                tokenKnown += 1;
            }
        }
        if (item.expiresAt) {
            const ms = item.expiresAt * 1000;
            if (ms > nowMs && (nearestExpiry == null || ms < nearestExpiry)) nearestExpiry = ms;
        }
    }

    return {
        total: accounts.length,
        ready: readyList.length,
        usable,
        exhausted,
        stale,
        tokenTotal: tokenKnown ? tokenTotal : null,
        weeklyAvg: weeklyKnown ? weeklySum / weeklyKnown : null,
        nearestExpiry,
    };
}

/**
 * 账号排序：真正可出片 > 周限额已满 > 异常/过期/停用，同档内按所选维度降序。
 */
export function sortMuseAccounts<T extends MuseAccountInfo>(
    accounts: T[],
    orderBy: "quota" | "expiry" | "recent",
    nowMs = Date.now(),
): T[] {
    const rank = (item: T) => {
        if (!item.ready || item.enabled === false) return 2;
        if (videoLimitReason(item, nowMs)) return 1;
        return 0;
    };
    const metric = (item: T) => {
        if (orderBy === "expiry") return item.expiresAt || 0;
        if (orderBy === "recent") return item.lastUsed || 0;
        return parseMuseTokenCount(item.quota?.extraLeft) ?? -1;
    };
    return [...accounts].sort((a, b) => {
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return metric(b) - metric(a);
    });
}
