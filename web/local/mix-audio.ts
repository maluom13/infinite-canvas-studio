/**
 * 背景音乐"自动闪避"（ducking）——在 Node 里算增益，而不是靠 ffmpeg 的压缩器猜。
 *
 * 为什么自己算：sidechaincompress 的压深取决于阈值/比率/素材电平，很难精确做到"恰好 -12 dB"，
 * 而且容易泵动。这里直接：
 *   1. 把原声和音乐都解成 PCM（48k / 立体声 / 16bit）
 *   2. 按 20ms 帧算原声 RMS → 判"有没有人在说"
 *   3. 用 attack / release 平滑成增益包络（说话时音乐 ×10^(-depth/20)，否则 ×1）
 *   4. 逐采样混音，写回 PCM
 * 结果可预测、可单测、不会因为素材电平不同而压多压少。
 */

export type WavAudio = {
    sampleRate: number;
    channels: number;
    /** 交错排列的 16bit 采样 */
    samples: Int16Array;
};

/** 解析 16bit PCM wav（ffmpeg 输出的那种标准头） */
export function parseWav(buffer: Buffer): WavAudio {
    if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
        throw new Error("不是有效的 wav 数据");
    }
    let offset = 12;
    let sampleRate = 48000;
    let channels = 2;
    let bits = 16;
    let dataStart = -1;
    let dataLength = 0;
    while (offset + 8 <= buffer.length) {
        const id = buffer.toString("ascii", offset, offset + 4);
        const size = buffer.readUInt32LE(offset + 4);
        const body = offset + 8;
        if (id === "fmt ") {
            channels = buffer.readUInt16LE(body + 2);
            sampleRate = buffer.readUInt32LE(body + 4);
            bits = buffer.readUInt16LE(body + 14);
        } else if (id === "data") {
            dataStart = body;
            dataLength = Math.min(size, buffer.length - body);
            break;
        }
        offset = body + size + (size % 2);
    }
    if (dataStart < 0 || bits !== 16) throw new Error("只支持 16bit PCM wav");
    const samples = new Int16Array(Math.floor(dataLength / 2));
    for (let index = 0; index < samples.length; index += 1) samples[index] = buffer.readInt16LE(dataStart + index * 2);
    return { sampleRate, channels, samples };
}

/**
 * 节拍检测：把一首歌按能量突变找出"拍点"，再估计 BPM。
 * 纯离线、纯 JS，不依赖外部库。用于"智能卡点"——把视频切换卡在音乐节拍上。
 *
 * 做法（业界常用的 onset + 自相关，简化版）：
 *   1. 混单声道、按帧（hop）算短时能量
 *   2. 能量差分取正的一半 = "起音强度"（频谱/能量骤增处）
 *   3. 对起音曲线做自相关，在 60–200 BPM 对应的滞回区间里找最强周期 → BPM
 *   4. 再按 BPM 反推拍点时间（相位用能量前 5% 分位对齐到第一个强拍）
 *
 * 输入是任意采样率/声道的 WavAudio，返回 BPM、拍点（秒）与逐帧起音强度。
 */
export type BeatResult = {
    /** 估计的速度（每分钟拍数） */
    bpm: number;
    /** 每拍间隔（秒） */
    beatInterval: number;
    /** 各拍点的时间（秒，升序） */
    beats: number[];
    /** 起音强度包络（供前端画卡点用，可选） */
    onsets: number[];
    /** 起音包络每帧时长（秒） */
    onsetInterval: number;
};

