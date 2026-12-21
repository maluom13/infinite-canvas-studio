import test from "node:test";
import assert from "node:assert/strict";
import { parsePreflight, reviewInput, reviewStoryboard } from "./product-preflight";

const ok = { index: 1, issue: "", suggestion: "" };
const issue = { index: 2, issue: "与第一镜重复", suggestion: "改为扣环特写" };

test("缺镜、重复编号、缺少建议和空回复均不能报通过", () => {
    assert.deepEqual(parsePreflight("```json\n" + JSON.stringify({ shots: [issue, ok] }) + "\n```", 2), [issue]);
    for (const shots of [[], [ok], [ok, ok], [ok, null], [ok, { ...issue, suggestion: "" }]])
        assert.throws(() => parsePreflight(JSON.stringify({ shots }), 2));
    assert.throws(() => parsePreflight("全部通过", 2));
});

test("向所选引擎提交原图及分镜，不附带画布地址", async () => {
    const card = { title: "细节", prompt: "扣环转动", keyframeUrl: "private", id: "private" };
    const input = reviewInput({ name: "挂件", appearance: "红色", sellingPoints: "", scene: "", ratio: "9:16",
        seconds: 6, engine: "codex", readImage: async () => { throw new Error("不应读图"); } }, [card]);
    assert.ok(!input.includes("private"));
    const original = globalThis.fetch;
    const seen: string[] = [];
    globalThis.fetch = (async (url, opts) => {
        assert.equal(url, "/local-product-recognize");
        const body = JSON.parse(String(opts?.body));
        assert.equal(body.image, "image");
        assert.ok(body.prompt.includes("扣环转动"));
        seen.push(body.engine);
        return Response.json({ text: JSON.stringify({ shots: [ok] }) });
    }) as typeof fetch;
    try {
        for (const engine of ["codex","workbuddy"] as const)
            assert.deepEqual(await reviewStoryboard(engine, "image", input, 1, new AbortController().signal), []);
        assert.deepEqual(seen, ["codex", "workbuddy"]);
    } finally { globalThis.fetch = original; }
});
