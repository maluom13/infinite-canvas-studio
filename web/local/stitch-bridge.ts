/**
 * 本地成片桥接：把画布上选中的几段视频拼成一条能发的片子。
 *
 * 为什么放在本地服务里做：浏览器跑不了 ffmpeg（ffmpeg.wasm 几十 MB 且慢），
 * 快速合成优先复制画面，混合规格只编码一次。需要特效等处理时走完整流程：
 *   1. 每段先归一（画幅/帧率/像素比/SAR 一致，没音轨的补静音），否则 concat 会失败
 *   2. 按选中顺序拼接
 *   3. 可选：竖屏 9:16 居中裁切、响度归一到 -14 LUFS（平台交付常见参数）
 *   4. 直接回 mp4，前端存成新的视频节点
 */
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

import { runFfmpeg } from "./ffmpeg-run";
import { computeDuckGains, detectBeats, encodeWav, mixWithDuck, parseWav } from "./mix-audio";
import { analyzeMusicWav } from "./music-analyze";
import { parseMultipart } from "./multipart-video";
import { padToCanvas, quickStitch } from "./quick-stitch";
import { dataPath, FFMPEG as RESOLVED_FFMPEG, FFPROBE as RESOLVED_FFPROBE, PYTHON } from "./runtime-paths";
import { burnSubtitles, renderIntroTitleCard } from "./subtitle-render";
import { parseSrt, type Cue } from "./subtitle-text";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || RESOLVED_FFMPEG;
const FFPROBE = process.env.FFPROBE_PATH || RESOLVED_FFPROBE;
const MAX_INPUTS = 60;

async function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

async function probeDuration(file: string) {
    try {
        const { stdout } = await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
        const value = Number(String(stdout).trim());
        return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
        return 0;
    }
}

async function hasAudio(file: string) {
    try {
        const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", file]);
        return stdout.trim().length > 0;
    } catch {
        return false;
    }
}

/** 任意音频/视频文件解成 22.05k 单声道 16bit wav，供节拍与能量分析用 */
async function decodeToMonoWav(input: string, output: string) {
    await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-vn", "-ac", "1", "-ar", "22050", "-c:a", "pcm_s16le", output], { maxBuffer: 1024 * 1024 * 64 });
}

/** 尝试用离线 Vosk 识别歌曲人声歌词与时间戳（纯音乐或无模型时静默返回空数组，不阻断流程）。 */
async function tryTranscribeMusicLyrics(input: string, dir: string): Promise<Cue[]> {
    const modelDir = dataPath("asr", "vosk-model-small-cn-0.22");
    const script = path.join(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"), "asr_srt.py");
    if (!existsSync(modelDir) || !existsSync(PYTHON) || !existsSync(script)) return [];
    const wav16k = path.join(dir, "lyrics16k.wav");
    try {
        await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav16k], { maxBuffer: 1024 * 1024 * 32 });
        const srtText = await new Promise<string>((resolve) => {
            const child = spawn(PYTHON, [script, modelDir, wav16k, "18"], {
                windowsHide: true,
                stdio: ["ignore", "pipe", "ignore"],
                env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
            });
            const chunks: Buffer[] = [];
            child.stdout.on("data", (c: Buffer) => chunks.push(Buffer.from(c)));
            const timer = setTimeout(() => {
                try { child.kill(); } catch { /* ignore */ }
                resolve("");
            }, 45_000);
            child.once("error", () => { clearTimeout(timer); resolve(""); });
            child.once("close", (code) => {
                clearTimeout(timer);
                if (code !== 0) return resolve("");
                resolve(Buffer.concat(chunks).toString("utf8").replace(/\uFFFD/g, "").trim());
            });
        });
        if (!srtText) return [];
        return parseSrt(srtText)
            .map((cue) => ({
                ...cue,
                text: cue.text.replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "").replace(/\s{2,}/g, " ").trim(),
            }))
            .filter((cue) => cue.text.length >= 2 && !/^[嗯啊呃哦哼哈喂呀嘛呢吧]$/.test(cue.text));
    } catch {
        return [];
    }
}

/** 把一段归一到统一画布，统一帧率、像素比和音轨，方便 xfade/concat 稳定工作。 */
type Trim = { start?: number; end?: number; speed?: number; volume?: number; filter?: string };
type NormalizeFit = "crop" | "pad";