export function detectBeats(audio: WavAudio, options: { hopSeconds?: number; minBpm?: number; maxBpm?: number } = {}): BeatResult {
    const hopSeconds = options.hopSeconds ?? 0.01; // 10ms 帧
    const minBpm = options.minBpm ?? 60;
    const maxBpm = options.maxBpm ?? 200;
    const { sampleRate, channels, samples } = audio;
    const totalFrames = Math.floor(samples.length / channels);
    const hop = Math.max(1, Math.round(sampleRate * hopSeconds));
    const frameCount = Math.floor(totalFrames / hop);
    if (frameCount < 8) {
        return { bpm: 0, beatInterval: 0, beats: [], onsets: [], onsetInterval: hopSeconds };
    }

    // 1. 逐帧能量（RMS）
    const energy = new Float32Array(frameCount);
    for (let frame = 0; frame < frameCount; frame += 1) {
        let sum = 0;
        const base = frame * hop;
        for (let i = 0; i < hop; i += 1) {
            let mono = 0;
            for (let c = 0; c < channels; c += 1) mono += (samples[(base + i) * channels + c] || 0) / 32768;
            mono /= channels;
            sum += mono * mono;
        }
        energy[frame] = Math.sqrt(sum / hop);
    }

    // 2. 起音强度 = 能量正向差分，抬一点底噪并做轻平滑
    const onset = new Float32Array(frameCount);
    for (let frame = 1; frame < frameCount; frame += 1) {
        const diff = energy[frame] - energy[frame - 1];
        onset[frame] = diff > 0 ? diff : 0;
    }
    let meanOnset = 0;
    for (let frame = 0; frame < frameCount; frame += 1) meanOnset += onset[frame];
    meanOnset /= frameCount;
    for (let frame = 0; frame < frameCount; frame += 1) onset[frame] = Math.max(0, onset[frame] - meanOnset * 0.5);

    // 3. 自相关找主周期：滞回区间对应 [60,200] BPM
    const minLag = Math.max(1, Math.round(60 / maxBpm / hopSeconds));
    const maxLag = Math.min(frameCount - 1, Math.round(60 / minBpm / hopSeconds));
    let bestLag = 0;
    let bestScore = -Infinity;
    const scores: number[] = [];
    for (let lag = minLag; lag <= maxLag; lag += 1) {
        let sum = 0;
        let norm = 0;
        for (let frame = lag; frame < frameCount; frame += 1) {
            sum += onset[frame] * onset[frame - lag];
            norm += onset[frame] * onset[frame];
        }
        const score = norm > 0 ? sum / norm : 0;
        scores[lag] = score;
        if (score > bestScore) {
            bestScore = score;
            bestLag = lag;
        }
    }
    if (bestLag <= 0) {
        return { bpm: 0, beatInterval: 0, beats: [], onsets: Array.from(onset), onsetInterval: hopSeconds };
    }
    // 用抛物线插值微调 lag，得到更精确的周期
    let refinedLag = bestLag;
    if (scores[bestLag - 1] !== undefined && scores[bestLag + 1] !== undefined) {
        const a = scores[bestLag - 1];
        const b = scores[bestLag];
        const c = scores[bestLag + 1];
        const denom = a - 2 * b + c;
        if (Math.abs(denom) > 1e-6) refinedLag = bestLag + (0.5 * (a - c)) / denom;
    }
    const beatInterval = refinedLag * hopSeconds;
    const bpm = 60 / beatInterval;

    // 4. 找相位：把第一拍对齐到起音最强的位置附近 —— 逐相位扫，选"拍点处起音总和"最大的偏移
    const steps = Math.max(1, Math.floor(refinedLag));
    let bestPhase = 0;
    let bestPhaseScore = -Infinity;
    for (let phase = 0; phase < steps; phase += 1) {
        let sum = 0;
        for (let frame = phase; frame < frameCount; frame += steps) sum += onset[frame];
        if (sum > bestPhaseScore) {
            bestPhaseScore = sum;
            bestPhase = phase;
        }
    }
    const beats: number[] = [];
    const totalSeconds = totalFrames / sampleRate;
    for (let frame = bestPhase; frame < frameCount; frame += refinedLag) {
        const t = (frame * hop) / sampleRate;
        if (t >= 0 && t <= totalSeconds + 1e-6) beats.push(t);
    }

    return { bpm, beatInterval, beats, onsets: Array.from(onset), onsetInterval: hopSeconds };
}

