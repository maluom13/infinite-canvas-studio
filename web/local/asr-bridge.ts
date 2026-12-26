import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { createDictation, dictationInstalled } from "./asr-dictation";
import { runFfmpeg } from "./ffmpeg-run";
import { dataPath, FFMPEG, PYTHON, tempPath } from "./runtime-paths";

/**
 * 本地语音识别。
 *
 * 浏览器自带的 SpeechRecognition 在 Chrome 里要连 Google，国内经常直接报 network；
 * 这里全部离线，不依赖网络、Muse 或任何账号。
 *
 * 录音和素材转文字优先用 SenseVoice，按需预热，不占显存。
 *   POST /local-asr/warmup  提前加载听写模型，不接收音频
 *   POST /local-asr      整段纯文本（语音输入用）
 *   POST /local-asr/srt  带时间轴的字幕（导入音频自动排字幕用）
 *
 * 字幕优先 Whisper。快速听写运行失败时优先用轻量模型，避免再启动更大的模型。
 */
const here = (name: string) => fileURLToPath(new URL(`./${name}`, import.meta.url));
const modelDir = () => dataPath("asr", "vosk-model-small-cn-0.22");

export function voskInstalled(dir: string) {
    // 解压中断也会留下目录，必须有声学模型、配置和解码图。
    try {
        return ["am/final.mdl", "conf/model.conf", "conf/mfcc.conf", "graph/Gr.fst", "graph/HCLr.fst"].every((file) => {
            const info = statSync(path.join(dir, file));
            return info.isFile() && info.size > 0;
        });
    } catch {
        return false;
    }
}

export function asrFailureMessage(error: unknown): string {
    const detail = error instanceof Error ? error.message : String(error);
    if (/out of memory|MemoryError|bad_alloc|cannot allocate memory|ENOMEM|WinError 1455|页面文件太小|内存不足/i.test(detail)) {
        return "可用内存不足，语音识别无法启动。请先保存工作，关闭暂时不用的程序后重试。";
    }
    if (/failed to create a model|模型加载失败/i.test(detail)) {
        return "本地语音模型加载失败。请先释放内存后重试，若仍失败请重新安装语音识别模型。";
    }
    if (/ModuleNotFoundError|ImportError|ENOENT|DLL load failed/i.test(detail)) {
        return "本地语音识别组件缺失或无法加载，请修复语音识别环境。";
    }
    if (/^本地语音识别超时（\d+ 秒），音频可能太长$|^无法启动本地音频转码工具$/.test(detail)) return detail;
    return "本地语音识别失败，请检查音频和本地语音服务后重试。";
}

/** whisper 与 vosk 不在同一个 Python 环境里，各找各的。 */
const whisperPythonCandidates = [
    process.env.CANVAS_ASR_PYTHON,
    dataPath("venvs", "indextts", "Scripts", "python.exe"),
];
const WHISPER_PYTHON = whisperPythonCandidates.find((item): item is string => Boolean(item) && existsSync(item as string)) || "";
const WHISPER_MODEL = process.env.CANVAS_ASR_WHISPER_MODEL || "small";

/** 字幕识别比整段文本慢（要开词级时间戳），给足时间但别无限挂着。 */
const SRT_TIMEOUT_MS = 180000;
/** whisper 首次要加载模型权重进显存，给宽一点。 */
const WHISPER_TIMEOUT_MS = 300000;

type SrtCue = { start: number; end: number; text: string };

/** 把 SRT 反过来解析成结构化 cue，前端排字幕直接能用，不用再啃文本。 */
export function parseSrt(raw: string): SrtCue[] {
    const time = (value: string) => {
        const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(value);
        if (!m) return NaN;
        return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
    };
    const cues: SrtCue[] = [];
    for (const block of String(raw || "").split(/\r?\n\r?\n/)) {
        const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        if (lines.length < 2) continue;
        const arrow = lines.find((line) => line.includes("-->"));
        if (!arrow) continue;
        const [from, to] = arrow.split("-->").map((part) => part.trim());
        const start = time(from);
        const end = time(to);
        const text = lines.slice(lines.indexOf(arrow) + 1).join("\n").replace(/<\/?(?:i|b|u|font)(?:\s[^>]*)?>|\{\\[^}]*\}/gi, "").trim();
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || !text) continue;
        cues.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), text });
    }
    return cues;
}

function localOnly(req: { headers: Record<string, string | string[] | undefined> }) {
    const host = String(req.headers.host || "");
    return /^(127\.0\.0\.1|localhost):\d+$/.test(host) && (!req.headers.origin || req.headers.origin === `http://${host}`) && req.headers["x-canvas-local"] === "1" && req.headers["sec-fetch-site"] !== "cross-site";
}