async function probeSize(file: string) {
    try {
        const { stdout } = await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]);
        const [w, h] = String(stdout).trim().split(",").map((item) => Number(item));
        return { width: Number.isFinite(w) && w > 0 ? w : 720, height: Number.isFinite(h) && h > 0 ? h : 1280 };
    } catch {
        return { width: 720, height: 1280 };
    }
}

/**
 * 目标画幅：按比例裁剪填满，同时不放大画面。
 * 竖的保持高度、横的保持宽度，另一边按比例算，偶数对齐。
 */
function targetSize(source: { width: number; height: number }, ratio: string) {
    const value = ratio === "9:16" ? 9 / 16 : ratio === "1:1" ? 1 : ratio === "16:9" ? 16 / 9 : 0;
    if (!value) return null;
    const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
    if (value >= 1) {
        const width = even(source.width);
        return { width, height: even(width / value) };
    }
    const height = even(source.height);
    return { width: even(height * value), height };
}

async function normalize(input: string, output: string, target: { width: number; height: number } | null, trim: Trim = {}, fit: NormalizeFit = "crop") {
    const cut: string[] = [];
    if (typeof trim.start === "number" && trim.start > 0) cut.push("-ss", String(trim.start));
    const duration = typeof trim.end === "number" && typeof trim.start === "number" ? Math.max(0.2, trim.end - trim.start) : typeof trim.end === "number" ? trim.end : null;
    if (duration) cut.push("-t", String(duration));
    const withAudio = await hasAudio(input);
    const speed = Math.max(0.5, Math.min(2, Number(trim.speed) || 1));
    const volume = Math.max(0, Math.min(2, Number.isFinite(Number(trim.volume)) ? Number(trim.volume) : 1));
    const filterPresets: Record<string, string> = {
        cinematic: "eq=contrast=1.1:saturation=1.18:brightness=0.02",
        warm: "colorbalance=rs=.08:gs=.02:bs=-.05",
        cool: "colorbalance=rs=-.05:gs=.02:bs=.1",
        mono: "hue=s=0",
    };
    const targetFilter = target
        ? fit === "pad"
            ? padToCanvas(target.width, target.height)
            : `scale=${target.width}:${target.height}:flags=lanczos:force_original_aspect_ratio=increase,crop=${target.width}:${target.height}`
        : null;
    const vfParts = [targetFilter
        ? `${targetFilter},setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS`
        : "scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=lanczos,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS"];
    const preset = filterPresets[String(trim.filter || "")];
    if (preset) vfParts.push(preset);
    if (speed !== 1) vfParts.push(`setpts=PTS/${speed}`);
    const afParts = ["aresample=async=1:first_pts=0", "asetpts=PTS-STARTPTS"];
    if (speed !== 1) afParts.push(`atempo=${speed}`);
    if (volume !== 1) afParts.push(`volume=${volume}`);
    const args = ["-y", "-loglevel", "error", ...cut, "-i", input];
    if (!withAudio) args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    args.push(
        "-map", "0:v:0",
        "-map", withAudio ? "0:a:0" : "1:a:0",
        "-vf", vfParts.join(","),
        "-af", afParts.join(","),
        "-video_track_timescale", "30000",
        // 中间归一化片段用近无损 crf 12 + ultrafast：速度极快且零细节损失，杜绝多代二次压缩变糊
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-shortest", output,
    );
    await runFfmpeg(FFMPEG, args, { maxBuffer: 1024 * 1024 * 8 });
}

