import assert from "node:assert/strict";
import test from "node:test";

import { assignVoices, edgeMoodTone, edgeStyleTone, moodInstruction, parseTimelineSheet, parseVoiceScript } from "../../local/voice-script";

test("配全本：角色、语气、方括号、旁白、舞台说明", () => {
    const segments = parseVoiceScript(["夜里下着雨。", "林小满（低声）：别出声。", "【陈队】你们在干什么？", "（雨声渐大）", "旁白：他们都没动。", "", "现在是 10:30，链接 http://a.b"].join("\n"));
    assert.deepEqual(segments, [
        { role: "旁白", text: "夜里下着雨。", mood: "" },
        { role: "林小满", text: "别出声。", mood: "低声" },
        { role: "陈队", text: "你们在干什么？", mood: "" },
        { role: "旁白", text: "他们都没动。", mood: "" },
        { role: "旁白", text: "现在是 10:30，链接 http://a.b", mood: "" },
    ]);
});

test("配全本：音色分配（旁白拿第一个，指定的优先，轮完从头）", () => {
    const segments = parseVoiceScript("甲：一\n旁白：二\n乙：三\n丙：四");
    assert.deepEqual(assignVoices(segments, ["v0", "v1", "v2"], { 丙: "custom" }), { 旁白: "v0", 甲: "v1", 乙: "v2", 丙: "custom" });
    assert.deepEqual(assignVoices(parseVoiceScript("甲：一\n乙：二\n丙：三"), ["v0", "v1"]), { 甲: "v0", 乙: "v1", 丙: "v0" });
});

test("配全本：语气指令", () => {
    assert.equal(moodInstruction("低声"), "You are a helpful assistant. 用低声的语气说。<|endofprompt|>");
    // CosyVoice 靠 <|endofprompt|> 划出「指令结束」，缺了它会把指令当台词念出来
    assert.ok(moodInstruction("温柔").endsWith("<|endofprompt|>"));
    assert.equal(moodInstruction(""), "");
    const cinematic = moodInstruction("", "cinematic");
    assert.match(cinematic, /电影旁白/);
    assert.ok(cinematic.endsWith("<|endofprompt|>"));
});

test("配全本：Edge 语气映射成音高/音量偏移（它没有 instruct）", () => {
    // 低沉：音高往下压、速度略慢
    const low = edgeMoodTone("低沉");
    assert.equal(low.pitch, "-4Hz");
    assert.equal(low.rate, "-8%");
    // 激昂：升调提速
    const hot = edgeMoodTone("激昂");
    assert.equal(hot.pitch, "+5Hz");
    assert.equal(hot.rate, "+12%");
    // 没写语气 = 全部归零，保持默认
    assert.deepEqual(edgeMoodTone(""), { rate: "+0%", pitch: "+0Hz", volume: "+0%" });
    // 写了但认不出：给中性微调，别让括号白写
    const odd = edgeMoodTone("说不清的感觉");
    assert.equal(odd.rate, "-5%");
    assert.notEqual(odd.pitch, "+0Hz");
    assert.deepEqual(edgeStyleTone("悬疑低语"), { rate: "-8%", pitch: "-3Hz", volume: "-2%" });
});

test("配全本：解析配音时间轴供字幕片复用", () => {
    const cues = parseTimelineSheet("【配音表】\n旁白 → xiaoni\n\n【时间轴】\n[0.00–1.73] 旁白：夜里下着雨。\n[2.08–3.83] 林小满：别出声。");
    assert.deepEqual(cues, [
        { start: 0, end: 1.73, role: "旁白", text: "夜里下着雨。" },
        { start: 2.08, end: 3.83, role: "林小满", text: "别出声。" },
    ]);
});
