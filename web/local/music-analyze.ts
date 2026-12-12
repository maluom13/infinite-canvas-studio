import { detectBeats, type WavAudio } from "./mix-audio";
import type { Cue } from "./subtitle-text";

export type MusicSectionKind = "intro" | "verse" | "build" | "chorus" | "outro";

export type MusicSegmentPlan = {
    index: number;
    startSec: number;
    endSec: number;
    durationSec: number;
    section: MusicSectionKind;
    sectionLabel: string;
    energy: number;
    beatCount: number;
    lyric: string;
};

export type MusicAnalysisResult = {
    durationSec: number;
    bpm: number;
    beatInterval: number;
    beats: number[];
    /** 归一化 0~1 的能量曲线（约 48 个采样点，供前端画波形条） */
    energyBins: number[];
    /** 建议的精彩高潮起止时间（秒） */
    highlightStartSec: number;
    hasLyrics: boolean;
    lyrics: Cue[];
    segments: MusicSegmentPlan[];
};

const SECTION_LABELS: Record<MusicSectionKind, string> = {
    intro: "前奏入画",
    verse: "主歌铺陈",
    build: "情绪推进",
    chorus: "副歌高潮",
    outro: "尾奏留白",
};

/** 计算每秒 RMS 能量并归一化到 [0, 1]。 */
export function computeEnergyBins(audio: WavAudio, binCount = 48): number[] {
    const { channels, samples } = audio;
    const totalFrames = Math.floor(samples.length / channels);
    if (totalFrames <= 0 || binCount <= 0) return [];
    const framesPerBin = Math.max(1, Math.floor(totalFrames / binCount));
    const raw: number[] = [];
    let maxVal = 0;
    for (let b = 0; b < binCount; b += 1) {
        const start = b * framesPerBin;
        const end = b === binCount - 1 ? totalFrames : Math.min(totalFrames, start + framesPerBin);
        if (start >= end) {
            raw.push(0);
            continue;
        }
        let sum = 0;
        for (let f = start; f < end; f += 1) {
            let mono = 0;
            for (let c = 0; c < channels; c += 1) mono += (samples[f * channels + c] || 0) / 32768;
            mono /= channels;
            sum += mono * mono;
        }
        const rms = Math.sqrt(sum / (end - start));
        raw.push(rms);
        if (rms > maxVal) maxVal = rms;
    }
    if (maxVal <= 1e-6) return raw.map(() => 0);
    return raw.map((v) => Number((v / maxVal).toFixed(3)));
}

/** 计算指定时间窗内的平均归一化能量。 */
function averageEnergyInWindow(bins: number[], durationSec: number, startSec: number, endSec: number): number {
    if (!bins.length || durationSec <= 0) return 0.5;
    const sIdx = Math.max(0, Math.min(bins.length - 1, Math.floor((startSec / durationSec) * bins.length)));
    const eIdx = Math.max(sIdx + 1, Math.min(bins.length, Math.ceil((endSec / durationSec) * bins.length)));
    let sum = 0;
    for (let i = sIdx; i < eIdx; i += 1) sum += bins[i] || 0;
    return Number((sum / (eIdx - sIdx)).toFixed(3));
}

/** 将目标切点吸附到最近的有效强拍上，使每段时长落在 [minSec, maxSec] 之间。 */
export function snapCutToBeat(targetSec: number, beats: number[], minSec: number, maxSec: number): number {
    if (!beats.length) return Number(Math.max(minSec, Math.min(maxSec, targetSec)).toFixed(2));
    let best = targetSec;
    let bestDist = Infinity;
    for (const beat of beats) {
        if (beat < minSec || beat > maxSec) continue;
        const dist = Math.abs(beat - targetSec);
        if (dist < bestDist) {
            bestDist = dist;
            best = beat;
        }
    }
    if (!Number.isFinite(bestDist)) return Number(Math.max(minSec, Math.min(maxSec, targetSec)).toFixed(2));
    return Number(best.toFixed(2));
}

/** 找到整首歌能量最高、最适合做短 MV 的起始秒数（吸附到最近节拍）。 */
export function findHighlightStart(bins: number[], durationSec: number, windowSec: number, beats: number[]): number {
    if (durationSec <= windowSec + 2 || !bins.length) return 0;
    const binDur = durationSec / bins.length;
    const windowBins = Math.max(1, Math.min(bins.length, Math.round(windowSec / binDur)));
    let bestStartIdx = 0;
    let bestScore = -1;
    for (let i = 0; i <= bins.length - windowBins; i += 1) {
        let sum = 0;
        for (let j = 0; j < windowBins; j += 1) sum += bins[i + j] || 0;
        // 稍微偏向略带铺垫再进高潮的段落
        const score = sum / windowBins;
        if (score > bestScore) {
            bestScore = score;
            bestStartIdx = i;
        }
    }
    const rawStart = bestStartIdx * binDur;
    // 往前留 1.5s 呼吸感，再吸附到最近节拍
    const padded = Math.max(0, rawStart - 1.5);
    return snapCutToBeat(padded, beats, 0, Math.max(0, durationSec - windowSec));
}

