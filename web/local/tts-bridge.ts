import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Plugin } from "vite";

import { PYTHON, dataPath } from "./runtime-paths";

/**
 * 画布音频节点的本地语音合成。
 *
 * 画布发的是 OpenAI 那套 `POST /v1/audio/speech`：
 *   { model, input, voice, response_format, speed, instructions } → 音频二进制
 * 这里按模型名分三条通道：
 *
 * - 默认（edge）：走 Edge 朗读通道，免费、不需要任何账号和密钥，中文音色够用。
 *   依赖装在数据目录 venvs/tts，用 PYTHONPATH 注入，不动系统环境。
 * - 火山（模型名含 doubao/seed）：豆包语音合成 2.0，异步任务制，需要火山 API Key，
 *   由画布渠道的 API Key 字段带过来（Authorization: Bearer）。
 * - 本地真人（模型名含 cosy）：CosyVoice2-0.5B 零样本克隆，音色取自 voice-refs 里的
 *   参考音频，最像真人但首条要等模型加载（约 40 秒），闲置 10 分钟自动卸载。
 */

const edgeScript = fileURLToPath(new URL("./tts_edge.py", import.meta.url));
const cosyScript = fileURLToPath(new URL("./tts_cosy_worker.py", import.meta.url));
const edgePackagePath = () => dataPath("venvs", "tts");
const OPENSPEECH = "https://openspeech.bytedance.com/api/v3/tts";
const SUBMIT_TIMEOUT_MS = 30000;
const QUERY_TIMEOUT_MS = 180000;
const QUERY_INTERVAL_MS = 1200;

/** CosyVoice2 常驻进程：加载一次模型，之后每条约 10 秒；闲置就退出，不长期占内存。 */
const COSY_IDLE_MS = 10 * 60 * 1000;
const COSY_FIRST_TIMEOUT_MS = 240000;
const COSY_TIMEOUT_MS = 180000;
const COSY_IDLE_VOICE = "xiaoni";


/** OpenAI 那套音色名在 Edge 这边不存在，给几个听感接近的中文音色兜底。 */
const EDGE_VOICE_MAP: Record<string, string> = {
    alloy: "zh-CN-XiaoxiaoNeural",
    echo: "zh-CN-YunxiNeural",
    fable: "zh-CN-XiaoyiNeural",
    onyx: "zh-CN-YunjianNeural",
    nova: "zh-CN-XiaoxiaoNeural",
    shimmer: "zh-CN-XiaoxiaoNeural",
    coral: "zh-CN-XiaoyiNeural",
    sage: "zh-CN-XiaoxiaoNeural",
    ash: "zh-CN-YunxiNeural",
    ballad: "zh-CN-YunyangNeural",
    verse: "zh-CN-YunxiNeural",
};
const DEFAULT_EDGE_VOICE = "zh-CN-XiaoxiaoNeural";
/** 文档给的豆包 2.0 通用女声。 */
const DEFAULT_DOUBAO_SPEAKER = "zh_female_vv_uranus_bigtts";

function isDoubaoModel(model: string) {
    const normalized = String(model || "").toLowerCase();
    return normalized.includes("doubao") || normalized.includes("seed-tts") || normalized.includes("seed-icl");
}

function isCosyModel(model: string) {
    const normalized = String(model || "").toLowerCase();
    return normalized.includes("cosy") || normalized.includes("真人") || normalized.includes("克隆");
}

/** CosyVoice2 装在独立 venv 里，找不到就直接说清楚，别让用户对着 502 猜。 */
function cosyPython() {
    const candidates = [process.env.CANVAS_COSY_PYTHON || "", dataPath("venvs", "indextts", "Scripts", "python.exe")];
    return candidates.find((item) => item && existsSync(item)) || "";
}

/**
 * voice 字段可以是 voice-refs 里的文件名、也可以是任意 wav 绝对路径。
 * 认不出来就落到默认音色，保证「填错也能出声」。
 */
function cosyRefOf(value: string) {
    const dir = dataPath("voice-refs");
    const voice = String(value || "").trim();
    if (voice && /\.wav$/i.test(voice) && existsSync(voice)) return voice;
    if (voice && /^[\w.-]+$/.test(voice)) {
        const candidate = path.join(dir, voice.endsWith(".wav") ? voice : `${voice}.wav`);
        if (existsSync(candidate)) return candidate;
    }
    return path.join(dir, `${COSY_IDLE_VOICE}.wav`);
}

