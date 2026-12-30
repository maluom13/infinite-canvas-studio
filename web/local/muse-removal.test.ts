import { expect, test } from "bun:test";
import { isMuseLoginInvalid } from "../src/lib/muse-account-health";
import { removeSelectedMuseAccounts } from "../src/lib/muse-removal";

const bad = { status: "error", ready: false, note: "保活认证失败：会话认证失败 HTTP 401，请在官网确认登录" };

test("只推荐移除明确登录失效的账号", () => {
    expect(isMuseLoginInvalid(bad)).toBe(true);
    expect(isMuseLoginInvalid({ status: "expired", expiresEstimated: false })).toBe(true);
    for (const a of [
        { ...bad, ready: true }, { ...bad, enabled: false }, { status: "expired", expiresEstimated: true },
        { status: "expired", note: "视频额度已用完" }, { status: "expired", note: "待验证" },
        ...["保活未确认：会话认证失败", "连接超时", "ReadTimeout", "SSLError", "工作区暂未分配",
            "今日视频次数已用完", "周额度已满", "HTTP 401", "待验证"].map(note => ({ ...bad, note })),
    ]) expect(isMuseLoginInvalid(a)).toBe(false);
});

test("批量移除仅提交选中项，排队、恢复登录、替换和消失的跳过，单条失败不中断", async () => {
    const before = globalThis.fetch;
    const requests: string[] = [];
    const selected = ["a", "b", "c", "d", "e", "f", "g"].map(id => ({ ...bad, id }));
    try {
        globalThis.fetch = (async (url: string, init?: RequestInit) => {
            if (init?.method === "POST") {
                const id = new URL(url, "http://localhost").searchParams.get("id")!;
                requests.push(id);
                return Response.json({ ok: id !== "a" });
            }
            return Response.json({
                accounts: [selected[0], selected[1], { ...selected[2], ready: true }, { ...selected[3], createdAt: 2 },
                    selected[5], selected[6], { ...bad, id: "新账号" }],
                dispatch: [{ status: "queued", account: "b" }, { status: "processing", account: "f" }],
            });
        }) as typeof fetch;
        expect(await removeSelectedMuseAccounts("http://localhost", selected, () => {})).toEqual({
            failed: ["a"], skipped: ["b", "c", "d", "e", "f"], removed: ["g"],
        });
        expect(requests).toEqual(["a", "g"]);
        globalThis.fetch = (async () => Response.json({ accounts: selected, dispatch: null })) as typeof fetch;
        await expect(removeSelectedMuseAccounts("http://localhost", selected, () => {})).rejects.toThrow("无法核对");
    } finally {
        globalThis.fetch = before;
    }
});
