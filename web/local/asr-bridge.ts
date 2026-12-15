import { createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { dataPath, FFMPEG, PYTHON, tempPath } from "./runtime-paths";

/**
 * 本地语音识别。
 *
 * 浏览器自带的 SpeechRecognition 在 Chrome 里要连 Google，国内经常直接报 network；
 * 这里全部离线，不依赖网络、Muse 或任何账号。
 *
 * 两条路由：
 *   POST /local-asr      整段纯文本（语音输入用）
 *   POST /local-asr/srt  带时间轴的字幕（导入音频自动排字幕用）
 *
 * 两套引擎（按可用性自动选）：
 *   whisper  准得多、中文带标点、要 GPU（权重进显存，不占内存）。装在 indextts venv 里。
 *   vosk     极轻、不占显存、随时能跑，但错字多。装在 video venv 里。
 * 默认优先 whisper，跑失败（显存被占满等）自动降级 vosk，不把错误丢给用户。
 */
const here = (name: string) => fileURLToPath(new URL(`./${name}`, import.meta.url));
const modelDir = () => dataPath("asr", "vosk-model-small-cn-0.22");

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
        const text = lines[lines.indexOf(arrow) + 1] || "";
        if (!Number.isFinite(start) || !Number.isFinite(end) || !text) continue;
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
        child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
        child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
        child.once("error", (error) => finish(error));
        child.once("exit", (code) => finish(code === 0 ? null : new Error(stderr.trim() || "本地语音识别失败"), stdout.trim()));
    });
}

export function asrBridge(): Plugin {
    return {
        name: "local-asr",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const url = req.url || "";
                const pathname = url.split("?")[0];
                const isSrt = pathname === "/local-asr/srt";
                if (pathname !== "/local-asr" && pathname !== "/local-asr/status" && !isSrt) return next();
                const json = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                if (pathname === "/local-asr/status") {
                    if (req.method !== "GET") return json(405, { error: "method not allowed" });
                    const voskReady = existsSync(modelDir()) && existsSync(PYTHON);
                    const whisperReady = Boolean(WHISPER_PYTHON) && existsSync(here("asr_whisper.py"));
                    const ready = whisperReady || voskReady;
                    return json(200, {
                        ready,
                        // 实际会用哪个：whisper 优先，Vosk 兜底
                        engine: whisperReady ? "whisper" : voskReady ? "vosk" : "",
                        whisper: { ready: whisperReady, model: WHISPER_MODEL, python: WHISPER_PYTHON },
                        vosk: { ready: voskReady, model: modelDir() },
                        srt: existsSync(here("asr_srt.py")),
                        reason: ready ? "" : "本地语音模型还没安装：运行 tools\\setup-asr.ps1，或等启动时的后台准备完成。",
                    });
                }
                if (req.method !== "POST") return json(405, { error: "method not allowed" });
                if (!localOnly(req as never)) return json(403, { error: "仅允许本机画布访问" });
                if (!existsSync(modelDir()) && !(WHISPER_PYTHON && existsSync(here("asr_whisper.py")))) {
                    return json(400, { error: "本地语音模型还没安装：运行 tools\\setup-asr.ps1 后重试。" });
                }
                const dir = await mkdtemp(tempPath("asr-"));
                try {
                    const input = path.join(dir, "recording.bin");
                    const wav = path.join(dir, "recording.wav");
                    await pipeline(req, createWriteStream(input));
                    if (!existsSync(input)) return json(400, { error: "没有收到录音" });
                    await new Promise<void>((resolve, reject) => {
                        const ffmpeg = spawn(FFMPEG, ["-y", "-loglevel", "error", "-i", input, "-ar", "16000", "-ac", "1", "-f", "wav", wav], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
                        let stderr = "";
                        ffmpeg.stderr?.on("data", (chunk) => { stderr += String(chunk); });
                        ffmpeg.once("error", reject);
                        ffmpeg.once("exit", (code) => code === 0 ? resolve() : reject(new Error(stderr || "音频转码失败")));
                    });

                    // 每句最长几个字：字幕窄屏竖版一行放不下太多，默认 14
                    const rawMax = Number(new URL(url, "http://127.0.0.1").searchParams.get("maxChars"));
                    const maxChars = Number.isFinite(rawMax) && rawMax >= 6 && rawMax <= 40 ? Math.round(rawMax) : 14;
                    const forceEngine = new URL(url, "http://127.0.0.1").searchParams.get("engine") || "";
                    const whisperUsable = Boolean(WHISPER_PYTHON) && existsSync(here("asr_whisper.py")) && forceEngine !== "vosk";
                    const voskUsable = existsSync(modelDir()) && forceEngine !== "whisper";
                    const warnings: string[] = [];

                    if (isSrt) {
                        // 字幕优先 whisper（准、带标点），跑挂了再退 Vosk，别把失败直接抛给用户
                        if (whisperUsable) {
                            try {
                                const srt = await runPython(WHISPER_PYTHON, ["asr_whisper.py", WHISPER_MODEL, wav, String(maxChars)], WHISPER_TIMEOUT_MS);
                                if (parseSrt(srt).length) return json(200, { srt, cues: parseSrt(srt), maxChars, engine: "whisper" });
                                warnings.push("whisper 没识别出内容，已改用 Vosk");
                            } catch (error) {
                                warnings.push(`whisper 失败已降级 Vosk：${error instanceof Error ? error.message : String(error)}`);
                            }
                        }
                        if (!voskUsable) return json(500, { error: warnings.join("；") || "没有可用的本地识别引擎" });
                        const srt = await runPython(PYTHON, ["asr_srt.py", modelDir(), wav, String(maxChars)], SRT_TIMEOUT_MS);
                        return json(200, { srt, cues: parseSrt(srt), maxChars, engine: "vosk", warnings });
                    }

                    // 纯文本：同样 whisper 优先
                    if (whisperUsable) {
                        try {
                            const srt = await runPython(WHISPER_PYTHON, ["asr_whisper.py", WHISPER_MODEL, wav, "0"], WHISPER_TIMEOUT_MS);
                            const cues = parseSrt(srt);
                            if (cues.length) return json(200, { text: cues.map((cue) => cue.text).join(""), engine: "whisper" });
                            warnings.push("whisper 没识别出内容，已改用 Vosk");
                        } catch (error) {
                            warnings.push(`whisper 失败已降级 Vosk：${error instanceof Error ? error.message : String(error)}`);
                        }
                    }
                    if (!voskUsable) return json(500, { error: warnings.join("；") || "没有可用的本地识别引擎" });
                    const text = await runPython(PYTHON, ["asr_vosk.py", modelDir(), wav], SRT_TIMEOUT_MS);
                    return json(200, { text, engine: "vosk", warnings });
                } catch (error) {
                    return json(500, { error: error instanceof Error ? error.message : "本地语音识别失败" });
                } finally {
                    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
                }
            });
        },
    };
}