function edgeVoiceOf(value: string) {
    const voice = String(value || "").trim();
    if (!voice) return DEFAULT_EDGE_VOICE;
    // 已经是 Edge 的音色名就原样用，用户可以从 edge-tts --list-voices 里挑
    if (/^[a-z]{2,3}-[A-Z]{2}-[A-Za-z]+Neural$/.test(voice)) return voice;
    return EDGE_VOICE_MAP[voice.toLowerCase()] || DEFAULT_EDGE_VOICE;
}

/** OpenAI 的 speed 是倍率，Edge 要的是 ±百分比字符串。 */
function edgeRateOf(value: unknown) {
    const speed = Number(value);
    if (!Number.isFinite(speed) || speed <= 0) return "+0%";
    const percent = Math.max(-50, Math.min(100, Math.round((speed - 1) * 100)));
    return `${percent >= 0 ? "+" : ""}${percent}%`;
}

function audioFormat(value: string) {
    const normalized = String(value || "").trim().toLowerCase();
    if (normalized === "opus" || normalized === "ogg" || normalized === "ogg_opus") return "ogg_opus";
    if (normalized === "wav" || normalized === "pcm") return normalized;
    return "mp3";
}

function contentTypeOf(format: string) {
    if (format === "wav") return "audio/wav";
    if (format === "pcm") return "audio/L16";
    if (format === "ogg_opus") return "audio/ogg";
    return "audio/mpeg";
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Edge 通道：拉起一次性 python 进程合成到临时文件，读完即删。 */
async function synthesizeEdge(text: string, voice: string, rate: string) {
    const dir = path.join(tmpdir(), "canvas-tts");
    await mkdir(dir, { recursive: true });
    const output = path.join(dir, `${randomUUID()}.mp3`);
    try {
        await new Promise<void>((resolve, reject) => {
            const child = spawn(PYTHON, [edgeScript], {
                env: { ...process.env, PYTHONPATH: edgePackagePath(), PYTHONIOENCODING: "utf-8" },
                windowsHide: true,
            });
            let stderr = "";
            child.stderr.on("data", (chunk) => { stderr += String(chunk); });
            child.on("error", (error) => reject(new Error(`启动语音合成失败：${error.message}`)));
            child.on("exit", (code) => {
                if (code === 0) resolve();
                else reject(new Error(stderr.trim() || `语音合成进程退出（code ${code}）`));
            });
            child.stdin.end(JSON.stringify({ text, voice, rate, out: output }));
        });
        return await readFile(output);
    } finally {
        await rm(output, { force: true }).catch(() => undefined);
    }
}

type CosyReply = {
    id?: string | null;
    ok?: boolean;
    error?: string;
    out?: string;
    bytes?: number;
    loadMs?: number;
    synthMs?: number;
    event?: string;
};
type CosyPending = { resolve: (reply: CosyReply) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

let cosyChild: ChildProcessWithoutNullStreams | null = null;
let cosyLoaded = false;
let cosyIdleTimer: ReturnType<typeof setTimeout> | null = null;
const cosyPendings = new Map<string, CosyPending>();
/** CosyVoice2 同时只有一份模型，请求必须排队，不能并发喂。 */
let cosyQueue: Promise<unknown> = Promise.resolve();

function settleCosy(error: Error) {
    for (const [, pending] of cosyPendings) {
        clearTimeout(pending.timer);
        pending.reject(error);
    }
    cosyPendings.clear();
}

function handleCosyLine(line: string) {
    let reply: CosyReply;
    try {
        reply = JSON.parse(line) as CosyReply;
    } catch {
        return;
    }
    if (reply.event === "ready") return;
    if (reply.id == null) return;
    const pending = cosyPendings.get(String(reply.id));
    if (!pending) return;
    cosyPendings.delete(String(reply.id));
    clearTimeout(pending.timer);
    if (reply.ok) {
        cosyLoaded = true;
        pending.resolve(reply);
    } else {
        pending.reject(new Error(reply.error || "本地语音合成失败"));
    }
}

function spawnCosy() {
    const python = cosyPython();
    if (!python) {
        throw new Error("本地真人音色要用 CosyVoice2，这台机器上没找到运行环境（数据目录 venvs/indextts）。先用 Edge 通道，或重新装一次语音环境。");
    }
    const child = spawn(python, ["-u", cosyScript], {
        env: {
            ...process.env,
            PYTHONIOENCODING: "utf-8",
            COSY_MODEL_DIR: dataPath("venvs", "cosy-models"),
            // 8GB 卡上长文本容易碎显存，改成可扩展分段
            PYTORCH_CUDA_ALLOC_CONF: process.env.PYTORCH_CUDA_ALLOC_CONF || "expandable_segments:True",
        },
        windowsHide: true,
    });
    child.stdout.setEncoding("utf8");
    let buffer = "";
    child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (line) handleCosyLine(line);
        }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
        // 模型加载/分句日志很多，只在出错排查时看，正常不刷屏
        if (process.env.CANVAS_TTS_DEBUG) process.stdout.write(`[cosy] ${chunk}`);
    });
    child.on("error", (error) => {
        if (cosyChild === child) {
            cosyChild = null;
            cosyLoaded = false;
        }
        settleCosy(new Error(`本地语音进程起不来：${error.message}`));
    });
    child.on("exit", (code) => {
        if (cosyChild === child) {
            cosyChild = null;
            cosyLoaded = false;
        }
        settleCosy(new Error(`本地语音进程退出（code ${code}），下次合成会重新加载模型`));
    });
    cosyChild = child;
    cosyLoaded = false;
    return child;
}

