import { expect, test } from "bun:test";
import { groupMuseAccounts, videoCapacity } from "../src/lib/muse-account-health";
import { weeklyVideoLimits } from "./muse-video-history";
import { allMuseVideoLimited } from "../src/stores/use-batch-film-store";
import { dispatchTasks } from "./muse-dispatch";

test("视频周限区分串行换号和并行，后续成功清除限制", () => {
    const submit = { key: "submit", account: "a", attempt: 1 };
    const retry = { key: "retry", at: 100, detail: "本周视频次数已用完" };
    const ok = { key: "completed", at: 101, account: "b" };
    const task = { kind: "video", steps: [submit, retry, ok] };
    expect([...weeklyVideoLimits([task])]).toEqual([["a", 100]]);
    expect(weeklyVideoLimits([{ ...task, steps: [{ ...ok, account: "a" }] }, task]).size).toBe(0);
    expect(weeklyVideoLimits([{ ...task, steps: [submit, { ...submit, account: "b" }, retry] }]).size).toBe(0);
});

test("按视频额度分区，赠送余额可用，限额失效后自动归位", () => {
    const now = Date.now();
    const quota = { weeklyUsedPct: 100, checkedAt: now / 1000, extraLeft: "5 万" };
    const ready = { ready: true, quota };
    const weekly = { ...ready, weeklyVideoLimitedAt: now / 1000 };
    const empty = { ...ready, quota: { ...quota, extraLeft: "0" } };
    const groups = groupMuseAccounts([ready, weekly, empty, { ready: true }, { ...ready, enabled: false }], now);
    expect(groups.available).toEqual([ready]);
    expect(groups.limited).toEqual([weekly, empty]);
    expect(groups.unknown.length).toBe(1);
    expect(groups.offline.length).toBe(1);
    expect(videoCapacity([weekly], now).available).toBe(0);
    expect(groupMuseAccounts([{ ...weekly, weeklyVideoLimitedAt: 0 }], now).available.length).toBe(1);
    expect(groupMuseAccounts([weekly], now + 86400000).unknown.length).toBe(1);
});

test("日限额、双额度和停用账号分别计算，次日释放日限额，忽略旧缓存", () => {
    const now = new Date(2026, 11, 21, 9).getTime();
    const ready = { enabled: true, ready: true };
    const quota = { checkedAt: now / 1000, weeklyUsedPct: 100, extraLeft: "8.9 亿个词元" };
    const daily = { ...ready, quota, videoDays: [{ day: "2026-12-21", firstLimit: "08:59" }] };
    const empty = { ...ready, quota: { ...quota, extraLeft: "剩余 0 个词元" } };
    const accounts = [daily, empty, { ...ready, enabled: false }, { ...ready, ready: false }, { ...ready, quota }];
    expect(videoCapacity(accounts, now)).toEqual({ ready: 3, daily: 1, weekly: 0, empty: 1, available: 1 });
    expect(videoCapacity([daily, empty], now + 86400000).available).toBe(2);
    expect(videoCapacity([{ ...ready, quota: { weeklyUsedPct: 100, checkedAt: now / 1000 } }], now).available).toBe(1);
    expect(allMuseVideoLimited([daily, { ...empty, quota: { ...empty.quota, checkedAt: Date.now()/1000 } }], "2026-12-21")).toBe(true);
});

test("优先显示在途与待恢复任务，隐藏提示词、文件地址和错误原文", () => {
    const data = { kind: "video", account: "a1", prompt: "sensitive", url: "https://sensitive", created_at: 1 };
    const rows = dispatchTasks([
        { ...data, id: "done", status: "completed", created_at: 20 },
        { ...data, id: "wait", status: "waiting_quota", last_error: "周额度 sensitive", resume_day: "2026-12-22" },
        { ...data, id: "current", status: "processing", attempt: 2, progress: 40 },
        { ...data, id: "next", status: "queued", kind: "image" },
        { ...data, id: "invalid", status: "unknown" },
    ]);
    expect(rows.map(r => r.id)).toEqual(["current","next","wait","done"]);
    expect(rows[0]).toMatchObject({ account: "a1", attempt: 2, progress: 40 });
    expect(rows[2]).toMatchObject({ resumeDay: "2026-12-22", waitReason: "周额度与赠送余额不足" });
    expect(JSON.stringify(rows)).not.toContain("sensitive");
});