/** 按能量曲线、段序与起止时间，规划节拍对齐的分段列表。 */
export function buildMusicSegments(options: {
    durationSec: number;
    beats: number[];
    energyBins: number[];
    segmentCount: number;
    shotSeconds: number;
    startOffsetSec?: number;
    lyrics?: Cue[];
}): MusicSegmentPlan[] {
    const durationSec = Math.max(1, options.durationSec);
    const count = Math.max(1, Math.min(20, Math.round(options.segmentCount || 4)));
    const shotSec = Math.max(2, Math.min(12, Number(options.shotSeconds) || 6));
    const startOffset = Math.max(0, Math.min(Math.max(0, durationSec - 2), Number(options.startOffsetSec) || 0));
    const available = Math.max(2, durationSec - startOffset);
    const totalSpan = Math.min(available, count * shotSec);
    const avgLen = totalSpan / count;

    const cutPoints: number[] = [Number(startOffset.toFixed(2))];
    for (let i = 1; i < count; i += 1) {
        const prev = cutPoints[i - 1];
        const remainingSegs = count - i;
        const ideal = startOffset + i * avgLen;
        // 允许每段在 shotSec 内微调：既卡准节拍，又保证剩余段不会超出单段视频长度
        const minCut = Math.max(prev + Math.max(1.8, avgLen * 0.65), startOffset + totalSpan - remainingSegs * shotSec);
        const maxCut = Math.min(startOffset + totalSpan - remainingSegs * 1.5, prev + Math.min(shotSec, avgLen * 1.15));
        const snapped = maxCut > minCut ? snapCutToBeat(ideal, options.beats, minCut, maxCut) : Number(Math.min(prev + shotSec, ideal).toFixed(2));
        cutPoints.push(snapped);
    }
    const finalEnd = Math.min(durationSec, cutPoints[count - 1] + shotSec, startOffset + totalSpan);
    cutPoints.push(Number(Math.max(cutPoints[count - 1] + 0.5, finalEnd).toFixed(2)));

    const energies: number[] = [];
    for (let i = 0; i < count; i += 1) {
        energies.push(averageEnergyInWindow(options.energyBins, durationSec, cutPoints[i], cutPoints[i + 1]));
    }
    const avgEnergy = energies.reduce((a, b) => a + b, 0) / Math.max(1, energies.length);
    const maxEnergy = Math.max(...energies, 0.01);

    const lyrics = options.lyrics || [];
    const segments: MusicSegmentPlan[] = [];
    for (let i = 0; i < count; i += 1) {
        const startSec = cutPoints[i];
        const endSec = Math.max(startSec + 0.5, cutPoints[i + 1]);
        const energy = energies[i];
        let section: MusicSectionKind = "verse";
        if (i === 0 && count >= 3 && energy < maxEnergy * 0.85) {
            section = "intro";
        } else if (i === count - 1 && count >= 3 && energy < maxEnergy * 0.88) {
            section = "outro";
        } else if (energy >= Math.max(avgEnergy * 1.08, maxEnergy * 0.82)) {
            section = "chorus";
        } else if (i > 0 && energy > energies[i - 1] * 1.08) {
            section = "build";
        } else {
            section = "verse";
        }
        const beatCount = options.beats.filter((b) => b >= startSec && b < endSec).length;
        const segLyrics = lyrics
            .filter((cue) => {
                const mid = (cue.start + cue.end) / 2;
                return mid >= startSec - 0.3 && mid < endSec + 0.3;
            })
            .map((cue) => cue.text.trim())
            .filter(Boolean)
            .join(" / ");
        segments.push({
            index: i,
            startSec: Number(startSec.toFixed(2)),
            endSec: Number(endSec.toFixed(2)),
            durationSec: Number((endSec - startSec).toFixed(2)),
            section,
            sectionLabel: SECTION_LABELS[section],
            energy,
            beatCount,
            lyric: segLyrics,
        });
    }
    return segments;
}

/** 综合分析单声道 WAV：输出 BPM、拍点、能量曲线、高潮起点与卡点分段。 */
export function analyzeMusicWav(
    audio: WavAudio,
    options: { segmentCount?: number; shotSeconds?: number; startOffsetSec?: number; lyrics?: Cue[] } = {},
): MusicAnalysisResult {
    const durationSec = Number((audio.samples.length / Math.max(1, audio.channels * audio.sampleRate)).toFixed(2));
    const beatRes = detectBeats(audio);
    const energyBins = computeEnergyBins(audio, 48);
    const segCount = Math.max(1, Math.min(20, Number(options.segmentCount) || 4));
    const shotSec = Math.max(2, Math.min(12, Number(options.shotSeconds) || 6));
    const highlightStartSec = findHighlightStart(energyBins, durationSec, segCount * shotSec, beatRes.beats);
    const startOffsetSec = options.startOffsetSec !== undefined ? options.startOffsetSec : 0;
    const lyrics = (options.lyrics || []).filter((c) => c.text.trim().length > 0);
    const lyricChars = lyrics.reduce((sum, c) => sum + c.text.replace(/\s+/g, "").length, 0);
    const hasLyrics = lyricChars >= 6;
    const segments = buildMusicSegments({
        durationSec,
        beats: beatRes.beats,
        energyBins,
        segmentCount: segCount,
        shotSeconds: shotSec,
        startOffsetSec,
        lyrics: hasLyrics ? lyrics : [],
    });
    return {
        durationSec,
        bpm: Math.round(beatRes.bpm || 0),
        beatInterval: Number((beatRes.beatInterval || 0).toFixed(3)),
        beats: beatRes.beats.map((b) => Number(b.toFixed(2))),
        energyBins,
        highlightStartSec: Number(highlightStartSec.toFixed(2)),
        hasLyrics,
        lyrics: hasLyrics ? lyrics : [],
        segments,
    };
}
