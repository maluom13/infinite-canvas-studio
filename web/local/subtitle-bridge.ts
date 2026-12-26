/**
 * 本地「加字幕」接口：收视频 + 画幅 + 样式 → 返回烧好字幕的视频。
 * 识别与烧录的细节都在 subtitle-render.ts，这里只做 HTTP、画幅缩放和响应头。
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";

import { runFfmpeg } from "./ffmpeg-run";
import { parseMultipart } from "./multipart-video";
import { SUBTITLE_FFMPEG, burnSubtitles } from "./subtitle-render";
import type { Cue } from "./subtitle-text";
import { FFPROBE } from "./runtime-paths";

async function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

async function probeSize(video: string) {
    try {
        const { stdout } = await runFfmpeg(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", video]);
        const [width, height] = String(stdout).trim().split(",").map((item) => Number(item));
        return { width: Number.isFinite(width) && width > 0 ? width : 720, height: Number.isFinite(height) && height > 0 ? height : 1280 };
    } catch {
        return { width: 720, height: 1280 };
    }
}

export function subtitleBridge(): Plugin {
    return {
        name: "local-subtitle-bridge",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                if (url.pathname !== "/local-subtitle") return next();
                if (req.method !== "POST") {
                    res.statusCode = 405;
                    res.end();
                    return;
                }
                void (async () => {
                    const dir = await mkdtemp(path.join(os.tmpdir(), "canvas-subtitle-"));
                    let failed = false;
                    try {
                        const body = await readBody(req);
                        const parts = parseMultipart(body, String(req.headers["content-type"] || ""));
                        const video = parts.find((part) => part.filename && /\.(mp4|mov|webm|m4v)$/i.test(part.filename));
                        const field = (name: string) => parts.find((part) => part.name === name && !part.filename)?.data.toString("utf8") ?? "";
                        if (!video) throw new Error("没有收到视频文件");
                        const maxChars = Number(field("maxChars")) || 14;
                        const rawAppearance = field("appearance");
                        const appearance = rawAppearance ? JSON.parse(rawAppearance) : undefined;
                        if (rawAppearance && (!appearance || typeof appearance !== "object" || Array.isArray(appearance))) throw new Error("字幕样式设置无效");

                        const input = path.join(dir, "in.mp4");
                        await writeFile(input, video.data);

                        // 画幅：横的保宽、竖的保高，偶数对齐，不放大
                        const ratioKey = field("ratio") || "keep";
                        const ratioValue = ratioKey === "9:16" ? 9 / 16 : ratioKey === "1:1" ? 1 : ratioKey === "16:9" ? 16 / 9 : 0;
                        const source = await probeSize(input);
                        const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
                        let width = source.width - (source.width % 2);
                        let height = source.height - (source.height % 2);
                        let working = input;
                        if (ratioValue) {
                            width = ratioValue >= 1 ? even(source.width) : even((source.height - (source.height % 2)) * ratioValue);
                            height = ratioValue >= 1 ? even(width / ratioValue) : even(source.height);
                            working = path.join(dir, "scaled.mp4");
                            await runFfmpeg(
                                SUBTITLE_FFMPEG,
                                ["-y", "-loglevel", "error", "-i", input, "-vf", `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "copy", working],
                                { maxBuffer: 1024 * 1024 * 16 },
                            );
                        }

                        const output = path.join(dir, "out.mp4");
                        const rawCues = field("cues");
                        const cues: Cue[] | undefined = rawCues ? JSON.parse(rawCues) : undefined;
                        if (rawCues && (!Array.isArray(cues) || !cues.length || cues.some((cue) => !cue || typeof cue.text !== "string" || !cue.text.trim() || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < 0 || cue.end <= cue.start || (cue.secondaryText !== undefined && (typeof cue.secondaryText !== "string" || !cue.secondaryText.trim()))))) {
                            throw new Error("字幕时间轴无效");
                        }
                        const lines = await burnSubtitles(dir, working, output, { maxChars, style: field("style"), cues, pace: field("pace") === "whole" ? "whole" : "short", appearance });
                        if (!lines) throw new Error("没有识别到说话内容（可能是纯音乐或无人声）");

                        const data = await readFile(output);
                        res.statusCode = 200;
                        res.setHeader("Content-Type", "video/mp4");
                        res.setHeader("Content-Length", String(data.byteLength));
                        res.setHeader("X-Subtitle-Lines", String(lines));
                        res.setHeader("X-Subtitle-Style", field("style") || "outline");
                        res.setHeader("X-Video-Width", String(width));
                        res.setHeader("X-Video-Height", String(height));
                        res.setHeader("Access-Control-Expose-Headers", "X-Subtitle-Lines, X-Subtitle-Style, X-Video-Width, X-Video-Height");
                        res.end(data);
                    } catch (error) {
                        failed = true;
                        res.statusCode = 500;
                        res.setHeader("Content-Type", "application/json; charset=utf-8");
                        res.end(JSON.stringify({ error: error instanceof Error ? error.message : "加字幕失败" }));
                    } finally {
                        if (!failed) void rm(dir, { recursive: true, force: true });
                    }
                })();
            });
        },
    };
}
