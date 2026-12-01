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
 * 这里用 Vosk 中文小模型离线转写，不依赖网络、Muse 或任何账号。
 * 模型与 venv 由 tools/setup-asr.ps1 准备。
 */
const here = (name: string) => fileURLToPath(new URL(`./${name}`, import.meta.url));
const modelDir = () => dataPath("asr", "vosk-model-small-cn-0.22");

function localOnly(req: { headers: Record<string, string | string[] | undefined> }) {
    const host = String(req.headers.host || "");
    return /^(127\.0\.0\.1|localhost):\d+$/.test(host) && (!req.headers.origin || req.headers.origin === `http://${host}`) && req.headers["x-canvas-local"] === "1" && req.headers["sec-fetch-site"] !== "cross-site";
}

export function asrBridge(): Plugin {
    return {
        name: "local-asr",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const url = req.url || "";
                if (url !== "/local-asr" && url !== "/local-asr/status") return next();
                const json = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                if (url === "/local-asr/status") {
                    if (req.method !== "GET") return json(405, { error: "method not allowed" });
                    const ready = existsSync(modelDir()) && existsSync(PYTHON);
                    return json(200, { ready, model: modelDir(), reason: ready ? "" : "本地语音模型还没安装：运行 tools\\setup-asr.ps1，或等启动时的后台准备完成。" });
                }
                if (req.method !== "POST") return json(405, { error: "method not allowed" });
                if (!localOnly(req as never)) return json(403, { error: "仅允许本机画布访问" });
                if (!existsSync(modelDir())) return json(400, { error: "本地语音模型还没安装：运行 tools\\setup-asr.ps1 后重试。" });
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
                    const text = await new Promise<string>((resolve, reject) => {
                        const child = spawn(PYTHON, [here("asr_vosk.py"), modelDir(), wav], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
                        let stdout = "", stderr = "";
                        child.stdout?.on("data", (chunk) => { stdout += String(chunk); });
                        child.stderr?.on("data", (chunk) => { stderr += String(chunk); });
                        child.once("error", reject);
                        child.once("exit", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr || "本地语音识别失败")));
                    });
                    return json(200, { text });
                } catch (error) {
                    return json(500, { error: error instanceof Error ? error.message : "本地语音识别失败" });
                } finally {
                    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
                }
            });
        },
    };
}