export function stitchBridge(): Plugin {
    return {
        name: "local-stitch-bridge",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                // 节拍检测：POST 原始音频/视频 body → 返回 { bpm, beatInterval, beats: [...] }
                if (url.pathname === "/local-beats") {
                    if (req.method !== "POST") {
                        res.statusCode = 405;
                        res.end();
                        return;
                    }
                    void (async () => {
                        const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-beats-"));
                        try {
                            const body = await readBody(req);
                            if (!body.length) throw new Error("没有收到音频数据");
                            const source = path.join(dir, "in.bin");
                            const wav = path.join(dir, "mono.wav");
                            await writeFile(source, body);
                            await decodeToMonoWav(source, wav);
                            const parsed = parseWav(await readFile(wav));
                            const result = detectBeats(parsed);
                            res.statusCode = 200;
                            res.setHeader("Content-Type", "application/json; charset=utf-8");
                            res.end(JSON.stringify(result));
                        } catch (error) {
                            res.statusCode = 500;
                            res.setHeader("Content-Type", "application/json; charset=utf-8");
                            res.end(JSON.stringify({ error: error instanceof Error ? error.message : "节拍检测失败" }));
                        } finally {
                            void rm(dir, { recursive: true, force: true });
                        }
                    })();
                    return;
                }
                // 从视频/任意音频文件抽取标准 48kHz 立体声 MP3，确保画布音频节点有声且可正常下载
                if (url.pathname === "/local-extract-audio") {
                    if (req.method !== "POST") {
                        res.statusCode = 405;
                        res.end();
                        return;
                    }
                    void (async () => {
                        const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-extract-audio-"));
                        try {
                            const body = await readBody(req);
                            const parts = parseMultipart(body, String(req.headers["content-type"] || ""));
                            const mediaPart = parts.find((part) => part.filename && part.data.length > 0) || parts.find((part) => part.data.length > 0);
                            if (!mediaPart) throw new Error("没有收到音视频文件");
                            const source = path.join(dir, `in${path.extname(mediaPart.filename || "") || ".mp4"}`);
                            const outMp3 = path.join(dir, "audio.mp3");
                            await writeFile(source, mediaPart.data);
                            await runFfmpeg(
                                FFMPEG,
                                ["-y", "-loglevel", "error", "-i", source, "-vn", "-ar", "48000", "-ac", "2", "-c:a", "libmp3lame", "-b:a", "192k", outMp3],
                                { maxBuffer: 1024 * 1024 * 32 },
                            );
                            const mp3Buf = await readFile(outMp3);
                            res.statusCode = 200;
                            res.setHeader("Content-Type", "audio/mpeg");
                            res.setHeader("Cache-Control", "no-store");
                            res.end(mp3Buf);
                        } catch (error) {
                            res.statusCode = 500;
                            res.setHeader("Content-Type", "application/json; charset=utf-8");
                            res.end(JSON.stringify({ error: error instanceof Error ? error.message : "提取音频失败" }));
                        } finally {
                            void rm(dir, { recursive: true, force: true });
                        }
                    })();
                    return;
                }
                // 听歌成片：全维度分析音频（BPM、拍点、能量曲线、副歌高潮起点、可选离线歌词时间轴、卡点分段）
                if (url.pathname === "/local-music-analyze") {
                    if (req.method !== "POST") {
                        res.statusCode = 405;
                        res.end();
                        return;
                    }
                    void (async () => {
                        const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-music-"));
                        try {
                            const body = await readBody(req);
                            const parts = parseMultipart(body, String(req.headers["content-type"] || ""));
                            const audioPart = parts.find((part) => part.filename && part.data.length > 0) || parts.find((part) => part.name === "audio" && part.data.length > 0);
                            const field = (name: string) => parts.find((part) => part.name === name && !part.filename)?.data.toString("utf8") ?? "";
                            if (!audioPart) throw new Error("没有收到音乐文件");
                            const source = path.join(dir, `music${path.extname(audioPart.filename || "") || ".mp3"}`);
                            const wav = path.join(dir, "mono.wav");
                            await writeFile(source, audioPart.data);
                            await decodeToMonoWav(source, wav);
                            const parsed = parseWav(await readFile(wav));
                            const segmentCount = Math.max(1, Math.min(20, Number(field("segments")) || 4));
                            const shotSeconds = Math.max(2, Math.min(12, Number(field("shotSeconds")) || 6));
                            const rawOffset = field("startOffsetSec");
                            const startOffsetSec = rawOffset !== "" && Number.isFinite(Number(rawOffset)) ? Math.max(0, Number(rawOffset)) : undefined;
                            const detectLyrics = field("detectLyrics") !== "0";
                            const lyrics = detectLyrics ? await tryTranscribeMusicLyrics(source, dir) : [];
                            const result = analyzeMusicWav(parsed, { segmentCount, shotSeconds, startOffsetSec, lyrics });
                            res.statusCode = 200;
                            res.setHeader("Content-Type", "application/json; charset=utf-8");
                            res.end(JSON.stringify(result));
                        } catch (error) {
                            res.statusCode = 500;
                            res.setHeader("Content-Type", "application/json; charset=utf-8");
                            res.end(JSON.stringify({ error: error instanceof Error ? error.message : "音乐分析失败" }));
                        } finally {
                            void rm(dir, { recursive: true, force: true });
                        }
                    })();
                    return;
                }
                if (url.pathname !== "/local-stitch") return next();
                if (req.method !== "POST") {
                    res.statusCode = 405;
                    res.end();
                    return;
                }
                void (async () => {
                    const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-stitch-"));
                    try {
                        const body = await readBody(req);
                        const parts = parseMultipart(body, String(req.headers["content-type"] || ""));
                        const clips = parts.filter((part) => part.filename && /\.(mp4|mov|webm|m4v)$/i.test(part.filename));
                        const field = (name: string) => parts.find((part) => part.name === name && !part.filename)?.data.toString("utf8") ?? "";
                        if (!clips.length) throw new Error("没有收到视频文件");
                        if (clips.length > MAX_INPUTS) throw new Error(`一次最多拼 ${MAX_INPUTS} 段`);
                        const sources = clips.map((clip, i) => path.join(dir, `in-${i}${path.extname(clip.filename)}`));
                        for (const [i, source] of sources.entries()) await writeFile(source, clips[i].data);
                        const sendVideo = (data: Buffer, size: { width: number; height: number }) => {
                            res.statusCode = 200;
                            res.setHeader("Content-Type", "video/mp4");
                            res.setHeader("Content-Length", String(data.byteLength));
                            res.setHeader("X-Clip-Count", String(clips.length));
                            res.setHeader("X-Video-Width", String(size.width));
                            res.setHeader("X-Video-Height", String(size.height));
                            res.end(data);
                        };
                        // 显式选择直拼且没有任何剪辑参数时才能跳过完整流程。
                        if (field("quick") === "1" && clips.length > 1 && parts.length === clips.length + 1 && clips.every((clip) => clip.name === "clip")) {
                            const fast = await quickStitch(dir, sources, FFMPEG, FFPROBE).catch((error) => {
                                console.warn("[local-stitch] 直拼不可用，改用兼容流程", error);
                                return null;
                            });
                            if (fast) {
                                res.setHeader("X-Stitch-Mode", fast.mode);
                                res.setHeader("X-Video-Duration-Ms", String(Math.round(fast.seconds * 1000)));
                                return sendVideo(await readFile(fast.output), fast);
                            }
                        }
                        res.setHeader("X-Stitch-Mode", "standard");

                        // 画幅：用第一段的实际尺寸建立统一输出画布，后续每段都先归一再进入 xfade/concat。
                        // 「保持原比例」采用补黑边，避免混合分辨率或不同画幅时裁掉主体。
                        const ratioField = field("ratio") || "";
                        let targetCanvas: { width: number; height: number } | null = null;
                        // 时间线里每段的入点/出点（秒），和上传顺序一一对应
                        let trims: Trim[] = [];
                        try {
                            const raw = field("trims");
                            if (raw) trims = JSON.parse(raw) as Trim[];
                        } catch {
                            trims = [];
                        }
                        const loudness = field("loudness") === "1";
                        const introTitle = field("introTitle").trim();
                        const outroFade = field("outroFade") === "1";
                        const letterbox = field("letterbox") === "1";
                        const normalized: string[] = [];
                        let firstClipSize: { width: number; height: number } | null = null;
                        for (let index = 0; index < clips.length; index += 1) {
                            const source = sources[index];
                            if (index === 0) {
                                firstClipSize = await probeSize(source);
                                targetCanvas = ratioField
                                    ? targetSize(firstClipSize, ratioField)
                                    : { width: Math.max(2, Math.round(firstClipSize.width / 2) * 2), height: Math.max(2, Math.round(firstClipSize.height / 2) * 2) };
                            }
                            const segPath = path.join(dir, `seg-${String(index).padStart(3, "0")}.mp4`);
                            await normalize(source, segPath, targetCanvas, trims[index] || {}, ratioField ? "crop" : "pad");
                            normalized.push(segPath);
                        }
                        let introOffsetSec = 0;
                        if (introTitle) {
                            const cardSize = targetCanvas || firstClipSize || { width: 1280, height: 720 };
                            const evenW = Math.max(2, Math.round(cardSize.width / 2) * 2);
                            const evenH = Math.max(2, Math.round(cardSize.height / 2) * 2);
                            const introCard = await renderIntroTitleCard(dir, introTitle, evenW, evenH, 1.8);
                            normalized.unshift(introCard);
                            introOffsetSec = 1.8;
                        }

                        const joined = path.join(dir, "joined.mp4");
                        const fadeSeconds = Math.max(0, Math.min(1.2, Number(field("transition")) || 0));
                        // 转场款式：ffmpeg xfade 自带的过渡名
                        const allowed = new Set(["fade", "fadeblack", "fadewhite", "wipeleft", "wiperight", "slideleft", "slideright", "slideup", "circleopen", "dissolve", "smoothleft", "smoothright", "pixelize"]);
                        const requested = field("transitionStyle") || "fade";
                        const transitionStyle = allowed.has(requested) ? requested : "fade";
                        const durations = fadeSeconds ? await Promise.all(normalized.map((file) => probeDuration(file))) : [];
                        const canFade = fadeSeconds > 0 && normalized.length > 1 && durations.every((item) => item > fadeSeconds * 2);

                        const hasPostVideoPass = Boolean(letterbox || outroFade || field("burnSubtitles") === "1");
                        // 仅在最后一遍输出时用母版级 medium + crf 16 + high profile 精编；若后面还有黑边/淡出/字幕滤镜，中间层保持近无损 crf 12
                        const joinVideoArgs = hasPostVideoPass
                            ? ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p"]
                            : ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-profile:v", "high", "-pix_fmt", "yuv420p"];

                        if (canFade) {
                            // 转场：统一 30fps + 30000 时基的 xfade 逐段接，音轨用等功率正弦 acrossfade（丝滑无咔哒声/黑闪）
                            const inputs = normalized.flatMap((file) => ["-i", file]);
                            const parts: string[] = [];
                            let offset = durations[0] - fadeSeconds;
                            let videoLabel = "0:v";
                            let audioLabel = "0:a";
                            for (let index = 1; index < normalized.length; index += 1) {
                                const nextVideo = `v${index}`;
                                const nextAudio = `a${index}`;
                                parts.push(`[${videoLabel}][${index}:v]xfade=transition=${transitionStyle}:duration=${fadeSeconds.toFixed(3)}:offset=${Math.max(0, offset).toFixed(3)}[${nextVideo}]`);
                                parts.push(`[${audioLabel}][${index}:a]acrossfade=d=${fadeSeconds.toFixed(3)}:c1=qsin:c2=qsin[${nextAudio}]`);
                                videoLabel = nextVideo;
                                audioLabel = nextAudio;
                                offset += durations[index] - fadeSeconds;
                            }
                            await runFfmpeg(
                                FFMPEG,
                                ["-y", "-loglevel", "error", ...inputs, "-filter_complex", parts.join(";"), "-map", `[${videoLabel}]`, "-map", `[${audioLabel}]`, ...joinVideoArgs, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", joined],
                                { maxBuffer: 1024 * 1024 * 16 },
                            );
                        } else if (normalized.length > 1) {
                            // 无转场时也走 concat 滤镜重新封包音频，彻底避免 -c copy 硬切带来的 AAC 爆音与画面顿挫
                            const inputs = normalized.flatMap((file) => ["-i", file]);
                            const pairs = normalized.map((_, idx) => `[${idx}:v][${idx}:a]`).join("");
                            await runFfmpeg(
                                FFMPEG,
                                ["-y", "-loglevel", "error", ...inputs, "-filter_complex", `${pairs}concat=n=${normalized.length}:v=1:a=1[vout][aout]`, "-map", "[vout]", "-map", "[aout]", ...joinVideoArgs, "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", joined],
                                { maxBuffer: 1024 * 1024 * 16 },
                            );
                        } else {
                            await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", normalized[0], ...joinVideoArgs, "-c:a", "copy", "-movflags", "+faststart", joined], { maxBuffer: 1024 * 1024 * 8 });
                        }

                        let output = joined;
                        if (loudness) {
                            output = path.join(dir, "final.mp4");
                            // 两遍 loudnorm 更准，但一遍够用：目标整合响度 -14 LUFS、真峰值 -1 dBTP
                            await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", joined, "-af", "loudnorm=I=-14:TP=-1:LRA=11", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", output], { maxBuffer: 1024 * 1024 * 8 });
                        }

                        // 独立人声配音轨：先于背景音乐混入原片（保留可控比例环境声），后续 BGM 会自动按合成后的人声电平闪避
                        const voiceTrack = parts.find((part) => part.name === "voice" && part.filename && /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/i.test(part.filename));
                        if (voiceTrack) {
                            const voiced = path.join(dir, "voiced.mp4");
                            const voiceFile = path.join(dir, `voice${path.extname(voiceTrack.filename) || ".mp3"}`);
                            await writeFile(voiceFile, voiceTrack.data);
                            const voiceVolume = Number.isFinite(Number(field("voiceVolume"))) && field("voiceVolume") !== "" ? Number(field("voiceVolume")) : 1;
                            // 没传原声音量时按「静音原片」处理：素材原片常自带人声/旁白，
                            // 留着会跟本地配音叠在一起听不清（用户反馈过"声音重合"）。
                            const voiceOriginalVolume = Number.isFinite(Number(field("voiceOriginalVolume"))) && field("voiceOriginalVolume") !== "" ? Number(field("voiceOriginalVolume")) : 0;
                            const voiceEnhance = field("voiceEnhance") === "1";
                            const delayMs = Math.round(introOffsetSec * 1000);
                            // AI 配音先做轻量电影人声处理，再与原片声混合。这样能去掉低频闷响，
                            // 压住忽大忽小的音量，并把对白统一到适合手机和电脑播放的响度。
                            const voiceProcess = voiceEnhance
                                ? "aresample=48000,aformat=channel_layouts=stereo,highpass=f=70,lowpass=f=14000,acompressor=threshold=-18dB:ratio=3:attack=20:release=180:makeup=2,loudnorm=I=-16:TP=-2:LRA=7"
                                : "aresample=48000,aformat=channel_layouts=stereo";
                            const voiceChain = [voiceProcess, delayMs > 0 ? `adelay=${delayMs}|${delayMs}` : "", "apad", `volume=${voiceVolume}`]
                                .filter(Boolean)
                                .join(",");
                            const filter = voiceOriginalVolume <= 0.001
                                ? `[1:a]${voiceChain}[aout]`
                                : `[0:a]volume=${voiceOriginalVolume}[a0];[1:a]${voiceChain}[a1];[a0][a1]amix=inputs=2:duration=first:normalize=0:dropout_transition=0[aout]`;
                            await runFfmpeg(
                                FFMPEG,
                                ["-y", "-loglevel", "error", "-i", output, "-i", voiceFile, "-filter_complex", filter, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", voiced],
                                { maxBuffer: 1024 * 1024 * 16 },
                            );
                            output = voiced;
                        }

                        // 记下混入 BGM 之前的纯净人声/原声版本：稍后自动烧字幕时只对它做 ASR，避免 BGM 音乐把语音识别带偏成乱码
                        const preBgmOutput = output;

                        // 背景音乐：循环铺满整条 + 双轨音量 + 自动闪避（说话时把音乐压下去）；亦支持直接上传 MP4/MOV 自动抽音轨
                        const music = parts.find((part) => part.name === "music" && part.filename && /\.(mp3|wav|m4a|aac|flac|ogg|opus|mp4|mov|webm)$/i.test(part.filename));
                        if (music) {
                            const mixed = path.join(dir, "mixed.mp4");
                            const musicFile = path.join(dir, `music${path.extname(music.filename) || ".mp3"}`);
                            await writeFile(musicFile, music.data);
                            const total = await probeDuration(output);
                            const loop = field("loopMusic") === "1";
                            // 注意：不能用 `Number(x) || 默认值` —— 用户把音量拉到 0 时会被当成没填，回落到默认值
                            const musicVolume = Number.isFinite(Number(field("musicVolume"))) && field("musicVolume") !== "" ? Number(field("musicVolume")) : 0.35;
                            const originalVolume = Number.isFinite(Number(field("originalVolume"))) && field("originalVolume") !== "" ? Number(field("originalVolume")) : 1;
                            const musicOffsetSec = Math.max(0, Number(field("musicOffsetSec")) || 0);
                            const musicSeekArgs = musicOffsetSec > 0 ? ["-ss", musicOffsetSec.toFixed(3)] : [];
                            const fade = Math.min(1.5, Math.max(0, Number(field("musicFade")) || 0.6));
                            const duck = field("duck") !== "0";
                            const duckDepth = Number.isFinite(Number(field("duckDepth"))) && field("duckDepth") !== "" ? Number(field("duckDepth")) : 12;
                            const duckThreshold = Number.isFinite(Number(field("duckThreshold"))) && field("duckThreshold") !== "" ? Number(field("duckThreshold")) : -34;

                            if (duck) {
                                // 自己算增益：把两条音轨解成 PCM，按原声电平做包络，再混音
                                const voiceWav = path.join(dir, "voice.wav");
                                const musicWav = path.join(dir, "bgm.wav");
                                await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", output, "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", voiceWav], { maxBuffer: 1024 * 1024 * 32 });
                                await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", ...(loop ? ["-stream_loop", "-1"] : []), ...musicSeekArgs, "-i", musicFile, "-t", total.toFixed(3), "-af", `afade=t=in:st=0:d=${fade},afade=t=out:st=${Math.max(0, total - fade).toFixed(2)}:d=${fade}`, "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", musicWav], { maxBuffer: 1024 * 1024 * 32 });

                                const voice = parseWav(await readFile(voiceWav));
                                const background = parseWav(await readFile(musicWav));
                                const mixedAudio = mixWithDuck(voice, background, { originalVolume, musicVolume, depth: duckDepth, thresholdDb: duckThreshold });
                                // 调参用：把"实际最小增益 / 原声电平"带出去，方便确认到底压没压
                                let peak = 0;
                                for (let index = 0; index < voice.samples.length; index += 97) peak = Math.max(peak, Math.abs(voice.samples[index]) / 32768);
                                const dbg = computeDuckGains(voice, { depth: duckDepth, thresholdDb: duckThreshold });
                                let gmin = 1;
                                for (const value of dbg) gmin = Math.min(gmin, value);
                                const rmsOf = (audio: typeof mixedAudio, from: number, to: number) => {
                                    const rate = audio.sampleRate;
                                    let sum = 0;
                                    let count = 0;
                                    for (let i = Math.floor(from * rate); i < Math.floor(to * rate); i += 1) {
                                        for (let c = 0; c < audio.channels; c += 1) {
                                            const value = (audio.samples[i * audio.channels + c] || 0) / 32768;
                                            sum += value * value;
                                            count += 1;
                                        }
                                    }
                                    return count ? Math.sqrt(sum / count) : 0;
                                };
                                res.setHeader("X-Duck-Debug", `${duckDepth}dB th=${duckThreshold} peak=${peak.toFixed(3)} gmin=${gmin.toFixed(3)} mixed=${rmsOf(mixedAudio, 0, 3).toFixed(4)}/${rmsOf(mixedAudio, 5, 7).toFixed(4)} voice=${rmsOf(voice, 0, 3).toFixed(4)} bgm=${rmsOf(background, 0, 3).toFixed(4)}`);
                                const mixedWav = path.join(dir, "mixed.wav");
                                await writeFile(mixedWav, encodeWav(mixedAudio));

                                await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", output, "-i", mixedWav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", mixed], { maxBuffer: 1024 * 1024 * 16 });
                            } else {
                                const outAt = Math.max(0, total - fade);
                                const filter = originalVolume <= 0.001
                                    ? `[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVolume},afade=t=in:st=0:d=${fade},afade=t=out:st=${outAt.toFixed(2)}:d=${fade}[aout]`
                                    : `[0:a]aresample=48000,aformat=channel_layouts=stereo,volume=${originalVolume}[a0];[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=${musicVolume},afade=t=in:st=0:d=${fade},afade=t=out:st=${outAt.toFixed(2)}:d=${fade}[a1];[a0][a1]amix=inputs=2:duration=first:normalize=0:dropout_transition=0[aout]`;
                                await runFfmpeg(
                                    FFMPEG,
                                    ["-y", "-loglevel", "error", "-i", output, ...(loop ? ["-stream_loop", "-1"] : []), ...musicSeekArgs, "-i", musicFile, "-t", total.toFixed(3), "-filter_complex", filter, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", mixed],
                                    { maxBuffer: 1024 * 1024 * 16 },
                                );
                            }
                            output = mixed;
                        }

                        // 电影包装：2.39:1 上下宽银幕黑边 + 片尾黑场渐隐（视频与声音同步淡出）
                        if (letterbox || outroFade) {
                            const packaged = path.join(dir, "packaged.mp4");
                            const totalDur = await probeDuration(output);
                            const vfParts: string[] = [];
                            const afParts: string[] = [];
                            if (letterbox) {
                                vfParts.push("drawbox=x=0:y=0:w=iw:h=ih*0.11:color=black:t=fill");
                                vfParts.push("drawbox=x=0:y=ih*0.89:w=iw:h=ih*0.11:color=black:t=fill");
                            }
                            if (outroFade && totalDur > 1.2) {
                                const fadeDur = Math.min(1.0, totalDur * 0.2);
                                const fadeStart = Math.max(0, totalDur - fadeDur).toFixed(2);
                                vfParts.push(`fade=t=out:st=${fadeStart}:d=${fadeDur.toFixed(2)}`);
                                afParts.push(`afade=t=out:st=${fadeStart}:d=${fadeDur.toFixed(2)}`);
                            }
                            if (vfParts.length || afParts.length) {
                                const willBurnSubtitles = field("burnSubtitles") === "1";
                                const args = ["-y", "-loglevel", "error", "-i", output];
                                if (vfParts.length) {
                                    args.push(
                                        "-vf", vfParts.join(","),
                                        ...(willBurnSubtitles
                                            ? ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p"]
                                            : ["-c:v", "libx264", "-preset", "medium", "-crf", "16", "-profile:v", "high", "-pix_fmt", "yuv420p"]),
                                    );
                                } else {
                                    args.push("-c:v", "copy");
                                }
                                if (afParts.length) args.push("-af", afParts.join(","), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2");
                                else args.push("-c:a", "copy");
                                args.push("-movflags", "+faststart", packaged);
                                await runFfmpeg(FFMPEG, args, { maxBuffer: 1024 * 1024 * 16 });
                                output = packaged;
                            }
                        }

                        // 导出时同时烧字幕：省掉"出成片再点一次加字幕"的第二遍编码；
                        // 若有 AI 配音精准时间轴则零错字直烧，否则只对混入 BGM 之前的纯净人声轨做识别；
                        // 若用户机器未装本地 ASR 模型，优雅跳过字幕并正常交付成片，绝不让整条合成失败。
                        if (field("burnSubtitles") === "1") {
                            let exactCues: Array<{ start: number; end: number; text: string }> | undefined;
                            const rawCues = field("subtitleCues");
                            if (rawCues) {
                                try {
                                    const parsed = JSON.parse(rawCues);
                                    if (Array.isArray(parsed) && parsed.length) exactCues = parsed;
                                } catch {
                                    exactCues = undefined;
                                }
                            }
                            try {
                                const burned = path.join(dir, "burned.mp4");
                                const lines = await burnSubtitles(dir, output, burned, {
                                    style: field("subtitleStyle") || "outline",
                                    cues: exactCues,
                                    timeOffset: introOffsetSec,
                                    audioSource: preBgmOutput,
                                });
                                if (lines) {
                                    output = burned;
                                    res.setHeader("X-Subtitle-Lines", String(lines));
                                } else {
                                    res.setHeader("X-Subtitle-Lines", "0");
                                }
                            } catch (subErr) {
                                console.warn("[local-stitch] 烧字幕已跳过（不影响成片交付）:", subErr instanceof Error ? subErr.message : String(subErr));
                                res.setHeader("X-Subtitle-Lines", "0");
                            }
                        }

                        const [data, outSize] = await Promise.all([readFile(output), probeSize(output)]);
                        sendVideo(data, outSize);
                    } catch (error) {
                        res.statusCode = 500;
                        res.setHeader("Content-Type", "application/json; charset=utf-8");
                        res.end(JSON.stringify({ error: error instanceof Error ? error.message : "拼接失败" }));
                    } finally {
                        void rm(dir, { recursive: true, force: true });
                    }
                })();
            });
        },
    };
}