/** 跑一次识别脚本，超时就杀掉——长音频不该把请求无限挂住。 */
function runPython(pythonPath: string, args: string[], timeoutMs: number) {
    return new Promise<string>((resolve, reject) => {
        const child = spawn(pythonPath, args.map((item) => (item.endsWith(".py") ? here(item) : item)), {
            windowsHide: true,
            // Windows 下 Python 默认按 GBK 写 stdout，中文会变成乱码，强制 UTF-8
            env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONWARNINGS: "ignore" },
            stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        let settled = false;
        const finish = (error: Error | null, value = "") => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (error) reject(error);
            else resolve(value);
        };
        const timer = setTimeout(() => {
            child.kill();
            finish(new Error(`本地语音识别超时（${Math.round(timeoutMs / 1000)} 秒），音频可能太长`));
        }, timeoutMs);
        timer.unref?.();
        child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
        child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
        child.once("error", (error) => finish(error));
        child.once("close", (code) => finish(code === 0 ? null : new Error(stderr.trim() || "本地语音识别失败"), stdout.trim()));
    });
}

export function asrBridge(): Plugin {
    return {
        name: "local-asr",
        configureServer(server) {
            const dictation = createDictation(WHISPER_TIMEOUT_MS);
            server.httpServer?.once("close", dictation.close);
            server.middlewares.use(async (req, res, next) => {
                const url = req.url || "";
                const pathname = url.split("?")[0];
                const isSrt = pathname === "/local-asr/srt";
                const warmup = pathname === "/local-asr/warmup";
                if (pathname !== "/local-asr" && pathname !== "/local-asr/status" && !isSrt && !warmup) return next();
                const json = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                const senseReady = !isSrt && dictationInstalled();
                const whisperReady = Boolean(WHISPER_PYTHON) && existsSync(here("asr_whisper.py"));
                const voskReady = existsSync(PYTHON) && voskInstalled(modelDir());
                const preferSense = senseReady && !(whisperReady && process.env.CANVAS_ASR_WHISPER_MODEL);
                if (pathname === "/local-asr/status") {
                    if (req.method !== "GET") return json(405, { error: "method not allowed" });
                    const ready = senseReady || whisperReady || voskReady;
                    return json(200, {
                        ready,
                        engine: preferSense ? "sensevoice" : whisperReady ? "whisper" : voskReady ? "vosk" : "",
                        sensevoice: { ready: senseReady },
                        whisper: { ready: whisperReady, model: WHISPER_MODEL, python: WHISPER_PYTHON },
                        vosk: { ready: voskReady, model: modelDir() },
                        srt: whisperReady || (voskReady && existsSync(here("asr_srt.py"))),
                        reason: ready ? "" : "本地语音模型还没安装：运行 tools\\setup-asr.ps1，或等启动时的后台准备完成。",
                    });
                }
                if (req.method !== "POST") return json(405, { error: "method not allowed" });
                if (!localOnly(req as never)) return json(403, { error: "仅允许本机画布访问" });
                const query = new URL(url, "http://127.0.0.1").searchParams;
                const multilingual = isSrt && query.get("language") === "auto";
                const forceEngine = query.get("engine") || "";
                const fast = forceEngine ? forceEngine === "sensevoice" && senseReady : preferSense;
                if (warmup) return json(200, { started: fast && dictation.warmup() });
                if (!multilingual && !fast && !voskReady && !whisperReady) {
                    return json(400, { error: "本地语音模型还没安装：运行 tools\\setup-asr.ps1 后重试。" });
                }
                let dir: string | undefined;
                try {
                    dir = await mkdtemp(tempPath("asr-"));
                    const input = path.join(dir, "recording.bin");
                    const wav = path.join(dir, "recording.wav");
                    await pipeline(req, createWriteStream(input));
                    if (!existsSync(input)) return json(400, { error: "没有收到录音" });
                    if (multilingual && query.get("source") !== "audio") {
                        // 内嵌文本字幕无需语音模型，也适用于没有音轨的视频。
                        const track = await runFfmpeg(FFMPEG, ["-v", "error", "-i", input, "-map", "0:s:0", "-f", "srt", "pipe:1"]).catch(() => null);
                        const cues = parseSrt(track?.stdout || "");
                        if (cues.length) return json(200, { cues, engine: "embedded" });
                    }
                    const decoded = await new Promise<boolean>((resolve, reject) => {
                        const ffmpeg = spawn(FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-vn", "-ar", "16000", "-ac", "1", "-f", "wav", wav], { windowsHide: true, stdio: "ignore" });
                        ffmpeg.once("error", () => reject(new Error("无法启动本地音频转码工具")));
                        ffmpeg.once("close", (code) => resolve(code === 0));
                    });
                    if (!decoded) return json(400, { error: multilingual ? "没有可读取的声音。画面上压制的字幕无法作为文字轨提取。" : "无法读取音频，请检查文件是否完整并包含声音轨道" });
                    if (multilingual) {
                        if (!whisperReady || WHISPER_MODEL.endsWith(".en")) {
                            return json(400, { error: "请安装多语种语音识别模型，或导入带文字字幕轨的视频。" });
                        }
                        const args = ["asr_whisper.py", WHISPER_MODEL, wav, "0", "--multilingual"];
                        const languages = query.get("languages") || "";
                        if (languages && !/^[a-z]{2,3}(,[a-z]{2,3})*$/.test(languages)) return json(400, { error: "识别语种参数无效" });
                        if (languages) args.push("--languages", languages);
                        // 复用快速听写已安装的开源 Silero VAD，不下载新的模型；没有时仍按低能量分段识别。
                        const vadPython = dataPath("venvs", "asr", "Scripts", "python.exe");
                        const vadModel = dataPath("asr", "sensevoice-int8", "silero_vad.onnx");
                        if (existsSync(vadPython) && existsSync(vadModel)) {
                            try {
                                const regions = await runPython(vadPython, ["asr_vad.py", vadModel, wav], SRT_TIMEOUT_MS);
                                const file = path.join(dir, "speech-regions.json");
                                await writeFile(file, JSON.stringify(JSON.parse(regions)), "utf8");
                                args.push("--speech-regions", file);
                            } catch {
                                // VAD 不可用时仍用多窗口自动识别，不能退回整段单一语言。
                            }
                        }
                        const raw = await runPython(WHISPER_PYTHON, args, WHISPER_TIMEOUT_MS);
                        const result = JSON.parse(raw) as { language: string; languages?: string[]; cues: Array<SrtCue & { language?: string }> };
                        if (!result.cues.length) return json(400, { error: "未识别到对白，请检查视频能否听清人声。" });
                        return json(200, { ...result, engine: "whisper" });
                    }

                    // 每句最长几个字：字幕窄屏竖版一行放不下太多，默认 14
                    const rawMax = Number(query.get("maxChars"));
                    const maxChars = Number.isFinite(rawMax) && rawMax >= 6 && rawMax <= 40 ? Math.round(rawMax) : 14;
                    const voskUsable = voskReady && forceEngine !== "whisper";
                    const whisperUsable = whisperReady && forceEngine !== "vosk" && !(fast && voskUsable);
                    const warnings: string[] = [];

                    if (fast) {
                        try {
                            const text = await dictation.transcribe(wav);
                            return json(200, { text, engine: "sensevoice" });
                        } catch (error) {
                            if (!voskUsable && !whisperUsable) throw error;
                            warnings.push("快速听写暂时不可用，已切换到备用识别。");
                        }
                    }
                    if (whisperUsable) {
                        try {
                            const srt = await runPython(WHISPER_PYTHON, ["asr_whisper.py", WHISPER_MODEL, wav, isSrt ? String(maxChars) : "0"], WHISPER_TIMEOUT_MS);
                            const cues = parseSrt(srt);
                            if (isSrt && cues.length) return json(200, { srt, cues, maxChars, engine: "whisper" });
                            if (cues.length) return json(200, { text: cues.map((cue) => cue.text).join(""), engine: "whisper", warnings });
                            if (!voskUsable) return json(500, { error: "没有识别到语音，请检查录音内容。" });
                            warnings.push("未识别到语音，已改用轻量识别。");
                        } catch (error) {
                            if (!voskUsable) throw error;
                            warnings.push("首选识别引擎不可用，已改用轻量识别。");
                        }
                    }
                    if (!voskUsable) return json(500, { error: "指定的本地识别引擎不可用，请检查语音模型安装。" });
                    if (isSrt) {
                        const srt = await runPython(PYTHON, ["asr_srt.py", modelDir(), wav, String(maxChars)], SRT_TIMEOUT_MS);
                        return json(200, { srt, cues: parseSrt(srt), maxChars, engine: "vosk", warnings });
                    }
                    const text = await runPython(PYTHON, ["asr_vosk.py", modelDir(), wav], SRT_TIMEOUT_MS);
                    return json(200, { text, engine: "vosk", warnings });
                } catch (error) {
                    return json(500, { error: asrFailureMessage(error) });
                } finally {
                    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
                }
            });
        },
    };
}
