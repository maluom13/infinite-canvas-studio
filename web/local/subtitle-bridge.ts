/**
 * 本地「加字幕」：视频 → 离线识别 → 带时间轴的句子 → 直接画在画面上。
 *
 * 为什么不用 libass（`subtitles` 滤镜）：
 *   Windows 上 libass 找不到中文字体，烧出来全是问号方块；指定 fontsdir 时，
 *   绝对路径的盘符冒号还要转义，而走命令行兜底时反斜杠会被吃掉。
 *   试过三种写法都不稳，所以改成 `drawtext`：字体用**相对文件名**、文案用**文本文件**，
 *   完全没有冒号转义和 text 转义的问题，同一条命令在服务和命令行里表现一致。
 *
 * 全离线：vosk 小模型（data/asr）+ 本机 ffmpeg，不花额度、不上传云端。
 */
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plugin } from "vite";

import { runFfmpeg } from "./ffmpeg-run";
import { parseMultipart } from "./multipart-video";
import { dataPath, FFMPEG, FFPROBE, PYTHON } from "./runtime-paths";

const MODEL = () => dataPath("asr", "vosk-model-small-cn-0.22");
/** 优先用系统里的完整版 ffmpeg；video-tools 里那个 essentials 版偶尔在服务里起不来。 */
const SUBTITLE_FFMPEG = (() => {
    const winget = `${process.env.LOCALAPPDATA || "C:/Users/" + (process.env.USERNAME || "")}/Microsoft/WinGet/Links/ffmpeg.exe`;
    const candidates = [process.env.CANVAS_FFMPEG_SUBTITLE, winget, FFMPEG];
    return candidates.find((item) => item && existsSync(item)) || FFMPEG;
})();
/** 字幕样式预设：只改"看起来怎么样"，不改分句与时间轴 */
const SUBTITLE_STYLES: Record<string, { font: "bold" | "regular"; color: string; border: number; box: boolean; size: number; margin: number }> = {
    outline: { font: "bold", color: "white", border: 0.1, box: false, size: 0.036, margin: 0.07 },
    bar: { font: "bold", color: "white", border: 0, box: true, size: 0.034, margin: 0.065 },
    punch: { font: "bold", color: "white", border: 0.12, box: false, size: 0.046, margin: 0.075 },
    yellow: { font: "bold", color: "#FFE23D", border: 0.1, box: false, size: 0.038, margin: 0.07 },
    minimal: { font: "regular", color: "white", border: 0.05, box: false, size: 0.03, margin: 0.06 },
};

/** 中文字体候选：msyhbd（粗）→ msyh（常规）→ simhei */
const FONT_BOLD = ["C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf"];
const FONT_REGULAR = ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc", "C:/Windows/Fonts/simhei.ttf"];

type Cue = { start: number; end: number; text: string };

async function readBody(req: import("node:http").IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
}

