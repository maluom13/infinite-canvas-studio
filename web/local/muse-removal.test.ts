import { expect, test } from "bun:test";
import { classifyAccountNote, isMuseLoginInvalid, museAccountNote } from "../src/lib/muse-account-health";
import { assignedMuseAccounts, mediaTestUrl, removeSelectedMuseAccounts, sameRemovalTarget } from "../src/lib/muse-removal";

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

test("网络错误优先于旧的异常状态，不提示会话失效", () => {
    for (const detail of ["ReadTimeout", "SSLError", "ProxyError", "ConnectionError"]) {
        const note = "/api/session 网络请求失败 (" + detail + ")";
        expect(classifyAccountNote(note, "error")).toBe("info");
        expect(museAccountNote({ ...bad, note })).not.toContain(detail);
        expect(isMuseLoginInvalid({ ...bad, note })).toBe(false);
        expect(sameRemovalTarget(bad, { ...bad, note })).toBe(false);
    }
    expect(museAccountNote(bad)).toContain("登录已失效");
    expect(museAccountNote(bad)).not.toContain("401");
});

test("只保护排队、生成、等待额度及实测中的账号，已完成和失败的实测不阻塞", () => {
    expect([...assignedMuseAccounts([{ account: "a", status: "waiting_quota" }], [
        { id: "b", status: "queued" }, { id: "c", status: "running" },
        { id: "d", status: "done" }, { id: "e", status: "failed" },
    ])]).toEqual(["a", "b", "c"]);
});

test("批量移除仅提交选中项，排队、实测、恢复登录、替换和消失的跳过，单条失败不中断", async () => {
    const before = globalThis.fetch;
    const requests: string[] = [];
    const selected = ["a", "b", "c", "d", "e", "f", "g", "h"].map(id => ({ ...bad, id }));
    try {
        globalThis.fetch = (async (url: string, init?: RequestInit) => {
            if (url === mediaTestUrl) return Response.json([{ id: "h", status: "running" }]);
            if (init?.method === "POST") {
                const id = new URL(url, "http://localhost").searchParams.get("id")!;
                requests.push(id);
                return Response.json({ ok: id !== "a" });
            }
            return Response.json({
                accounts: [selected[0], selected[1], { ...selected[2], ready: true }, { ...selected[3], createdAt: 2 },
                    selected[5], selected[6], selected[7], { ...bad, id: "新账号" }],
                dispatch: [{ status: "queued", account: "b" }, { status: "processing", account: "f" }],
            });
        }) as typeof fetch;
        expect(await removeSelectedMuseAccounts("http://localhost", selected, () => {})).toEqual({
            failed: ["a"], skipped: ["b", "c", "d", "e", "f", "h"], removed: ["g"],
        });
        expect(requests).toEqual(["a", "g"]);
        for (const unavailable of ["tasks", "media"]) {
            globalThis.fetch = (async (url: string, init?: RequestInit) => {
                if (init?.method === "POST") requests.push("不得删除");
                return url === mediaTestUrl ? Response.json(unavailable === "media" ? null : [])
                    : Response.json({ accounts: selected, dispatch: unavailable === "tasks" ? null : [] });
            }) as typeof fetch;
            await expect(removeSelectedMuseAccounts("http://localhost", selected, () => {})).rejects.toThrow("无法核对");
            expect(requests).toEqual(["a", "g"]);
        }
    } finally {
        globalThis.fetch = before;
    }
});

async function withRemovalFetch(mock: (url: string, init?: RequestInit) => Promise<Response>, run: () => Promise<void>) {
    const before = globalThis.fetch;
    try {
        globalThis.fetch = mock as typeof fetch;
        await run();
    } finally {
        globalThis.fetch = before;
    }
}

test("首个账号移除后，后续账号刚开始生成、实测或恢复登录均会跳过", async () => {
    const selected = ["a", "b", "c", "d"].map(id => ({ ...bad, id }));
    const requests: string[] = [];
    await withRemovalFetch(async (url, init) => {
        if (init?.method === "POST") {
            requests.push(new URL(url, "http://localhost").searchParams.get("id")!);
            return Response.json({ ok: true });
        }
        const changed = requests.length > 0;
        if (url === mediaTestUrl) return Response.json(changed ? [{ id: "c", status: "running" }] : []);
        return Response.json({
            accounts: selected.map(a => changed && a.id === "d" ? { ...a, ready: true } : a),
            dispatch: changed ? [{ account: "b", status: "processing" }] : [],
        });
    }, async () => {
        expect(await removeSelectedMuseAccounts("", selected, () => {})).toEqual({
            removed: ["a"], skipped: ["b", "c", "d"], failed: [],
        });
        expect(requests).toEqual(["a"]);
    });
});

test("核对中途失败停止提交，保留已移除、跳过、失败和未核对清单", async () => {
    const selected = ["a", "b", "c", "d", "e"].map(id => ({ ...bad, id }));
    const counts: number[] = [];
    let posts = 0;
    await withRemovalFetch(async (url, init) => {
        if (init?.method === "POST") return Response.json({ ok: ++posts === 1 });
        if (url === mediaTestUrl) return Response.json([]);
        if (posts === 2) throw new TypeError("fetch failed");
        return Response.json({ accounts: selected, dispatch: [{ account: "b", status: "queued" }] });
    }, async () => {
        expect(await removeSelectedMuseAccounts("", selected, n => counts.push(n))).toEqual({
            removed: ["a"], skipped: ["b"], failed: ["c"], unverified: ["d", "e"],
        });
        expect(counts).toEqual([1, 2, 3]);
        expect(posts).toBe(2);
        await expect(removeSelectedMuseAccounts("", selected, () => {})).rejects.toThrow("无法核对");
    });
});

test("首次核对中停止，即使请求仍返回可删除结果也不提交", async () => {
    const selected = [{ ...bad, id: "a" }];
    const controller = new AbortController();
    const signals: (AbortSignal | null | undefined)[] = [];
    await withRemovalFetch(async (url, init) => {
        signals.push(init?.signal);
        if (url === mediaTestUrl) {
            controller.abort();
            return Response.json([]);
        }
        return Response.json({ accounts: selected, dispatch: [] });
    }, async () => {
        const stopped = { removed: [], skipped: [], failed: [], unverified: ["a"] };
        expect(await removeSelectedMuseAccounts("", selected, () => {}, controller.signal)).toEqual(stopped);
        expect(await removeSelectedMuseAccounts("", selected, () => {}, controller.signal)).toEqual(stopped);
        expect(signals).toEqual([controller.signal, controller.signal]);
    });
});

test("删除已发出时停止，保留当次响应并停止后续核对", async () => {
    const selected = ["a", "b", "c"].map(id => ({ ...bad, id }));
    const controller = new AbortController();
    const methods: string[] = [];
    await withRemovalFetch(async (url, init) => {
        methods.push(init?.method || "GET");
        if (init?.method === "POST") {
            controller.abort();
            return Response.json({ ok: !init.signal });
        }
        return Response.json(url === mediaTestUrl ? [] : { accounts: selected, dispatch: [] });
    }, async () => {
        expect(await removeSelectedMuseAccounts("", selected, () => {}, controller.signal)).toEqual({
            removed: ["a"], skipped: [], failed: [], unverified: ["b", "c"],
        });
        expect(methods).toEqual(["GET", "GET", "POST"]);
    });
});
