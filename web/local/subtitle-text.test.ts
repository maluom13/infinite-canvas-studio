import assert from "node:assert/strict";
import test from "node:test";

import { parseSrt, sanitizeText, splitCue, wrapText } from "./subtitle-text";

const srt = ["1", "00:00:01,000 --> 00:00:03,500", "这个衣服我最近挺喜欢穿的", "", "2", "00:00:04,000 --> 00:00:05,000", "还挺舒服的", ""].join("\r\n");

test("解析 SRT：时间与文本", () => {
    const cues = parseSrt(srt);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].start, 1);
    assert.equal(cues[0].end, 3.5);
    assert.equal(cues[1].text, "还挺舒服的");
});

test("清洗：剔掉替换符与零宽字符", () => {
    assert.equal(sanitizeText("嗯\uFFFD这个\u200B衣服"), "嗯这个衣服");
});

test("折行：均分且每行不超过上限", () => {
    const lines = wrapText("这个衣服我最近挺喜欢穿的感觉", 8);
    assert.ok(lines.every((line) => line.length <= 8), JSON.stringify(lines));
    assert.deepEqual(lines.join(""), "这个衣服我最近挺喜欢穿的感觉");
    assert.ok(lines.length === 2);
});

test("分段：长句按字数均分，时间按比例推进", () => {
    const segments = splitCue({ start: 0, end: 3, text: "这个衣服我最近挺喜欢穿的感觉" }, 8);
    assert.equal(segments.length, 2);
    assert.ok(segments[0].start < segments[0].end);
    assert.ok(segments[1].start >= segments[0].end - 0.06); // 段间留了空隙
    assert.ok(segments[segments.length - 1].end <= 3);
});

test("分段：按标点切开", () => {
    const segments = splitCue({ start: 0, end: 4, text: "先这样说，然后那样。" }, 14);
    assert.equal(segments.length, 2);
    assert.ok(segments[0].text.endsWith("，"));
});

test("分段：极短句不被切碎", () => {
    const segments = splitCue({ start: 0, end: 1, text: "是不是" }, 14);
    assert.equal(segments.length, 1);
    assert.equal(segments[0].text, "是不是");
});

test("混合语言短对白翻译后字幕不能超过原时间或相互覆盖", () => {
    const cue = { start: 2, end: 2.2, text: "第一句话，第二句话，非常短！" };
    const parts = splitCue(cue, 5);
    assert.ok(parts.every((part) => part.start >= cue.start && part.end <= cue.end && part.end > part.start));
    for (let i = 1; i < parts.length; i++) assert.ok(parts[i-1].end <= parts[i].start + 0.000001);
});