/**
 * 把字幕烧到视频上（离线）。给「加字幕」和「时间线导出时同时烧字幕」共用。
 *
 * 关键实现约定（都是踩过坑换来的）：
 *  - 不用 libass 的 subtitles 滤镜（Windows 找不到中文字体、盘符冒号转义坑）
 *  - 每行一个 drawtext，文本写进文件；**文本文件里不能有换行**（会被当字形画出方块）
 *  - 字体复制成相对文件名 fonts/cjk.ttc，drawtext 只认文件不查系统字体库
 *  - python 输出必须强制 utf-8，否则 GBK 被当 UTF-8 解成替换符
 */
import { spawn } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

import { runFfmpeg } from "./ffmpeg-run";
import { dataPath, FFMPEG, FFPROBE, PYTHON } from "./runtime-paths";
import { parseSrt, splitCue, wrapText, type Cue } from "./subtitle-text";

const MODEL = () => dataPath("asr", "vosk-model-small-cn-0.22");

export const SUBTITLE_STYLES: Record<string, { font: "bold" | "regular"; color: string; border: number; box: boolean; size: number; margin: number }> = {
    outline: { font: "bold", color: "white", border: 0.1, box: false, size: 0.036, margin: 0.07 },
    bar: { font: "bold", color: "white", border: 0, box: true, size: 0.034, margin: 0.065 },
    punch: { font: "bold", color: "white", border: 0.12, box: false, size: 0.046, margin: 0.075 },
    yellow: { font: "bold", color: "#FFE23D", border: 0.1, box: false, size: 0.038, margin: 0.07 },
    minimal: { font: "regular", color: "white", border: 0.05, box: false, size: 0.03, margin: 0.06 },
};

const FONT_BOLD = ["C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf"];
const FONT_REGULAR = ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc", "C:/Windows/Fonts/simhei.ttf"];

/** 优先用系统里的完整版 ffmpeg；video-tools 里那个 essentials 版偶尔在服务里起不来。 */
export const SUBTITLE_FFMPEG = (() => {
    const winget = `${process.env.LOCALAPPDATA || "C:/Users/" + (process.env.USERNAME || "")}/Microsoft/WinGet/Links/ffmpeg.exe`;
    const candidates = [process.env.CANVAS_FFMPEG_SUBTITLE, winget, FFMPEG];
    return candidates.find((item) => item && existsSync(item)) || FFMPEG;
})();

async function transcribe(wav: string, maxChars: number) {
    const script = path.join(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1"), "asr_srt.py");
    if (!existsSync(MODEL())) throw new Error("本地语音模型还没安装：运行 tools\\setup-asr.ps1 后重试");
    return await new Promise<string>((resolve, reject) => {
        const child = spawn(PYTHON, [script, MODEL(), wav, String(maxChars)], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
        const outChunks: Buffer[] = [];
        let err = "";
        child.stdout.on("data", (chunk: Buffer) => outChunks.push(Buffer.from(chunk)));
        child.stderr.on("data", (chunk) => {
            err += String(chunk).slice(-4000);
        });
        const timer = setTimeout(() => {
            try {
                child.kill();
            } catch {
                /* ignore */
            }
        }, 300_000);
        child.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.once("close", (code) => {
            clearTimeout(timer);
            if (code !== 0) {
                reject(new Error(err.trim() || `语音识别退出码 ${code}`));
                return;
            }
            const raw = Buffer.concat(outChunks);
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
        });
    });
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

export type BurnOptions = { maxChars?: number; style?: string };

/**
 * 识别 + 烧录。input/output 都在 dir 里或绝对路径，工作文件也写进 dir。
 * 返回识别出的分段数（0 表示没识别到人声）。
 */
export async function burnSubtitles(dir: string, input: string, output: string, options: BurnOptions = {}): Promise<number> {
    const maxChars = options.maxChars ?? 14;
    const styleKey = SUBTITLE_STYLES[options.style || ""] ? (options.style as string) : "outline";
    const style = SUBTITLE_STYLES[styleKey];

    const wav = path.join(dir, `sub-audio-${Date.now()}.wav`);
    await runFfmpeg(SUBTITLE_FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);

    const srt = await transcribe(wav, maxChars);
    if (!srt.trim()) return 0;
    const cues = parseSrt(srt);
    if (!cues.length) return 0;

    const fontPath = (style.font === "bold" ? FONT_BOLD : FONT_REGULAR).find((item) => existsSync(item)) || FONT_BOLD.find((item) => existsSync(item));
    if (!fontPath) throw new Error("系统里找不到中文字体（msyh / simhei / simsun）");
    await mkdir(path.join(dir, "fonts"), { recursive: true });
    await copyFile(fontPath, path.join(dir, "fonts", "cjk.ttc"));

    const { width, height } = await probeSize(input);
    const segments: Cue[] = cues.flatMap((cue) => splitCue(cue, maxChars));
    const wrapped = segments.map((cue) => wrapText(cue.text, maxChars));
    const longest = Math.max(...wrapped.map((lines) => Math.max(...lines.map((line) => line.length))), 1);
    const fontSize = Math.max(20, Math.min(84, Math.round(Math.min(height * style.size, (width * 0.84) / (longest * 1.12)))));
    const border = style.box ? 0 : Math.max(1, Math.round(fontSize * style.border));
    const margin = Math.round(height * style.margin);
    const lineHeight = Math.round(fontSize * 1.28);

    const filters: string[] = [];
    for (let index = 0; index < segments.length; index += 1) {
        const lines = wrapped[index];
        const from = segments[index].start.toFixed(3);
        const to = segments[index].end.toFixed(3);
        if (style.box) {
            const barHeight = lines.length * lineHeight + Math.round(fontSize * 0.7);
            const barY = Math.max(0, height - margin - lines.length * lineHeight - Math.round(fontSize * 0.35));
            filters.push(`drawbox=x=0:y=${barY}:w=iw:h=${barHeight}:color=black@0.45:t=fill:enable='between(t,${from},${to})'`);
        }
        for (let line = 0; line < lines.length; line += 1) {
            const name = `cue-${index}-${line}.txt`;
            await writeFile(path.join(dir, name), lines[line], "utf8");
            const y = `h-text_h-${margin + (lines.length - line - 1) * lineHeight}`;
            filters.push(
                `drawtext=fontfile=fonts/cjk.ttc:textfile=${name}:expansion=none:x=(w-text_w)/2:y=${y}:fontsize=${fontSize}:fontcolor=${style.color}${border ? `:borderw=${border}:bordercolor=black@0.9` : ""}:enable='between(t,${from},${to})'`,
            );
        }
    }

    await runFfmpeg(
        SUBTITLE_FFMPEG,
        ["-y", "-loglevel", "error", "-i", path.basename(input), "-vf", filters.join(","), "-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", path.basename(output)],
        { cwd: dir },
    );
    return segments.length;
}