function stopCosy() {
    const child = cosyChild;
    cosyChild = null;
    cosyLoaded = false;
    settleCosy(new Error("本地语音进程已停止"));
    if (!child) return;
    try {
        child.stdin.write('{"cmd":"exit"}\n');
    } catch {
        // 进程已经没了
    }
    const timer = setTimeout(() => {
        if (child.exitCode !== null) return;
        // venv 里的 python.exe 是 uv 的转发壳，真正跑模型的解释器是它的子进程，
        // 只 kill 壳会留下子进程继续占 2.8GB 显存 —— 必须按进程树杀。
        if (process.platform === "win32") {
            spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => {
                try {
                    child.kill();
                } catch {
                    // ignore
                }
            });
        } else {
            try {
                child.kill("SIGKILL");
            } catch {
                // ignore
            }
        }
    }, 2500);
    timer.unref?.();
}

function touchCosyIdle() {
    if (cosyIdleTimer) clearTimeout(cosyIdleTimer);
    cosyIdleTimer = setTimeout(() => {
        cosyIdleTimer = null;
        // 闲置就退出，3GB 显存/内存立刻还给系统；下次用再加载
        if (cosyPendings.size === 0) stopCosy();
    }, COSY_IDLE_MS);
    cosyIdleTimer.unref?.();
}

/** 同一个 id 的请求排成一条链，避免两条合成同时抢模型。 */
function runCosyJob(payload: Record<string, unknown>) {
    const run = () =>
        new Promise<CosyReply>((resolve, reject) => {
            const child = cosyChild || spawnCosy();
            const id = randomUUID();
            const timeout = cosyLoaded ? COSY_TIMEOUT_MS : COSY_FIRST_TIMEOUT_MS;
            const timer = setTimeout(() => {
                cosyPendings.delete(id);
                reject(new Error(`本地语音合成超时（${Math.round(timeout / 1000)} 秒没出音频），文本太长或显存紧张`));
            }, timeout);
            cosyPendings.set(id, { resolve, reject, timer });
            child.stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
        });
    const next = cosyQueue.then(run, run);
    cosyQueue = next.catch(() => undefined);
    return next;
}

/** Cosy 通道：常驻进程合成到临时 wav，返回无损音频（画布能直接播）。 */
async function synthesizeCosy(text: string, voice: string, speed: number, instruct: string) {
    const dir = path.join(tmpdir(), "canvas-tts");
    await mkdir(dir, { recursive: true });
    const output = path.join(dir, `${randomUUID()}.wav`);
    try {
        if (text.length > 4000) throw new Error("本地真人音色单次最多 4000 字，长文请拆成多段");
        const reply = await runCosyJob({
            text,
            out: output,
            ref: cosyRefOf(voice),
            speed: Number.isFinite(speed) && speed > 0 ? Math.min(2, Math.max(0.5, speed)) : 1,
            ...(instruct ? { instruct } : {}),
        });
        touchCosyIdle();
        process.stdout.write(`[local-tts] cosy ${text.length}字 ${reply.synthMs ?? 0}ms 载入${reply.loadMs ?? 0}ms\n`);
        return await readFile(output);
    } finally {
        await rm(output, { force: true }).catch(() => undefined);
    }
}

