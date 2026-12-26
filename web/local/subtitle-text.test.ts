import assert from "node:assert/strict";
import test from "node:test";

import { parseSrt, sanitizeText, splitCue, wrapText, paceTranslatedCue, fitSubtitleLineSize } from "./subtitle-text";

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

test("节奏字幕把长句按语义切成均衡短句，标点和短词不单独闪现", () => {
    const original = { start: 10.5, end: 13.1, text: "朋友，你先别着急，我们过一会儿就去吃饭！" };
    const parts = paceTranslatedCue(original);
    assert.ok(parts.length >= 2);
    assert.equal(parts.map((p) => p.text).join(""), original.text);
    assert.equal(parts[0].start, original.start);
    assert.equal(parts[parts.length - 1].end, original.end);
    assert.ok(parts.every((p) => p.text.length >= 4 && p.end - p.start >= 0.67));
    for (let i = 1; i < parts.length; i++) assert.ok(parts[i-1].end < parts[i].start);
});

test("时间不足时不硬拆成闪烁的碎片", () => {
    const cue = { start: 0.5, end: 1.2, text: "请提前准备好所有需要携带的物品。" };
    assert.deepEqual(paceTranslatedCue(cue), [cue]);
});

test("短句保持原时间，长句按总时长限制数量", () => {
    const cue = { start: 1, end: 3, text: "别担心，有我在呢！" };
    assert.deepEqual(paceTranslatedCue(cue), [cue]);
    const long = { start: 4, end: 5.8, text: "我们先检查一下交通情况，再确定什么时候出发，好吗？" };
    const parts = paceTranslatedCue(long);
    assert.ok(parts.length <= 2);
    assert.equal(parts.map((p) => p.text).join(""), long.text);
});


test("双语下行会随韩语和英文长度分别调整字体，始终不超过原偏好字号", () => {
    assert.equal(fitSubtitleLineSize("안녕하세요", 640, 32), 32);
    assert.ok(fitSubtitleLineSize("This is a long English subtitle that needs to fit on the lower line.", 480, 32) < 32);
    assert.ok(fitSubtitleLineSize("这是较长的一行中文字幕需要在窄画面内适配显示", 360, 32) < 32);
});
