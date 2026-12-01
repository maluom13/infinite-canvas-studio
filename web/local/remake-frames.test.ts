import test from "node:test";
import assert from "node:assert/strict";
import { FRAME_LABELS, FRAME_RATIOS, frameTimes } from "./remake-frames";

test("按 10% / 50% / 90% 取帧，且不超过片尾", () => {
    assert.deepEqual(FRAME_RATIOS, [0.1, 0.5, 0.9]);
    const times = frameTimes(10);
    assert.equal(times.length, 3);
    assert.ok(Math.abs(times[0] - 1) < 1e-6);
    assert.ok(Math.abs(times[1] - 5) < 1e-6);
    assert.ok(Math.abs(times[2] - 9) < 1e-6);
});

test("很短的片段也不会 seek 到片尾之外", () => {
    const times = frameTimes(1);
    assert.equal(times.length, 3);
    assert.ok(times.every((value) => value >= 0 && value <= 0.95 + 1e-6), times.join(","));
});

test("无效时长直接返回空数组，由调用方给提示", () => {
    assert.deepEqual(frameTimes(0), []);
    assert.deepEqual(frameTimes(-3), []);
    assert.deepEqual(frameTimes(Number.NaN), []);
    assert.deepEqual(frameTimes(Number.POSITIVE_INFINITY), []);
});

test("三列标签固定为开头 / 中间 / 结尾", () => {
    assert.deepEqual([...FRAME_LABELS], ["开头", "中间", "结尾"]);
});
