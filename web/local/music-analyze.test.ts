import { describe, expect, test } from "bun:test";

import { analyzeMusicWav } from "./music-analyze";
import { applyCustomLyricsToSegments, buildMusicDirectorPrompt, buildMusicFallbackPlan, buildMusicKeyframePrompt, buildMusicStitchPlan } from "../src/lib/canvas/music-video";

/** 合成一段带明显 120 BPM 鼓点且中段（10~20s）为高潮的 30 秒单声道 WAV 样本。 */
function makeSyntheticSongWav(durationSec = 30, sampleRate = 22050) {
    const total = Math.floor(durationSec * sampleRate);
    const samples = new Int16Array(total);
    const beatPeriod = 0.5; // 120 BPM
    for (let i = 0; i < total; i += 1) {
        const t = i / sampleRate;
        const inBeat = t % beatPeriod;
        // 0-10s 轻前奏/主歌，10-22s 强副歌高潮，22-30s 尾奏回落
        const sectionGain = t >= 10 && t <= 22 ? 0.9 : t < 5 || t > 24 ? 0.25 : 0.45;
        const kickEnv = Math.exp(-inBeat * 22);
        const val = sectionGain * kickEnv * Math.sin(2 * Math.PI * 110 * t);
        samples[i] = Math.max(-32767, Math.min(32767, Math.round(val * 28000)));
    }
    return { sampleRate, channels: 1, samples };
}

describe("music-analyze & music-video MV pipeline", () => {
    test("detects BPM, energy highlight window, and beat-snapped segments", () => {
        const wav = makeSyntheticSongWav(30);
        const res = analyzeMusicWav(wav, { segmentCount: 4, shotSeconds: 6, startOffsetSec: 0 });
        expect(res.durationSec).toBeCloseTo(30, 0);
        expect(res.bpm).toBeGreaterThanOrEqual(110);
        expect(res.bpm).toBeLessThanOrEqual(130);
        expect(res.energyBins.length).toBe(48);
        expect(res.highlightStartSec).toBeGreaterThan(0);
        expect(res.segments.length).toBe(4);
        expect(res.hasLyrics).toBe(false);
        expect(res.segments.some((s) => s.section === "chorus")).toBe(true);
    });

    test("aligns custom lyrics and builds beat-synced stitch plan & MV storyboards", () => {
        const wav = makeSyntheticSongWav(24);
        const res = analyzeMusicWav(wav, { segmentCount: 4, shotSeconds: 6, startOffsetSec: 4 });
        const custom = applyCustomLyricsToSegments(res.segments, "夜色漫过窗台\n霓虹在雨中闪烁\n奔跑穿过人群\n天亮前最后回望");
        expect(custom.cues.length).toBe(4);
        expect(custom.segments[0].lyric).toBe("夜色漫过窗台");

        const enriched = { ...res, segments: custom.segments, hasLyrics: true };
        const directorPrompt = buildMusicDirectorPrompt({
            premise: "雨夜霓虹奔跑重逢",
            trackTitle: "霓虹之夜",
            analysis: enriched,
            mode: "story",
            genreChoice: "auto",
            visualStyle: "cyberpunk",
            ratio: "16:9",
            shotSeconds: 6,
            characters: [{ name: "林夏" }],
        });
        expect(directorPrompt).toContain("音乐时间轴与能量总谱");
        expect(directorPrompt).toContain("夜色漫过窗台");

        const montagePlan = buildMusicFallbackPlan({
            premise: "极光雪原空镜",
            trackTitle: "极光",
            analysis: enriched,
            mode: "montage",
            genreChoice: "drama",
            visualStyle: "realistic",
            ratio: "16:9",
            shotSeconds: 6,
            characters: [],
        });
        expect(montagePlan.shots.length).toBe(4);
        expect(montagePlan.hero).toBe("");

        const stitch = buildMusicStitchPlan(enriched, 4, custom.cues);
        expect(stitch.segmentDurations.length).toBe(4);
        expect(stitch.subtitleCues.length).toBe(4);
        expect(stitch.subtitleCues[0].start).toBeGreaterThanOrEqual(0);

        const kfPrompt = buildMusicKeyframePrompt({
            shot: montagePlan.shots[0],
            segment: enriched.segments[0],
            premise: "极光雪原空镜",
            genreChoice: "drama",
            visualStyle: "realistic",
            ratio: "16:9",
            mode: "montage",
            heroNames: [],
        });
        expect(kfPrompt).toContain("单帧电影剧照");
        expect(kfPrompt).toContain("严禁分格");
    });
});
