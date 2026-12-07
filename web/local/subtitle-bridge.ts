/**
 * 本地「加字幕」：视频 → 离线识别 → SRT → 烧进画面。
 *
 * 全离线：vosk 小模型（data/asr）+ 本机 ffmpeg（libass 烧字幕），不花额度、不上传云端。
 * 只做一件事：把话说清楚的那几句压在画面下方，样式固定成短视频常见的样子。
 */
import { execFile, spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

import { parseMultipart } from "./multipart-video";
import { dataPath, FFMPEG, PYTHON } from "./runtime-paths";

const run = promisify(execFile);

/** execFile 失败时把 stderr 带出来，否则只能看到一句 "Command failed"。 */
async function runWithDetail(file: string, args: string[], options: Record<string, unknown> = {}) {
    try {
        return await run(file, args, options);
    } catch (error) {
        const err = error as { stderr?: string; stdout?: string; code?: number | string; signal?: string; message?: string };
        const detail = [err.stderr, err.stdout].map((item) => (item || "").trim()).filter(Boolean).join(" | ");
        const plain = (err.stderr || "").trim() ? `${detail}（退出码 ${err.code ?? "?"}）` : `无输出，退出码 ${err.code ?? "?"}，信号 ${err.signal || "-"}，命令：${err.message || ""}`;
        throw new Error(plain);
    }
}
const MODEL = () => dataPath("asr", "vosk-model-small-cn-0.22");
/** 优先用系统里带 libass 的完整版 ffmpeg；video-tools 里那个 essentials 版偶尔在服务里起不来。 */
const SUBTITLE_FFMPEG = (() => {
    const candidates = [process.env.CANVAS_FFMPEG_SUBTITLE, "C:/Users/" + (process.env.USERNAME || "") + "/AppData/Local/Microsoft/WinGet/Links/ffmpeg.exe", FFMPEG];
    const existing = candidates.find((item) => item && existsSync(item));
    return existing || FFMPEG;
})();
/**
 * libass 在 Windows 上默认找不到中文字体，烧出来全是问号方块。
 * 做法：把系统里的中文字体复制进临时目录，再用 fontsdir 指过去。
 */
const FONT_CANDIDATES: Array<{ file: string; family: string }> = [
    { file: "C:/Windows/Fonts/msyh.ttc", family: "Microsoft YaHei" },
    { file: "C:/Windows/Fonts/msyhbd.ttc", family: "Microsoft YaHei" },
    { file: "C:/Windows/Fonts/simhei.ttf", family: "SimHei" },
    { file: "C:/Windows/Fonts/simsun.ttc", family: "SimSun" },
];

async function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

/** 跑 ASR，返回 SRT 文本。 */
async function transcribe(wav: string, maxChars: number, script: string) {
    return await new Promise<string>((resolve, reject) => {
        const child = spawn(PYTHON, [script, MODEL(), wav, String(maxChars)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let err = "";
        child.stdout.on("data", (chunk) => { out += String(chunk); });
        child.stderr.on("data", (chunk) => { err += String(chunk).slice(-4000); });
        const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, 180_000);
        child.once("error", (error) => { clearTimeout(timer); reject(error); });
        child.once("close", (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(out.trim());
            else reject(new Error(err.trim() || `语音识别退出码 ${code}`));
        });
    });
}

export function subtitleBridge(): Plugin {
    return {
        name: "local-subtitle-bridge",
        configureServer(server) {
            const script = path.join(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"), "asr_srt.py");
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
                        if (!existsSync(MODEL())) throw new Error("本地语音模型还没安装：运行 tools\\setup-asr.ps1 后重试");
                        const body = await readBody(req);
                        const parts = parseMultipart(body, String(req.headers["content-type"] || ""));
                        const video = parts.find((part) => part.filename && /\.(mp4|mov|webm|m4v)$/i.test(part.filename));
                        const field = (name: string) => parts.find((part) => part.name === name && !part.filename)?.data.toString("utf8") ?? "";
                        if (!video) throw new Error("没有收到视频文件");
                        const fontSize = Number(field("fontSize")) || 20;
                        const marginV = Number(field("marginV")) || 48;
                        const maxChars = Number(field("maxChars")) || 14;

                        const input = path.join(dir, "in.mp4");
                        await writeFile(input, video.data);
                        if (video.data.byteLength < 1024) throw new Error(`收到的视频只有 ${video.data.byteLength} 字节，上传可能失败`);
                        const wav = path.join(dir, "audio.wav");
                        await runWithDetail(SUBTITLE_FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { maxBuffer: 1024 * 1024 * 8 });

                        const srt = await transcribe(wav, maxChars, script);
                        if (!srt.trim()) throw new Error("没有识别到说话内容（可能是纯音乐或无人声）");
                        await writeFile(path.join(dir, "sub.srt"), srt, "utf8");

                        const font = FONT_CANDIDATES.find((item) => existsSync(item.file));
                        let fontDir = "";
                        if (font) {
                            fontDir = "fonts";
                            await mkdir(path.join(dir, fontDir), { recursive: true });
                            try { await copyFile(font.file, path.join(dir, fontDir, path.basename(font.file))); } catch { fontDir = ""; }
                        }
                        const style = `FontName=${font?.family || "Microsoft YaHei"},FontSize=${fontSize},PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=${marginV},Bold=1`;
                        const output = path.join(dir, "out.mp4");
                        // cwd 设在临时目录、用相对文件名，绕开 Windows 盘符冒号在 subtitles 滤镜里的转义坑
                        await runWithDetail(SUBTITLE_FFMPEG, ["-y", "-loglevel", "error", "-i", "in.mp4", "-vf", (fontDir ? `subtitles=sub.srt:fontsdir=${fontDir}:force_style='${style}'` : `subtitles=sub.srt:force_style='${style}'`), "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", "out.mp4"], { cwd: dir, maxBuffer: 1024 * 1024 * 8 });

                        const data = await readFile(output);
                        res.statusCode = 200;
                        res.setHeader("Content-Type", "video/mp4");
                        res.setHeader("Content-Length", String(data.byteLength));
                        res.setHeader("X-Subtitle-Lines", String(srt.split("\n\n").length));
                        res.end(data);
                    } catch (error) {
                        failed = true;
                        res.statusCode = 500;
                        res.setHeader("Content-Type", "application/json; charset=utf-8");
                        res.end(JSON.stringify({ error: `${error instanceof Error ? error.message : "加字幕失败"} [dir=${dir}]` }));
                    } finally {
                        if (!failed) void rm(dir, { recursive: true, force: true });
                    }
                })();
            });
        },
    };
}
