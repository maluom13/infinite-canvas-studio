import assert from "node:assert/strict";
import test from "node:test";

import {
    classifyAccountNote,
    getQuotaFreshness,
    hasWeeklyResetPassed,
    isMuseAccountUsable,
    sortMuseAccounts,
    summarizeMuseAccounts,
    type MuseAccountInfo,
} from "./muse-account-health";

test("classifyAccountNote：不把「会话正常 (VM: UNKNOWN)」误判成异常", () => {
    assert.equal(classifyAccountNote("会话正常 (VM: UNKNOWN)", "ok"), "ok");
    assert.equal(classifyAccountNote("会话有效", "ok"), "ok");
    assert.equal(classifyAccountNote("已更新 cookie", "unknown"), "info");
    assert.equal(classifyAccountNote("登录已失效 401", "ok"), "error");
    assert.equal(classifyAccountNote("会话正常 (VM: UNKNOWN)", "error"), "error");
    assert.equal(classifyAccountNote("", "ok"), "none");
});

test("hasWeeklyResetPassed & getQuotaFreshness：识别跨过重置日与过期额度缓存", () => {
    const dec9 = new Date(2026, 11, 9, 22, 13, 0).getTime() / 1000;
    const dec12 = new Date(2026, 11, 12, 19, 57, 0).getTime();
    const dec10 = new Date(2026, 11, 10, 10, 0, 0).getTime();

    assert.equal(hasWeeklyResetPassed({ weeklyReset: "12月12日", checkedAt: dec9 }, dec12), true);
    assert.equal(hasWeeklyResetPassed({ weeklyReset: "12月12日", checkedAt: dec9 }, dec10), false);

    const staleInfo = getQuotaFreshness({ weeklyReset: "12月12日", checkedAt: dec9 }, dec12);
    assert.equal(staleInfo.stale, true);
    assert.equal(staleInfo.resetPassed, true);

    const freshInfo = getQuotaFreshness({ weeklyReset: "12月19日", checkedAt: Math.floor(dec12 / 1000) - 600 }, dec12);
    assert.equal(freshInfo.stale, false);
    assert.equal(freshInfo.resetPassed, false);
});

test("summarizeMuseAccounts & sortMuseAccounts：可出片排第一、周限额已满不虚报可用", () => {
    const now = new Date(2026, 11, 12, 19, 57, 0).getTime();
    const freshChecked = Math.floor(now / 1000) - 300;
    const accounts: MuseAccountInfo[] = [
        {
            id: "capped",
            label: "限额已满号",
            ready: true,
            status: "ok",
            quota: { weeklyUsedPct: 100, weeklyReset: "12月19日", extraLeft: "9.8 亿个词元", checkedAt: freshChecked },
        },
        {
            id: "usable",
            label: "可用号",
            ready: true,
            status: "ok",
            quota: { weeklyUsedPct: 0, weeklyReset: "12月19日", extraLeft: "5.0 亿个词元", checkedAt: freshChecked },
        },
        {
            id: "broken",
            label: "异常号",
            ready: false,
            status: "error",
            quota: { weeklyUsedPct: 0, extraLeft: "10 亿个词元", checkedAt: freshChecked },
        },
    ];

    assert.equal(isMuseAccountUsable(accounts[0], now), false);
    assert.equal(isMuseAccountUsable(accounts[1], now), true);

    const summary = summarizeMuseAccounts(accounts, now);
    assert.equal(summary.ready, 2);
    assert.equal(summary.usable, 1);
    assert.equal(summary.exhausted, 1);
    assert.equal(summary.tokenTotal, 5e8);

    const sorted = sortMuseAccounts(accounts, "quota", now);
    assert.deepEqual(sorted.map((a) => a.id), ["usable", "capped", "broken"]);
});
