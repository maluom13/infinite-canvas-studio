import assert from "node:assert/strict";
import test from "node:test";
import { formatSubtitleSrt, applySubtitleTranslation, applyBilingualSubtitleTranslation, type SubtitleCue } from "./subtitle-translation";

const original: SubtitleCue[] = [
    { start: 0, end: 1.4, text: "今日はいい天気ですね。" },
    { start: 1.5, end: 3, text: "오늘 저녁에 만나요." },
    { start: 3.1, end: 5, text: "Où est la gare ?" },
    { start: 5.3, end: 7, text: "Mañana a las 8.\nDon't be late!" },
];
test("混合语言翻译保留每项时间轴和原始顺序", () => {
    const result = applySubtitleTranslation(original, JSON.stringify([
        { id: 4, text: "明天八点，不要迟到！" },
        { id: 2, text: "今晚见。" },
        { id: 1, text: "今天天气真好。" },
        { id: 3, text: "火车站在哪里？" },
    ]));
    assert.deepEqual(result.map(({ start, end }) => [start, end]), original.map(({ start, end }) => [start, end]));
    assert.equal(result[0].text, "今天天气真好。");
    assert.equal(original[0].text, "今日はいい天気ですね。");
    assert.match(formatSubtitleSrt(result), /00:00:05,300 --> 00:00:07,000\n明天八点，不要迟到！/);
    assert.match(formatSubtitleSrt(original), /Mañana a las 8\.\nDon't be late!/);
});
test("拒绝重复、缺漏、非 JSON 或空字幕", () => {
    for (const rows of [
        [{ id: 1, text: "你好" }],
        original.map(() => ({ id: 1, text: "你好" })),
        original.map((_, index) => ({ id: index + 1, text: "" })),
    ]) assert.throws(() => applySubtitleTranslation(original, JSON.stringify(rows)));
    assert.throws(() => applySubtitleTranslation(original, "不是 JSON"));
});
test("毫秒进位、小时跨越和换行 SRT", () => {
    assert.match(formatSubtitleSrt([{ start: 3599.9996, end: 3601.24, text: "hello\nworld" }]), /01:00:00,000 --> 01:00:01,240\nhello\nworld/);
});

test("混合语种备选识别不改变原时间轴", () => {
    const cues: SubtitleCue[] = [{ start: 1, end: 2.1, text: "シバル", language: "ja", languageConfidence: 0.55, alternatives: [{ language: "ko", text: "시발", confidence: 0.3 }] }];
    const result = applySubtitleTranslation(cues, '[{"id":1,"text":"该死"}]');
    assert.deepEqual([result[0].start, result[0].end], [1, 2.1]);
    assert.equal(result[0].text, "该死");
    assert.deepEqual(cues[0].alternatives, result[0].alternatives);
});

test("双语短句配对保留原时间轴，原语言可以混合", () => {
    const input: SubtitleCue[] = [
        { start: 0, end: 2.4, text: "Bonjour mon ami.", language: "fr" },
        { start: 3, end: 4, text: "안녕하세요", language: "ko" },
    ];
    const result = applyBilingualSubtitleTranslation(input, JSON.stringify([
        { id: 1, parts: [{ primary: "你好", secondary: "Bonjour" }, { primary: "我的朋友", secondary: "mon ami." }] },
        { id: 2, parts: [{ primary: "你好", secondary: "안녕하세요" }] },
    ]), "short");
    assert.equal(result[0].start, 0);
    assert.ok(result[0].end < result[1].start);
    assert.equal(result[1].end, 2.4);
    assert.equal(result[2].start, 3);
    assert.match(formatSubtitleSrt(result), /你好\nBonjour/);
    assert.match(formatSubtitleSrt(result), /你好\n안녕하세요/);
});

test("双语整句/短时长不得返回错位、缺少或过多短语", () => {
    const input: SubtitleCue[] = [{ start: 0, end: 1.1, text: "Hello." }];
    assert.throws(() => applyBilingualSubtitleTranslation(input, '[{"id":1,"parts":[{"primary":"你好","secondary":""}]}]', "whole"));
    assert.throws(() => applyBilingualSubtitleTranslation(input, '[{"id":1,"parts":[{"primary":"你","secondary":"Hel"},{"primary":"好","secondary":"lo"}]}]', "short"));
    const result = applyBilingualSubtitleTranslation(input, '[{"id":1,"parts":[{"primary":"你好","secondary":"안녕하세요"}]}]', "whole");
    assert.equal(result[0].end, 1.1);
});
