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
