import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { asrFailureMessage, parseSrt, voskInstalled } from "../../local/asr-bridge";

test("语音识别：模型加载和内存错误只返回中文提示，不暴露本机信息", () => {
    const trace = "Traceback (most recent call last): File D:/private/asr_vosk.py";
    const load = asrFailureMessage(new Error(trace + "\nException: Failed to create a model"));
    assert.match(load, /模型加载失败/);
    assert.match(asrFailureMessage(new Error("[WinError 1455] " + trace)), /内存不足/);
    assert.match(asrFailureMessage("MemoryError: Failed to create a model"), /内存不足/);
    assert.match(asrFailureMessage("ModuleNotFoundError"), /组件/);
    for (const message of [load, asrFailureMessage(trace), asrFailureMessage("unexpected error")]) {
        assert.doesNotMatch(message, /Traceback|private|File|unexpected|Exception/);
    }
});

test("语音识别：空目录、缺失文件或空权重不会被标为已安装", () => {
    const dir = mkdtempSync(join(tmpdir(), "canvas-asr-test-"));
    try {
        assert.equal(voskInstalled(dir), false);
        for (const folder of ["am", "conf", "graph"]) mkdirSync(join(dir, folder));
        for (const file of ["conf/model.conf", "conf/mfcc.conf", "graph/Gr.fst", "graph/HCLr.fst"]) {
            writeFileSync(join(dir, file), "fixture");
        }
        assert.equal(voskInstalled(dir), false);
        writeFileSync(join(dir, "am/final.mdl"), "");
        assert.equal(voskInstalled(dir), false);
        writeFileSync(join(dir, "am/final.mdl"), "fixture");
        assert.equal(voskInstalled(dir), true);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

/** 本地字幕：SRT 回解析成结构化 cue，前端排字幕要用 start/end/text。 */
test("本地字幕：SRT 解析成 cue（含毫秒与多行文本）", () => {
    const srt = [
        "1",
        "00:00:00,300 --> 00:00:04,500",
        "用轻声的语气说这句话",
        "",
        "2",
        "00:00:05,310 --> 00:00:07,620",
        "屋里安静的有点过分",
        "",
    ].join("\r\n");
    assert.deepEqual(parseSrt(srt), [
        { start: 0.3, end: 4.5, text: "用轻声的语气说这句话" },
        { start: 5.31, end: 7.62, text: "屋里安静的有点过分" },
    ]);
});

test("本地字幕：坏块与空输入不炸", () => {
    assert.deepEqual(parseSrt(""), []);
    // 没有时间轴的行整块跳过
    assert.deepEqual(parseSrt("1\r\n没有时间轴\r\n随便一句\r\n"), []);
    // 时间轴非法（顺序反了/解析不出）也跳过
    assert.deepEqual(parseSrt("1\r\nabc --> def\r\n一句话\r\n"), []);
    // 只有开始没有文本也跳过
    assert.deepEqual(parseSrt("1\r\n00:00:01,000 --> 00:00:02,000\r\n\r\n"), []);
});

test("本地字幕：超过一小时的时间码", () => {
    const [cue] = parseSrt("1\r\n01:02:03,500 --> 01:02:05,000\r\n很久以后\r\n");
    assert.equal(cue.start, 3723.5);
    assert.equal(cue.end, 3725);
});