/** 预热：进画布时后台把模型拉起来，避免第一条合成干等 40 多秒。 */
function warmCosy() {
    if (cosyChild && cosyLoaded) {
        touchCosyIdle();
        return "ready";
    }
    if (cosyChild) return "loading";
    const child = spawnCosy();
    const id = `warm-${randomUUID()}`;
    const timer = setTimeout(() => cosyPendings.delete(id), COSY_FIRST_TIMEOUT_MS);
    timer.unref?.();
    // 预热回包不需要处理结果，挂着只为让 cosyLoaded 在加载完成后置位
    cosyPendings.set(id, { resolve: () => undefined, reject: () => undefined, timer });
    child.stdin.write(`${JSON.stringify({ cmd: "ping", id })}\n`);
    touchCosyIdle();
    return "warming";
}

type VolcResponse = { code?: number; message?: string; data?: { task_id?: string; status?: number; audio_url?: string } };
function volcHeaders(apiKey: string, resourceId: string) {
    return {
        "Content-Type": "application/json",
        "X-Api-Key": apiKey,
        "X-Api-Resource-Id": resourceId,
        "X-Api-Request-Id": randomUUID(),
    };
}

async function readVolcJson(response: Response) {
    const text = await response.text();
    try {
        return JSON.parse(text) as VolcResponse;
    } catch {
        throw new Error(`豆包返回了非 JSON 内容（HTTP ${response.status}）：${text.slice(0, 160)}`);
    }
}

/** 火山通道：提交 → 轮询 → 下载。 */
async function synthesizeDoubao(apiKey: string, model: string, text: string, voice: string, format: string, rate: number) {
    const resourceId = /icl|clone|复刻/i.test(model) ? "seed-icl-2.0" : "seed-tts-2.0";
    const speaker = String(voice || "").trim() && !/^(alloy|ash|ballad|coral|echo|fable|nova|onyx|sage|shimmer|verse|marin|cedar)$/i.test(String(voice).trim())
        ? String(voice).trim()
        : DEFAULT_DOUBAO_SPEAKER;

    const uniqueId = randomUUID();
    const submitted = await fetch(`${OPENSPEECH}/submit`, {
        method: "POST",
        headers: volcHeaders(apiKey, resourceId),
        body: JSON.stringify({
            user: { uid: "infinite-canvas" },
            unique_id: uniqueId,
            req_params: {
                text,
                speaker,
                audio_params: { format, sample_rate: 24000, speech_rate: rate },
                additions: "{}",
            },
        }),
        signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
    });
    const submitPayload = await readVolcJson(submitted);
    if (!submitted.ok || (typeof submitPayload.code === "number" && submitPayload.code !== 20000000)) {
        throw new Error(`豆包语音提交失败（${submitPayload.code ?? submitted.status}）：${submitPayload.message || "未知错误"}`);
    }
    const taskId = submitPayload.data?.task_id || uniqueId;

    const started = Date.now();
    while (Date.now() - started < QUERY_TIMEOUT_MS) {
        await sleep(QUERY_INTERVAL_MS);
        const queried = await fetch(`${OPENSPEECH}/query`, {
            method: "POST",
            headers: volcHeaders(apiKey, resourceId),
            body: JSON.stringify({ task_id: taskId }),
            signal: AbortSignal.timeout(SUBMIT_TIMEOUT_MS),
        });
        const payload = await readVolcJson(queried);
        const audioUrl = payload.data?.audio_url;
        if (audioUrl) {
            const audio = await fetch(audioUrl, { signal: AbortSignal.timeout(60000) });
            if (!audio.ok) throw new Error(`下载合成音频失败（HTTP ${audio.status}）`);
            return Buffer.from(await audio.arrayBuffer());
        }
        if (typeof payload.code === "number" && payload.code !== 20000000 && payload.code !== 20000001) {
            throw new Error(`豆包语音合成失败（${payload.code}）：${payload.message || "未知错误"}`);
        }
    }
    throw new Error(`豆包语音合成超时（${Math.round(QUERY_TIMEOUT_MS / 1000)} 秒还没出音频），文本太长或服务繁忙`);
}

