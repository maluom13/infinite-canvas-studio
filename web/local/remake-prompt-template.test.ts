import test from "node:test";
import assert from "node:assert/strict";
import { LEGACY_REMAKE_VIDEO_PROMPT, REMAKE_VIDEO_PROMPT, resolveRemakePrompt } from "../src/lib/canvas/remake-prompt-template";
import { buildRemakePrompt } from "./remake-face-prompt";

test("新模板是六段式，且明确要求逐字复用人物描述", () => {
    for (const block of ["【场景】", "【人物】", "【节拍】", "【镜头】", "【声音】", "【禁止】"]) assert.ok(REMAKE_VIDEO_PROMPT.includes(block), `缺少 ${block}`);
    assert.match(REMAKE_VIDEO_PROMPT, /逐字复用/);
    assert.match(REMAKE_VIDEO_PROMPT, /本段时长与切片一致/);
    assert.match(REMAKE_VIDEO_PROMPT, /不新增剪辑点/);
});

test("没存过提示词时用新模板", () => {
    const result = resolveRemakePrompt(null);
    assert.equal(result.prompt, REMAKE_VIDEO_PROMPT);
    assert.equal(result.outdated, false);
    assert.equal(result.upgraded, false);
});

test("存的是旧版默认提示词时自动升级，不打扰用户", () => {
    const result = resolveRemakePrompt(LEGACY_REMAKE_VIDEO_PROMPT.replace(/\n/g, "\r\n"));
    assert.equal(result.prompt, REMAKE_VIDEO_PROMPT);
    assert.equal(result.outdated, false);
    assert.equal(result.upgraded, true);
});

test("用户自己改过的提示词一律保留，只标记可升级", () => {
    const custom = "照参考视频复刻，人物保持蓝外套，别的都不要改。";
    const result = resolveRemakePrompt(custom);
    assert.equal(result.prompt, custom);
    assert.equal(result.outdated, true);
    assert.equal(result.upgraded, false);
});

test("已经是新模板时不提示过期", () => {
    const result = resolveRemakePrompt(REMAKE_VIDEO_PROMPT);
    assert.equal(result.prompt, REMAKE_VIDEO_PROMPT);
    assert.equal(result.outdated, false);
});

test("分段上下文声明第几段与秒数，并把首段外观作为基准", () => {
    const analysis = { summary: "蓝外套、短发，面部清晰", subjects: [{ subject: "人物", kind: "visible" as const, detail: "脸清晰可见" }] };
    const first = buildRemakePrompt("复刻", analysis, { index: 0, total: 3, start: 0, end: 10, lookSummary: "蓝外套、短发，面部清晰" });
    assert.match(first, /全片共 3 段/);
    assert.match(first, /第 1 段/);
    assert.match(first, /0\.0–10\.0 秒/);
    assert.match(first, /逐字复用/);
    assert.ok(!first.includes("全片基准外观"), "首段本身就是基准，不重复注入");

    const second = buildRemakePrompt("复刻", { summary: "人物向右侧走动，面部清晰", subjects: [] }, { index: 1, total: 3, start: 10, end: 20, lookSummary: "蓝外套、短发，面部清晰" });
    assert.match(second, /第 2 段/);
    assert.match(second, /10\.0–20\.0 秒/);
    assert.match(second, /【全片基准外观（逐字复用，勿改写）】蓝外套、短发，面部清晰/);
    assert.match(second, /【本段人脸可见性与遮挡约束】/);
});

test("基准外观与本段采样一致时不重复注入", () => {
    const prompt = buildRemakePrompt("复刻", { summary: "蓝外套、短发", subjects: [] }, { index: 1, total: 2, start: 10, end: 20, lookSummary: "蓝外套、短发" });
    assert.ok(!prompt.includes("全片基准外观"));
    assert.equal(prompt.match(/蓝外套、短发/g)?.length, 1);
});

test("没有分段上下文时保持旧格式，遮挡约束仍在", () => {
    const prompt = buildRemakePrompt("复刻", { summary: "无人物", subjects: [] });
    assert.ok(!prompt.includes("本段定位"));
    assert.match(prompt, /优先于上文/);
});
