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
import { parseSrt, splitCue, wrapText, paceTranslatedCue, fitSubtitleLineSize, type Cue } from "./subtitle-text";
import { buildSubtitleAss } from "./subtitle-ass";
import { normalizeSubtitleAppearance, type SubtitleAppearance } from "../src/lib/subtitle-appearance";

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

export type BurnOptions = { maxChars?: number; style?: string; cues?: Cue[]; timeOffset?: number; audioSource?: string; pace?: "short" | "whole"; appearance?: Partial<SubtitleAppearance> };

/** 生成电影感黑幕渐显片头片名卡（带静音立体声音轨，方便与正片无缝拼接）。 */
export async function renderIntroTitleCard(dir: string, rawTitle: string, width: number, height: number, durationSec = 1.8): Promise<string> {
    const title = String(rawTitle || "").replace(/[\r\n]+/g, " ").trim().slice(0, 28);
    if (!title) throw new Error("片头片名不能为空");
    const fontPath = FONT_BOLD.find((item) => existsSync(item)) || FONT_REGULAR.find((item) => existsSync(item));
    if (!fontPath) throw new Error("系统里找不到中文字体（msyh / simhei / simsun）");
    await mkdir(path.join(dir, "fonts"), { recursive: true });
    await copyFile(fontPath, path.join(dir, "fonts", "cjk.ttc"));
    const titleFile = "intro-title.txt";
    await writeFile(path.join(dir, titleFile), title, "utf8");
    const fontSize = Math.max(26, Math.min(72, Math.round(Math.min(height * 0.068, (width * 0.78) / Math.max(title.length * 1.08, 1)))));
    const fadeDur = Math.min(0.45, durationSec * 0.3);
    const fadeOutAt = Math.max(0, durationSec - fadeDur).toFixed(2);
    const vf = `drawtext=fontfile=fonts/cjk.ttc:textfile=${titleFile}:expansion=none:x=(w-text_w)/2:y=(h-text_h)/2:fontsize=${fontSize}:fontcolor=white,fade=t=in:st=0:d=${fadeDur.toFixed(2)},fade=t=out:st=${fadeOutAt}:d=${fadeDur.toFixed(2)}`;
    const outName = "intro-card.mp4";
    await runFfmpeg(
        SUBTITLE_FFMPEG,
        [
            "-y",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            `color=c=black:s=${width}x${height}:d=${durationSec.toFixed(2)}:r=30`,
            "-f",
            "lavfi",
            "-i",
            "anullsrc=channel_layout=stereo:sample_rate=48000",
            "-t",
            durationSec.toFixed(2),
            "-vf",
            vf,
            "-video_track_timescale",
            "30000",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "19",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-shortest",
            outName,
        ],
        { cwd: dir },
    );
    return path.join(dir, outName);
}

/**
 * 识别 + 烧录（若 options.cues 已提供精准时间轴，则跳过 ASR 直接零错字烧录）。
 * input/output 都在 dir 里或绝对路径，工作文件也写进 dir。
 * 返回识别出的分段数（0 表示没识别到人声）。
 */