export function encodeWav(audio: WavAudio): Buffer {
    const { sampleRate, channels, samples } = audio;
    const dataBytes = samples.length * 2;
    const buffer = Buffer.alloc(44 + dataBytes);
    buffer.write("RIFF", 0, "ascii");
    buffer.writeUInt32LE(36 + dataBytes, 4);
    buffer.write("WAVE", 8, "ascii");
    buffer.write("fmt ", 12, "ascii");
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(channels, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * channels * 2, 28);
    buffer.writeUInt16LE(channels * 2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write("data", 36, "ascii");
    buffer.writeUInt32LE(dataBytes, 40);
    for (let index = 0; index < samples.length; index += 1) buffer.writeInt16LE(samples[index], 44 + index * 2);
    return buffer;
}

export type DuckOptions = {
    /** 压深 dB（12 = 说话时音乐降到 25%） */
    depth: number;
    /** 判定为"有人在说"的阈值（dBFS），默认 -34。
     *  取 -34 而不是 -26：成片经过 loudnorm/归一后，普通人声往往只有 -25~-30 dB，
     *  阈值定太高会完全不触发（实测踩过这个坑）。 */
    thresholdDb?: number;
    /** 起始时间 ms，默认 20 */
    attackMs?: number;
    /** 恢复时间 ms，默认 350 */
    releaseMs?: number;
    /** 帧长 ms，默认 20 */
    frameMs?: number;
};

/**
 * 按原声算出一串逐帧增益（0~1）。纯函数，方便单测。
 */
export function computeDuckGains(original: WavAudio, options: DuckOptions): Float32Array {
    const { sampleRate, channels, samples } = original;
    const frameMs = options.frameMs ?? 20;
    const attackMs = options.attackMs ?? 20;
    const releaseMs = options.releaseMs ?? 350;
    const threshold = Math.pow(10, (options.thresholdDb ?? -34) / 20);
    const floorGain = Math.pow(10, -Math.abs(options.depth) / 20);
    const frameSize = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
    const frames = Math.max(1, Math.ceil(samples.length / channels / frameSize));

    const attackCoef = Math.exp(-1 / Math.max(1, (attackMs / frameMs)));
    const releaseCoef = Math.exp(-1 / Math.max(1, (releaseMs / frameMs)));

    const gains = new Float32Array(frames);
    let current = 1;
    for (let frame = 0; frame < frames; frame += 1) {
        const from = frame * frameSize;
        const to = Math.min(samples.length / channels, from + frameSize);
        let sum = 0;
        let count = 0;
        for (let index = from; index < to; index += 1) {
            for (let channel = 0; channel < channels; channel += 1) {
                const value = samples[index * channels + channel] / 32768;
                sum += value * value;
                count += 1;
            }
        }
        const rms = count ? Math.sqrt(sum / count) : 0;
        const speaking = rms >= threshold;
        const target = speaking ? floorGain : 1;
        // 往下压要快（attack），放回来要慢（release），避免"一抽一抽"
        const coef = target < current ? attackCoef : releaseCoef;
        current = target + (current - target) * coef;
        gains[frame] = current;
    }
    return gains;
}

/** 把音乐按包络压下去，再和原声混在一起 */
export function mixWithDuck(original: WavAudio, music: WavAudio, settings: { originalVolume: number; musicVolume: number } & DuckOptions): WavAudio {
    const gains = computeDuckGains(original, settings);
    const channels = original.channels;
    const length = Math.max(original.samples.length, 0);
    const frameSize = Math.max(1, Math.round((original.sampleRate * (settings.frameMs ?? 20)) / 1000));
    const out = new Int16Array(length);

    for (let index = 0; index < length / channels; index += 1) {
        const frame = Math.min(gains.length - 1, Math.floor(index / frameSize));
        const gain = gains[frame];
        for (let channel = 0; channel < channels; channel += 1) {
            const position = index * channels + channel;
            const voice = (original.samples[position] || 0) * settings.originalVolume;
            const backgroundPosition = position < music.samples.length ? position : position % Math.max(1, music.samples.length);
            const background = (music.samples[backgroundPosition] || 0) * settings.musicVolume * gain;
            const mixed = Math.max(-32768, Math.min(32767, Math.round(voice + background)));
            out[position] = mixed;
        }
    }
    return { sampleRate: original.sampleRate, channels, samples: out };
}
