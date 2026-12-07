import assert from "node:assert/strict";
import test from "node:test";

import { computeDuckGains, encodeWav, mixWithDuck, parseWav, type WavAudio } from "./mix-audio";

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