/** 跑 ASR，返回 SRT 文本。 */
async function transcribe(wav: string, maxChars: number, script: string) {
    return await new Promise<string>((resolve, reject) => {
        // Windows 上 python 输出到管道默认走 GBK，Node 按 UTF-8 解就成了替换符（画面上的方块）。
        // 强制 utf-8 输出，比事后猜编码靠谱。
        const child = spawn(PYTHON, [script, MODEL(), wav, String(maxChars)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
        // 必须按 Buffer 收集后再统一解码：逐块 String(chunk) 会把跨块的中文字符截断成乱码，
        // 乱码再写进文本文件，drawtext 就只能显示方块。
        const outChunks: Buffer[] = [];
        let err = "";
        child.stdout.on("data", (chunk: Buffer) => outChunks.push(Buffer.from(chunk)));
        child.stderr.on("data", (chunk) => { err += String(chunk).slice(-4000); });
        const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, 180_000);
        child.once("error", (error) => { clearTimeout(timer); reject(error); });
        child.once("close", (code) => {
            clearTimeout(timer);
            if (code === 0) {
                const raw = Buffer.concat(outChunks);
                // 双保险：脚本里虽然强制了 utf-8，但不同 python 版本/环境的 stdout 编码不一定听话。
                // 先按 utf-8 解，出现替换符就试 GBK；都不行就把替换符剔掉，宁可少一个字也不要显示方块。
                let text = raw.toString("utf8");
                if (text.includes("\uFFFD")) {
                    try {
                        const alt = new TextDecoder("gbk").decode(raw);
                        if (alt && !alt.includes("\uFFFD")) text = alt;
                    } catch {
                        // 没有 gbk 解码器就算了
                    }
                }
                resolve(text.replace(/\uFFFD/g, "").trim());
            }
            else reject(new Error(err.trim() || `语音识别退出码 ${code}`));
        });
    });
}

/** 按字数折行：先均分，再尽量落在标点上，避免出现"最后一行只剩一个字" */
function wrapText(text: string, maxChars: number): string[] {
    const clean = text.replace(/\s+/g, "");
    if (clean.length <= maxChars) return [clean];
    const lines = Math.ceil(clean.length / maxChars);
    const per = Math.ceil(clean.length / lines);
    const result: string[] = [];
    let rest = clean;
    while (rest.length > per) {
        const window = rest.slice(0, per + 2);
        const cut = Math.max(window.lastIndexOf("，"), window.lastIndexOf("。"), window.lastIndexOf("、"), window.lastIndexOf("？"), window.lastIndexOf("！"), window.lastIndexOf(" "));
        const at = cut > per - 3 ? cut + 1 : per;
        result.push(rest.slice(0, at));
        rest = rest.slice(at);
    }
    if (rest) result.push(rest);
    return result;
}

/**
 * 只保留字体一定有字形的字符：ASCII 可见字符、CJK 汉字、CJK 标点、全角符号。
 * vosk 偶尔会吐出一个字体里没有的码位（画面上就是一个空方块），这里直接剔掉。
 */
function sanitizeText(text: string): string {
    return text
        .replace(/[\uFFFD\u200B-\u200F\u2028\u2029\uFEFF]/g, "")
        .replace(/[^\u0020-\u007E\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF\u2010-\u201F\u00B7]/g, "");
}

/**
 * 把一句拆成更短的"分段"：短视频字幕是一小段一小段冒出来的，不能整句杵 20 秒。
 * 先按标点切，再按字数切；时间按字数比例分配，段间留 60ms 空隙。
 */
function splitCue(cue: Cue, maxChars: number): Cue[] {
    const parts = cue.text.split(/(?<=[，。？！、；：,?!;:])/).map((item) => item.trim()).filter(Boolean);
    const pieces = parts.length > 1 ? parts : [cue.text];
    const out: Cue[] = [];
    let cursor = cue.start;
    const total = cue.text.length || 1;
    const span = Math.max(0.3, cue.end - cue.start);
    for (const piece of pieces) {
        const share = (piece.length / total) * span;
        out.push({ start: cursor, end: Math.min(cue.end, cursor + share), text: piece });
        cursor += share;
    }
    // 单段太长再按字数切，时间继续按比例分
    return out.flatMap((segment) => {
        if (segment.text.length <= maxChars) return [segment];
        // 均分而不是硬切：15 个字按 14 切会剩一个"觉"单独成段，很难看
        const lines = wrapText(segment.text, maxChars);
        const duration = segment.end - segment.start;
        return lines.map((line, index) => ({
            start: segment.start + (duration * index) / lines.length,
            end: segment.start + (duration * (index + 1)) / lines.length,
            text: line,
        }));
    }).map((segment) => ({ ...segment, end: Math.max(segment.start + 0.35, segment.end - 0.06) }));
}

const toSeconds = (stamp: string) => {
    const [h, m, rest] = stamp.split(":");
    const seconds = Number(rest.replace(",", "."));
    return Number(h) * 3600 + Number(m) * 60 + seconds;
};

/** 解析我们自己的 SRT（格式固定）。 */
function parseSrt(text: string): Cue[] {
    const cues: Cue[] = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
        const lines = block.split(/\r?\n/).filter(Boolean);
        if (lines.length < 2) continue;
        const timeLine = lines.find((line) => line.includes("-->"));
        if (!timeLine) continue;
        const [from, to] = timeLine.split("-->").map((item) => item.trim());
        const body = sanitizeText(lines.slice(lines.indexOf(timeLine) + 1).join(" ").trim());
        if (!body) continue;
        cues.push({ start: toSeconds(from), end: toSeconds(to), text: body });
    }
    return cues;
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
                        const maxChars = Number(field("maxChars")) || 14;


                        const input = path.join(dir, "in.mp4");
                        await writeFile(input, video.data);
                        const wav = path.join(dir, "audio.wav");
                        await runFfmpeg(SUBTITLE_FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);

                        const srt = await transcribe(wav, maxChars, script);
                        if (!srt.trim()) throw new Error("没有识别到说话内容（可能是纯音乐或无人声）");
                        const cues = parseSrt(srt);
                        if (!cues.length) throw new Error("识别结果里没有可用的句子");

                        // 样式预设
                        const styleKey = SUBTITLE_STYLES[field("style")] ? field("style") : "outline";
                        const style = SUBTITLE_STYLES[styleKey];
                        // 字体：复制成相对文件名，drawtext 只认文件，不查系统字体库
                        const fontPath = (style.font === "bold" ? FONT_BOLD : FONT_REGULAR).find((item) => existsSync(item)) || FONT_BOLD.find((item) => existsSync(item));
                        if (!fontPath) throw new Error("系统里找不到中文字体（msyh / simhei / simsun）");
                        await mkdir(path.join(dir, "fonts"), { recursive: true });
                        await copyFile(fontPath, path.join(dir, "fonts", "cjk.ttc"));
                        const fontFile = "fonts/cjk.ttc";

                        const source = await probeSize(input);
                        const ratioKey = field("ratio") || "keep";
                        const ratioValue = ratioKey === "9:16" ? 9 / 16 : ratioKey === "1:1" ? 1 : ratioKey === "16:9" ? 16 / 9 : 0;
                        // 原比例就把源尺寸原样用；选了比例就按"保持高度、宽度按比例"来，偶数对齐
                        // 和成片拼接同一套规则：横的保宽、竖的保高，不放大画面
                        const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
                        const targetH = ratioValue && ratioValue >= 1 ? even((source.width - (source.width % 2)) / ratioValue) : source.height - (source.height % 2);
                        const targetW = ratioValue ? (ratioValue >= 1 ? source.width - (source.width % 2) : even(targetH * ratioValue)) : source.width - (source.width % 2);
                        const width = targetW;
                        const height = targetH;
                        const scaleFilter = ratioValue ? `scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},setsar=1,` : "";
                        // 先把每句按 maxChars 折成多行：中文按字宽 ≈ 1em 估算，超出画面就会像之前那样被裁掉
                        const segments = cues.flatMap((cue) => splitCue(cue, maxChars));
                        const wrapped = segments.map((cue) => wrapText(cue.text, maxChars));
                        const longest = Math.max(...wrapped.map((lines) => Math.max(...lines.map((line) => line.length))), 1);
                        const baseFont = height * style.size;
                        const widthFit = (width * 0.84) / (longest * 1.12); // 中文字宽约为字号 1.1 倍，留边
                        const fontSize = Math.max(20, Math.min(84, Math.round(Math.min(baseFont, widthFit))));
                        const border = style.box ? 0 : Math.max(1, Math.round(fontSize * style.border));
                        const margin = Math.round(height * style.margin);

                        // 每句、每行各一个 drawtext：文本文件里**不能带换行**，
                        // 这个 ffmpeg 版本会把 \n 也当字形画成一个空方块。
                        // 多行就靠 y 偏移排，比复杂的排版参数稳。
                        const lineHeight = Math.round(fontSize * 1.28);
                        const filters: string[] = [];
                        for (let index = 0; index < segments.length; index += 1) {
                            const lines = wrapped[index];
                            if (style.box) {
                                // 底部半透明底条：整条通栏，文字压在条上
                                const barHeight = lines.length * lineHeight + Math.round(fontSize * 0.7);
                                const barY = Math.max(0, height - margin - lines.length * lineHeight - Math.round(fontSize * 0.35));
                                filters.push(`drawbox=x=0:y=${barY}:w=iw:h=${barHeight}:color=black@0.45:t=fill:enable='between(t,${segments[index].start.toFixed(3)},${segments[index].end.toFixed(3)})'`);
                            }
                            for (let line = 0; line < lines.length; line += 1) {
                                const name = `cue-${index}-${line}.txt`;
                                await writeFile(path.join(dir, name), lines[line], "utf8");
                                const fromBottom = lines.length - line; // 1 = 最下面一行
                                const y = `h-text_h-${margin + (fromBottom - 1) * lineHeight}`;
                                filters.push(
                                    `drawtext=fontfile=${fontFile}:textfile=${name}:expansion=none:x=(w-text_w)/2:y=${y}:fontsize=${fontSize}:fontcolor=${style.color}${border ? `:borderw=${border}:bordercolor=black@0.9` : ""}:enable='between(t,${segments[index].start.toFixed(3)},${segments[index].end.toFixed(3)})'`,
                                );
                            }
                        }

                        await runFfmpeg(
                            SUBTITLE_FFMPEG,
                            ["-y", "-loglevel", "error", "-i", "in.mp4", "-vf", scaleFilter + filters.join(","), "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", "out.mp4"],
                            { cwd: dir },
                        );

                        const data = await readFile(path.join(dir, "out.mp4"));
                        res.statusCode = 200;
                        res.setHeader("Content-Type", "video/mp4");
                        res.setHeader("Content-Length", String(data.byteLength));
                        res.setHeader("X-Subtitle-Lines", String(segments.length));
                        res.setHeader("X-Subtitle-Style", styleKey);
                        res.setHeader("X-Video-Width", String(width));
                        res.setHeader("X-Video-Height", String(height));
                        res.setHeader("Access-Control-Expose-Headers", "X-Subtitle-Lines, X-Video-Width, X-Video-Height");
                        if (field("debug") === "1") { res.setHeader("X-Cue-Text", encodeURIComponent(segments.map((cue) => `${cue.start.toFixed(1)}-${cue.end.toFixed(1)} ${cue.text}`).join(" | "))); }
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
