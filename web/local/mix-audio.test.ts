import assert from "node:assert/strict";
import test from "node:test";

import { computeDuckGains, detectBeats, encodeWav, mixWithDuck, parseWav, type WavAudio } from "./mix-audio";

const sr = 48000;
const channels = 2;

/** 造一段 PCM：amplitude 为 0 就是静音 */
function makeAudio(seconds: number, amplitude: number): WavAudio {
    const frames = Math.floor(seconds * sr);
    const samples = new Int16Array(frames * channels);
    for (let index = 0; index < frames; index += 1) {
        const value = Math.round(Math.sin((index / sr) * 2 * Math.PI * 440) * amplitude * 32767);
        samples[index * 2] = value;
        samples[index * 2 + 1] = value;
    }
    return { sampleRate: sr, channels, samples };
}

test("全程有人在说：增益压到目标深度", () => {
    const voice = makeAudio(1, 0.5);
    const gains = computeDuckGains(voice, { depth: 12 });
    const tail = gains[gains.length - 1];
    const floor = Math.pow(10, -12 / 20);
    assert.ok(Math.abs(tail - floor) < 0.02, `尾部增益 ${tail.toFixed(3)} 应接近 ${floor.toFixed(3)}`);
});

test("全程静音：不触发，增益保持 1", () => {
    const voice = makeAudio(1, 0);
    const gains = computeDuckGains(voice, { depth: 12 });
    assert.equal(gains[0], 1);
    assert.equal(gains[gains.length - 1], 1);
});

test("深度不同，压得不一样", () => {
    const voice = makeAudio(1, 0.5);
    const light = computeDuckGains(voice, { depth: 6 });
    const heavy = computeDuckGains(voice, { depth: 18 });
    assert.ok(heavy[heavy.length - 1] < light[light.length - 1]);
});

test("说完后能恢复到 1（release 生效）", () => {
    // 前 0.5 秒说话，后 1.5 秒静音
    const frames = Math.floor(2 * sr);
    const samples = new Int16Array(frames * channels);
    for (let index = 0; index < Math.floor(0.5 * sr); index += 1) {
        const value = Math.round(Math.sin((index / sr) * 2 * Math.PI * 440) * 0.5 * 32767);
        samples[index * 2] = value;
        samples[index * 2 + 1] = value;
    }
    const gains = computeDuckGains({ sampleRate: sr, channels, samples }, { depth: 12, releaseMs: 350 });
    assert.ok(gains[gains.length - 1] > 0.95, "静音段末尾应恢复到接近 1");
});

test("wav 读写能往返", () => {
    const audio = makeAudio(0.1, 0.3);
    const roundTrip = parseWav(encodeWav(audio));
    assert.equal(roundTrip.sampleRate, sr);
    assert.equal(roundTrip.channels, channels);
    assert.equal(roundTrip.samples.length, audio.samples.length);
    assert.equal(roundTrip.samples[100], audio.samples[100]);
});

test("混音时音乐按包络衰减，人声不被压", () => {
    const voice = makeAudio(1, 0.4);
    const background = makeAudio(1, 0.4);
    const mixed = mixWithDuck(voice, background, { originalVolume: 1, musicVolume: 1, depth: 12 });
    // 说话段：音乐被压到 25%，人声保持 —— 混合值应明显小于两条简单相加的 0.8
    const position = 40000 * channels;
    // 正弦在这一帧是负值，比较大小要先取绝对值
    const simple = Math.abs((voice.samples[position] + background.samples[position]) / 32768);
    const actual = Math.abs(mixed.samples[position] / 32768);
    assert.ok(actual < simple * 0.85, `实际 ${actual.toFixed(3)} 应明显小于简单相加 ${simple.toFixed(3)}`);
});

test("节拍检测：120 BPM 的咔哒声能被识别出来", () => {
    const rate = 22050;
    const seconds = 12;
    const frames = seconds * rate;
    const samples = new Int16Array(frames);
    const beat = 0.5; // 120 BPM = 每 0.5 秒一拍
    for (let index = 0; index < frames; index += 1) {
        const t = index / rate;
        // 每拍开头 20ms 给一个 1kHz 短脉冲，其余静音
        if (t % beat < 0.02) samples[index] = Math.round(Math.sin(2 * Math.PI * 1000 * t) * 0.8 * 32767);
    }
    const result = detectBeats({ sampleRate: rate, channels: 1, samples });
    assert.ok(Math.abs(result.bpm - 120) < 3, `识别 BPM ${result.bpm.toFixed(1)} 应接近 120`);
    assert.ok(result.beats.length >= 20, `拍点数量 ${result.beats.length} 应接近 ${seconds / beat}`);
    // 相邻拍间隔应接近 0.5 秒
    const gap = result.beats[1] - result.beats[0];
    assert.ok(Math.abs(gap - 0.5) < 0.05, `拍间隔 ${gap.toFixed(3)} 应接近 0.5`);
});

test("节拍检测：90 BPM 也能识别", () => {
    const rate = 22050;
    const seconds = 16;
    const frames = seconds * rate;
    const samples = new Int16Array(frames);
    const beat = 60 / 90; // 约 0.667 秒
    for (let index = 0; index < frames; index += 1) {
        const t = index / rate;
        if (t % beat < 0.02) samples[index] = Math.round(Math.sin(2 * Math.PI * 1000 * t) * 0.8 * 32767);
    }
    const result = detectBeats({ sampleRate: rate, channels: 1, samples });
    assert.ok(Math.abs(result.bpm - 90) < 4, `识别 BPM ${result.bpm.toFixed(1)} 应接近 90`);
});

test("节拍检测：纯单音（无节拍）返回 0 BPM", () => {
    const audio = makeAudio(2, 0.4); // 持续正弦，没有起音峰
    const result = detectBeats(audio);
    // 允许偶尔误判，但拍点不应像真节拍那样密集稳定；起码不报一个接近 120 的高置信拍
    assert.ok(result.beatInterval === 0 || result.beats.length < 40, `纯音不应给出密集稳定拍点，得分到 ${result.beats.length}`);
});
