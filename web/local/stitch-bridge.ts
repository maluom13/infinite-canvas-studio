/**
 * 本地成片桥接：把画布上选中的几段视频拼成一条能发的片子。
 *
 * 为什么放在本地服务里做：浏览器跑不了 ffmpeg（ffmpeg.wasm 几十 MB 且慢），
 * 而本机已有 8.x 的 ffmpeg。这里只做四件事，全是 ffmpeg 的常规活：
 *   1. 每段先归一（画幅/帧率/像素比/SAR 一致，没音轨的补静音），否则 concat 会失败
 *   2. 按选中顺序拼接
 *   3. 可选：竖屏 9:16 居中裁切、响度归一到 -14 LUFS（平台交付常见参数）
 *   4. 直接回 mp4，前端存成新的视频节点
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

import { runFfmpeg } from "./ffmpeg-run";
import { parseMultipart } from "./multipart-video";

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const MAX_INPUTS = 12;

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

/** 把一段归一成 720x1280@24（或保留原比例），统一 aac，方便 concat 直接 copy。 */
type Trim = { start?: number; end?: number };

async function normalize(input: string, output: string, vertical: boolean, trim: Trim = {}) {
    const cut: string[] = [];
    if (typeof trim.start === "number" && trim.start > 0) cut.push("-ss", String(trim.start));
    const duration = typeof trim.end === "number" && typeof trim.start === "number" ? Math.max(0.2, trim.end - trim.start) : typeof trim.end === "number" ? trim.end : null;
    if (duration) cut.push("-t", String(duration));
    const withAudio = await hasAudio(input);
    const vf = vertical
        ? "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,fps=24"
        : "scale=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1,fps=24";
    const args = ["-y", "-loglevel", "error", ...cut, "-i", input];
    if (!withAudio) args.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000");
    args.push("-map", "0:v:0", "-map", withAudio ? "0:a:0" : "1:a:0", "-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2", "-shortest", output);
    await runFfmpeg(FFMPEG, args, { maxBuffer: 1024 * 1024 * 8 });
}

export function stitchBridge(): Plugin {
    return {
        name: "local-stitch-bridge",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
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

                        const vertical = field("ratio") === "9:16";
                        // 时间线里每段的入点/出点（秒），和上传顺序一一对应
                        let trims: Trim[] = [];
                        try {
                            const raw = field("trims");
                            if (raw) trims = JSON.parse(raw) as Trim[];
                        } catch {
                            trims = [];
                        }
                        const loudness = field("loudness") === "1";
                        const normalized: string[] = [];
                        for (let index = 0; index < clips.length; index += 1) {
                            const source = path.join(dir, `in-${index}${path.extname(clips[index].filename) || ".mp4"}`);
                            await writeFile(source, clips[index].data);
                            const target = path.join(dir, `seg-${String(index).padStart(3, "0")}.mp4`);
                            await normalize(source, target, vertical, trims[index] || {});
                            normalized.push(target);
                        }

                        const listFile = path.join(dir, "list.txt");
                        await writeFile(listFile, normalized.map((file) => `file '${file.replace(/\\/g, "/")}'`).join("\n"), "utf8");
                        const joined = path.join(dir, "joined.mp4");
                        const fadeSeconds = Math.max(0, Math.min(1.2, Number(field("transition")) || 0));
                        const durations = fadeSeconds ? await Promise.all(normalized.map((file) => probeDuration(file))) : [];
                        const canFade = fadeSeconds > 0 && normalized.length > 1 && durations.every((item) => item > fadeSeconds * 2);

                        if (canFade) {
                            // 转场：xfade 逐段接，音轨 acrossfade；offset 按累计时长减掉已重叠的部分
                            const inputs = normalized.flatMap((file) => ["-i", file]);
                            const parts: string[] = [];
                            let offset = durations[0] - fadeSeconds;
                            let videoLabel = "0:v";
                            let audioLabel = "0:a";
                            for (let index = 1; index < normalized.length; index += 1) {
                                const nextVideo = `v${index}`;
                                const nextAudio = `a${index}`;
                                parts.push(`[${videoLabel}][${index}:v]xfade=transition=fade:duration=${fadeSeconds.toFixed(2)}:offset=${offset.toFixed(3)}[${nextVideo}]`);
                                parts.push(`[${audioLabel}][${index}:a]acrossfade=d=${fadeSeconds.toFixed(2)}:c1=tri:c2=tri[${nextAudio}]`);
                                videoLabel = nextVideo;
                                audioLabel = nextAudio;
                                offset += durations[index] - fadeSeconds;
                            }
                            await runFfmpeg(
                                FFMPEG,
                                ["-y", "-loglevel", "error", ...inputs, "-filter_complex", parts.join(";"), "-map", `[${videoLabel}]`, "-map", `[${audioLabel}]`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", joined],
                                { maxBuffer: 1024 * 1024 * 16 },
                            );
                        } else {
                            await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", joined], { maxBuffer: 1024 * 1024 * 8 });
                        }

                        let output = joined;
                        if (loudness) {
                            output = path.join(dir, "final.mp4");
                            // 两遍 loudnorm 更准，但一遍够用：目标整合响度 -14 LUFS、真峰值 -1 dBTP
                            await runFfmpeg(FFMPEG, ["-y", "-loglevel", "error", "-i", joined, "-af", "loudnorm=I=-14:TP=-1:LRA=11", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", output], { maxBuffer: 1024 * 1024 * 8 });
                        }

                        const data = await readFile(output);
                        res.statusCode = 200;
                        res.setHeader("Content-Type", "video/mp4");
                        res.setHeader("Content-Length", String(data.byteLength));
                        res.setHeader("X-Clip-Count", String(clips.length));
                        res.end(data);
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
