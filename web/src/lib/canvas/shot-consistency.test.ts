import assert from "node:assert/strict";
import test from "node:test";

import { compareShots, THRESHOLDS, type ShotSignature } from "./shot-consistency";

const make = (bits: string, tone: number[]): ShotSignature => ({ dhash: bits, tone, aspect: 0.5625 });
/** 20 桶的稠密直方图，方便按 L1 距离精确构造样本 */
const dense = (bins: number[]) => {
    const tone = new Array(20).fill(0);
    bins.forEach((value, index) => {
        tone[index] = value;
    });
    return tone;
};

test("同一份签名 → 一致", () => {
    const a = make("1010101010101010", dense([0.7, 0.1, 0.1, 0.1]));
    const result = compareShots(a, a);
    assert.equal(result.verdict, "ok");
    assert.equal(result.structure, 0);
    assert.equal(result.tone, 0);
});

test("结构整体翻转 → 差异大（极端情况靠结构兜）", () => {
    const a = make("1010101010101010", dense([0.7, 0.1, 0.1, 0.1]));
    const b = make("0101010101010101", dense([0.7, 0.1, 0.1, 0.1]));
    assert.equal(compareShots(a, b).verdict, "diff");
});

test("色调 L1 ≈ 1.3 → 可疑（实测同片 1.0~1.1、跨片 1.6+）", () => {
    const a = make("1010101010101010", dense([0.7, 0.1, 0.1, 0.1]));
    const b = make("1010101010101010", dense([0.05, 0.3, 0.3, 0.35]));
    const result = compareShots(a, b);
    assert.equal(result.verdict, "warn");
    assert.ok(result.tone > THRESHOLDS.tone && result.tone < THRESHOLDS.toneStrong);
});

test("色调分布完全错开（L1 = 2）→ 差异大", () => {
    const a = make("1010101010101010", dense([0.7, 0.1, 0.1, 0.1]));
    const flat = new Array(20).fill(0);
    flat[19] = 1;
    const b = make("1010101010101010", flat);
    assert.equal(compareShots(a, b).verdict, "diff");
});

test("阈值单调且为正", () => {
    assert.ok(THRESHOLDS.structure > 0);
    assert.ok(THRESHOLDS.tone < THRESHOLDS.toneStrong);
});