export function ttsBridge(): Plugin {
    return {
        name: "local-tts",
        configureServer(server) {
            // 开发服务器重启（改配置/关页面）时把常驻语音进程一起收掉，别留孤儿进程吃显存
            server.httpServer?.on("close", () => stopCosy());
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                if (!url.pathname.startsWith("/tts/")) return next();

                const sendJson = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                const fail = (message: string, status = 400) => sendJson(status, { error: { message } });

                // 只服务本机画布：这个接口会把文本转成语音，不该被外部页面调用。
                const host = String(req.headers.host || "");
                if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return fail("仅允许本机访问", 403);
                if (req.method !== "POST") return fail("method not allowed", 405);
                if (url.pathname.endsWith("/health")) {
                    // 只查文件在不在，不加载模型：给「开口」按钮在没装运行时的机器上拦一下，
                    // 免得点了等到超时才报错。客户机器默认没有这套 venv 和权重。
                    const python = Boolean(cosyPython());
                    const models = existsSync(dataPath("venvs", "cosy-models", "llm.pt"));
                    return sendJson(200, { python, models, ready: python && models });
                }
                if (url.pathname.endsWith("/warm")) {
                    try {
                        const state = warmCosy();
                        // 记录是谁在触发预热，用来确认「进画布自动预热」真的被页面调到了
                        const logFile = dataPath("logs", "tts-warm.log");
                        const line = `${new Date().toISOString()}\t${state}\t${String(req.headers.referer || "-")}\t${String(req.headers["user-agent"] || "-").slice(0, 80)}\n`;
                        void mkdir(dataPath("logs"), { recursive: true })
                            .then(() => appendFile(logFile, line, "utf8"))
                            .catch(() => undefined);
                        return sendJson(200, { state });
                    } catch (error) {
                        return fail(error instanceof Error ? error.message : String(error), 503);
                    }
                }
                if (!url.pathname.endsWith("/audio/speech")) return fail(`未知接口 ${url.pathname}`, 404);

                const apiKey = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();

                const chunks: Buffer[] = [];
                for await (const chunk of req) chunks.push(Buffer.from(chunk));
                let body: { model?: string; input?: string; voice?: string; response_format?: string; speed?: number; instructions?: string };
                try {
                    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
                } catch {
                    return fail("请求体不是合法 JSON");
                }

                const text = String(body.input || "").trim();
                if (!text) return fail("合成文本不能为空");

                const model = String(body.model || "");
                const format = audioFormat(String(body.response_format || "mp3"));
                const speedValue = Number(body.speed);

                try {
                    if (isDoubaoModel(model)) {
                        if (!apiKey || apiKey.length < 16) return fail("豆包通道需要火山引擎 API Key，填在渠道的 API Key 里", 401);
                        const rate = Number.isFinite(speedValue) && speedValue > 0 ? Math.max(-50, Math.min(100, Math.round((speedValue - 1) * 100))) : 0;
                        const audio = await synthesizeDoubao(apiKey, model, text, String(body.voice || ""), format, rate);
                        res.writeHead(200, { "Content-Type": contentTypeOf(format), "Content-Length": String(audio.length), "Cache-Control": "no-store" });
                        res.end(audio);
                        return;
                    }

                    if (isCosyModel(model)) {
                        const audio = await synthesizeCosy(text, String(body.voice || ""), speedValue, String(body.instructions || ""));
                        // 本地通道给的是无损 wav，画布按 content-type 存就行
                        res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": String(audio.length), "Cache-Control": "no-store" });
                        res.end(audio);
                        return;
                    }

                    // 默认走 Edge：不需要密钥，画布渠道里的 API Key 随便填一个占位即可。
                    const audio = await synthesizeEdge(text, edgeVoiceOf(String(body.voice || "")), edgeRateOf(body.speed));
                    res.writeHead(200, { "Content-Type": "audio/mpeg", "Content-Length": String(audio.length), "Cache-Control": "no-store" });
                    res.end(audio);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    console.error("[local-tts]", message);
                    if (!res.headersSent) fail(message, 502);
                }
            });
        },
    };
}
