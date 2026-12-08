import assert from "node:assert/strict";
import test from "node:test";

import { prettyModelFamily, prettyModelLabel } from "../src/lib/model-display";

test("Flow 视频模型：档位 + 秒数 + 方向", () => {
    assert.equal(prettyModelLabel("veo-3.1-lite-8s-landscape"), "Veo 3.1 Lite · 8s · 横屏");
    assert.equal(prettyModelLabel("veo-3.1-quality-4s-portrait"), "Veo 3.1 Quality · 4s · 竖屏");
    assert.equal(prettyModelLabel("omni-1.2-flash-10s-landscape"), "Omni 1.2 Flash · 10s · 横屏");
});

test("Flow 图片模型：两档 + 画幅", () => {
    assert.equal(prettyModelLabel("gemini-3.1-flash-image-portrait"), "Nano Banana 2.1 · 竖屏");
    assert.equal(prettyModelLabel("gemini-3.1-flash-lite-image-square"), "Nano Banana 2 Lite · 方形");
    assert.equal(prettyModelLabel("gemini-3.1-flash-image-four-three-2k"), "Nano Banana 2.1 · 4:3 · 2K");
});

test("Nano Banana Pro 走旧名也认", () => {
    assert.equal(prettyModelLabel("gemini-3.0-pro-image-landscape"), "Nano Banana Pro · 横屏");
});

test("只给族名也能显示", () => {
    assert.equal(prettyModelLabel("veo-3.1-lite"), "Veo 3.1 Lite");
    assert.equal(prettyModelLabel("gemini-3.0-pro-image"), "Nano Banana Pro");
    assert.equal(prettyModelLabel("omni-1.2-flash"), "Omni 1.2 Flash");
});

test("不认识的模型原样返回", () => {
    assert.equal(prettyModelLabel("grok-imagine-image-lite"), "grok-imagine-image-lite");
    assert.equal(prettyModelLabel(""), "");
});

test("族名：具体组合也收敛到族", () => {
    assert.equal(prettyModelFamily("veo-3.1-fast-8s-landscape"), "Veo 3.1 Fast");
    assert.equal(prettyModelFamily("gemini-3.1-flash-image-portrait"), "Nano Banana 2.1");
    assert.equal(prettyModelFamily("veo-3.1-lite"), "Veo 3.1 Lite");
});
