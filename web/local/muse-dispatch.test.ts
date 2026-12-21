import { expect, test } from "bun:test";
import { videoCapacity } from "../src/lib/muse-account-health";
import { allMuseVideoLimited } from "../src/stores/use-batch-film-store";
import { dispatchTasks } from "./muse-dispatch";

test("日限额、双额度和停用账号分别计算，次日释放日限额，忽略旧缓存", () => {
    const now = new Date(2026, 11, 21, 9).getTime();
    const ready = { enabled: true, ready: true };
    const quota = { checkedAt: now / 1000, weeklyUsedPct: 100, extraLeft: "8.9 亿个词元" };
    const daily = { ...ready, quota, videoDays: [{ day: "2026-12-21", firstLimit: "08:59" }] };
    const empty = { ...ready, quota: { ...quota, extraLeft: "剩余 0 个词元" } };
    const accounts = [daily, empty, { ...ready, enabled: false }, { ...ready, ready: false }, { ...ready, quota }];
    expect(videoCapacity(accounts, now)).toEqual({ ready: 3, daily: 1, empty: 1, available: 1 });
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