export async function burnSubtitles(dir: string, input: string, output: string, options: BurnOptions = {}): Promise<number> {
    const { width, height } = await probeSize(input);
    const isLandscape = width > height;
    const appearance = options.appearance ? normalizeSubtitleAppearance(options.appearance) : undefined;
    const maxChars = appearance?.maxChars ?? options.maxChars ?? (isLandscape ? 18 : 13);
    const styleKey = SUBTITLE_STYLES[options.style || ""] ? (options.style as string) : "outline";
    const style = SUBTITLE_STYLES[styleKey];
    const offset = Number.isFinite(Number(options.timeOffset)) ? Math.max(0, Number(options.timeOffset)) : 0;

    const cleanAsrLine = (text: string) =>
        text
            .replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "")
            .replace(/\s{2,}/g, " ")
            .trim();

    let cues: Cue[] = [];
    if (Array.isArray(options.cues) && options.cues.length > 0) {
        cues = options.cues
            .filter((item) => item && typeof item.text === "string" && item.text.trim() && Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
            .map((item) => ({
                start: item.start + offset,
                end: item.end + offset,
                text: cleanAsrLine(item.text),
                secondaryText: item.secondaryText ? cleanAsrLine(item.secondaryText) : undefined,
            }))
            .filter((item) => item.text.length > 0);
    } else {
        // 优先对混入 BGM 之前的纯净人声轨（options.audioSource）做语音识别，避免背景音乐造成乱码
        const asrInput = options.audioSource && existsSync(options.audioSource) ? options.audioSource : input;
        const wav = path.join(dir, `sub-audio-${Date.now()}.wav`);
        await runFfmpeg(SUBTITLE_FFMPEG, ["-y", "-loglevel", "error", "-i", asrInput, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav]);
        const srt = await transcribe(wav, maxChars);
        if (!srt.trim()) return 0;
        cues = parseSrt(srt)
            .map((item) => ({ ...item, text: cleanAsrLine(item.text) }))
            .filter((item) => item.text.length > 0 && !/^[嗯啊呃哦唉呀]$/.test(item.text));
    }
    if (!cues.length) return 0;

    if (appearance) {
        // libass handles glyph shaping, font fallback, alignment and text-sized boxes. Relative paths avoid Windows drive-colon escaping.
        const segments = options.cues?.length ? (options.pace === "short" ? cues.flatMap(cue => cue.secondaryText ? [cue] : paceTranslatedCue(cue, maxChars)) : cues) : cues.flatMap(cue => splitCue(cue, maxChars));
        const {ass, fontFiles} = buildSubtitleAss(segments, width, height, appearance);
        await mkdir(path.join(dir,"fonts"), {recursive:true});
        for (const file of fontFiles) {
            const source = path.join(process.env.WINDIR || "C:/Windows", "Fonts", file);
            if (existsSync(source)) await copyFile(source, path.join(dir,"fonts",file));
        }
        await writeFile(path.join(dir,"subtitles.ass"),ass,"utf8");
        await runFfmpeg(SUBTITLE_FFMPEG,["-y","-loglevel","error","-i",path.basename(input),"-vf","ass=subtitles.ass:fontsdir=fonts","-c:v","libx264","-preset","medium","-crf","16","-profile:v","high","-pix_fmt","yuv420p","-c:a","copy","-movflags","+faststart",path.basename(output)],{cwd:dir});
        return segments.length;
    }

    const fontPath = (style.font === "bold" ? FONT_BOLD : FONT_REGULAR).find((item) => existsSync(item)) || FONT_BOLD.find((item) => existsSync(item));
    if (!fontPath) throw new Error("系统里找不到中文字体（msyh / simhei / simsun）");
    await mkdir(path.join(dir, "fonts"), { recursive: true });
    await copyFile(fontPath, path.join(dir, "fonts", "cjk.ttc"));

    // 双语短句已由文本模型成对建立时间轴，不应单独切开上行而让下行错位。
    const segments: Cue[] = options.cues?.length ? (options.pace === "short" ? cues.flatMap((cue) => cue.secondaryText ? [cue] : paceTranslatedCue(cue, maxChars)) : cues) : cues.flatMap((cue) => splitCue(cue, maxChars));
    const wrapped = segments.map((cue) => cue.secondaryText ? [cue.text.replace(/\s+/g, " ").trim()] : wrapText(cue.text, maxChars));
    const longest = Math.max(...wrapped.map((lines, i) => segments[i].secondaryText ? Math.min(maxChars, Math.max(...lines.map((line) => line.length))) : Math.max(...lines.map((line) => line.length))), 1);
    const sizeScale = isLandscape ? style.size * 1.42 : style.size;
    const fontSize = Math.max(18, Math.min(84, Math.round(Math.min(height * sizeScale, (width * 0.86) / (longest * 1.08)))));
    const margin = Math.round(height * (isLandscape ? Math.max(style.margin, 0.075) : style.margin));

    const primaryFontPath: string = fontPath;
    const copiedFonts = new Map<string, string>([[primaryFontPath, "fonts/cjk.ttc"]]);
    async function fontForLanguage(text: string) {
        const candidates = /\p{Script=Hangul}/u.test(text) ? ["C:/Windows/Fonts/malgun.ttf", "C:/Windows/Fonts/malgunbd.ttf"]
            : /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? ["C:/Windows/Fonts/YuGothM.ttc", "C:/Windows/Fonts/meiryo.ttc"]
            : /\p{Script=Han}/u.test(text) ? [primaryFontPath]
            : /[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}]/u.test(text) ? ["C:/Windows/Fonts/Nirmala.ttc"]
            : /\p{Script=Thai}/u.test(text) ? ["C:/Windows/Fonts/tahoma.ttf"]
            : /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(text) ? ["C:/Windows/Fonts/arial.ttf"]
            : ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"];
        const selected = candidates.find((item) => existsSync(item)) || primaryFontPath;
        const existing = copiedFonts.get(selected);
        if (existing) return existing;
        const relative = `fonts/subtitle-${copiedFonts.size}${path.extname(selected)}`;
        await copyFile(selected, path.join(dir, relative));
        copiedFonts.set(selected, relative);
        return relative;
    }

    const filters: string[] = [];
    for (let index = 0; index < segments.length; index += 1) {
        const cue = segments[index];
        const lines = wrapped[index];
        const secondary = cue.secondaryText?.replace(/\s+/g, " ").trim() || "";
        const mainSize = secondary ? fitSubtitleLineSize(lines[0], width, fontSize) : fontSize;
        const secondarySize = secondary ? fitSubtitleLineSize(secondary, width, Math.round(mainSize * 0.78)) : 0;
        const gap = secondary ? Math.round(mainSize * 0.18) : 0;
        const secondaryBlock = secondary ? Math.ceil(secondarySize * 1.2) + gap : 0;
        const lineHeight = Math.round(mainSize * 1.32);
        const from = cue.start.toFixed(3);
        const to = cue.end.toFixed(3);
        const enable = `enable='between(t,${from},${to})'`;
        if (style.box) {
            const stackHeight = lines.length * lineHeight + secondaryBlock;
            const barHeight = stackHeight + Math.round(mainSize * 0.65);
            const barY = Math.max(0, height - margin - stackHeight - Math.round(mainSize * 0.32));
            filters.push(`drawbox=x=0:y=${barY}:w=iw:h=${barHeight}:color=black@0.58:t=fill:${enable}`);
        }
        const drawLine = async (name: string, text: string, y: number, size: number, font: string) => {
            await writeFile(path.join(dir, name), text, "utf8");
            const border = style.box ? 0 : Math.max(2, Math.round(size * style.border));
            const shadow = style.box ? "" : ":shadowx=2:shadowy=2:shadowcolor=black@0.75";
            filters.push(`drawtext=fontfile=${font}:textfile=${name}:expansion=none:x=(w-text_w)/2:y=h-text_h-${y}:fontsize=${size}:fontcolor=${style.color}${border ? `:borderw=${border}:bordercolor=black@0.92` : ""}${shadow}:${enable}`);
        };
        for (let line = 0; line < lines.length; line += 1) {
            const font = secondary ? await fontForLanguage(lines[line]) : "fonts/cjk.ttc";
            await drawLine(`cue-${index}-${line}.txt`, lines[line], margin + secondaryBlock + (lines.length - line - 1) * lineHeight, mainSize, font);
        }
        if (secondary) {
            await drawLine(`cue-${index}-secondary.txt`, secondary, margin, secondarySize, await fontForLanguage(secondary));
        }
    }

    // 双语每条多一个滤镜，长视频避免 Windows 命令行长度限制。
    const filterFile = "subtitle-filters.txt";
    await writeFile(path.join(dir, filterFile), filters.join(","), "utf8");
    await runFfmpeg(
        SUBTITLE_FFMPEG,
        ["-y", "-loglevel", "error", "-i", path.basename(input), "-filter_script:v", filterFile, "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-profile:v", "high", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", path.basename(output)],
        { cwd: dir },
    );
    return segments.length;
}
