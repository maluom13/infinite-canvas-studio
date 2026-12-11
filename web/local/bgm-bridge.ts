import { execFile } from "node:child_process";
import net from "node:net";
import type { Plugin } from "vite";

/**
 * 免费免登录配乐 / 音效搜索与下载桥接（基于 Openverse 公开 CC 音频检索：Jamendo / Freesound / Wikimedia）。
 *
 * - GET /local-bgm/search?q=...&category=music|sound_effect  搜索可试听、可下载的音频列表
 * - GET /local-bgm/proxy?url=...                             同源转发音频流，解决浏览器 CORS 限制
 */

const OPENVERSE_API = "https://api.openverse.org/v1/audio/";
const PROXY_CANDIDATES = ["http://127.0.0.1:7897", "http://127.0.0.1:7890", "http://127.0.0.1:10809", "http://127.0.0.1:1080"];

function isPortOpen(port: number) {
    return new Promise<boolean>((resolve) => {
        const socket = net.connect({ host: "127.0.0.1", port, timeout: 400 });
        socket.once("connect", () => { socket.destroy(); resolve(true); });
        socket.once("error", () => { socket.destroy(); resolve(false); });
        socket.once("timeout", () => { socket.destroy(); resolve(false); });
    });
}

async function detectLocalProxy() {
    const env = [process.env.HTTPS_PROXY, process.env.https_proxy, process.env.ALL_PROXY].find(Boolean);
    if (env) return env;
    for (const candidate of PROXY_CANDIDATES) {
        const port = Number(new URL(candidate).port);
        if (await isPortOpen(port)) return candidate;
    }
    return "";
}

/** 用系统 curl 拉取外网音频接口与文件：Node 内置 fetch 不走 Windows 系统代理，curl --proxy 稳定可靠。 */
async function curlFetchBuffer(targetUrl: string, timeoutSec = 25): Promise<Buffer> {
    const proxy = await detectLocalProxy();
    const args = ["-fsSL", "--max-time", String(timeoutSec), "-A", "InfiniteCanvas/1.0 (local studio)"];
    if (proxy) args.push("--proxy", proxy);
    args.push(targetUrl);
    return new Promise<Buffer>((resolve, reject) => {
        execFile("curl", args, { encoding: "buffer", maxBuffer: 1024 * 1024 * 32, windowsHide: true }, (error, stdout, stderr) => {
            if (error) {
                const detail = stderr ? stderr.toString("utf8").trim() : error.message;
                reject(new Error(detail || `请求失败（${error.message}）`));
                return;
            }
            resolve(Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout));
        });
    });
}

/** 常见中文影视题材词 → 精简英文高召回检索词（2 词组合，避免 Openverse 多词 AND 搜空）。 */
const CN_TO_EN: Array<[RegExp, string]> = [
    [/悬疑|谍战|侦探|暗黑|惊悚/, "dark suspense"],
    [/古风|国风|古装|权谋|武侠|笛子|古筝/, "chinese traditional"],
    [/科幻|太空|赛博|未来|宇宙/, "scifi ambient"],
    [/动作|打斗|燃|史诗|战斗/, "epic action"],
    [/治愈|温情|浪漫|文艺|钢琴|轻音乐/, "emotional piano"],
    [/反转|紧张|商战|压迫|节奏/, "dramatic tension"],
    [/雨夜|下雨|雨声|雷雨/, "rain"],
    [/咖啡馆|爵士|日常|轻松/, "jazz"],
    [/悲伤|催泪|离别|回忆/, "sad piano"],
    [/欢快|搞笑|喜剧|轻快/, "happy acoustic"],
];

const ALLOWED_AUDIO_HOSTS = [
    /(^|\.)jamendo\.com$/i,
    /(^|\.)freesound\.org$/i,
    /^upload\.wikimedia\.org$/i,
    /(^|\.)archive\.org$/i,
    /^api\.openverse\.org$/i,
];

function isAllowedAudioUrl(raw: string) {
    try {
        const parsed = new URL(raw);
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
        return ALLOWED_AUDIO_HOSTS.some((pattern) => pattern.test(parsed.hostname));
    } catch {
        return false;
    }
}

export function translateBgmQuery(raw: string) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return "cinematic underscore";
    for (const [pattern, mapped] of CN_TO_EN) {
        if (pattern.test(trimmed)) return mapped;
    }
    return trimmed;
}

type OpenverseAudio = {
    id?: string;
    title?: string;
    creator?: string;
    duration?: number;
    license?: string;
    category?: string;
    source?: string;
    url?: string;
    audio_set?: { title?: string };
    filetype?: string;
    tags?: Array<{ name?: string }>;
};

export function bgmBridge(): Plugin {
    return {
        name: "local-bgm-bridge",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                if (!url.pathname.startsWith("/local-bgm/")) return next();

                const sendJson = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };

                const host = String(req.headers.host || "");
                if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return sendJson(403, { error: "仅允许本机访问" });
                if (req.method !== "GET") return sendJson(405, { error: "method not allowed" });

                if (url.pathname === "/local-bgm/search") {
                    const rawQuery = url.searchParams.get("q") || "";
                    const category = url.searchParams.get("category") === "sound_effect" ? "sound_effect" : "music";
                    const query = translateBgmQuery(rawQuery);
                    const params = new URLSearchParams({
                        q: query,
                        page_size: "18",
                        ...(category === "music" ? { category: "music" } : {}),
                    });
                    try {
                        const raw = await curlFetchBuffer(`${OPENVERSE_API}?${params.toString()}`, 20);
                        const data = JSON.parse(raw.toString("utf8")) as { result_count?: number; results?: OpenverseAudio[] };
                        const items = (data.results || [])
                            .filter((item) => item.url && isAllowedAudioUrl(item.url))
                            .map((item) => ({
                                id: String(item.id || item.url),
                                title: String(item.title || "未命名配乐").trim(),
                                creator: String(item.creator || item.source || "CC Audio").trim(),
                                durationMs: Number(item.duration) || 0,
                                license: String(item.license || "cc").toUpperCase(),
                                source: String(item.source || "openverse"),
                                audioUrl: String(item.url),
                                proxyUrl: `/local-bgm/proxy?url=${encodeURIComponent(String(item.url))}`,
                                tags: (item.tags || []).map((tag) => String(tag?.name || "").trim()).filter(Boolean).slice(0, 12),
                            }));
                        return sendJson(200, { query, total: data.result_count || items.length, items });
                    } catch (error) {
                        return sendJson(502, { error: error instanceof Error ? error.message : "搜索配乐失败，请检查网络" });
                    }
                }

                if (url.pathname === "/local-bgm/proxy") {
                    const target = url.searchParams.get("url") || "";
                    if (!isAllowedAudioUrl(target)) return sendJson(400, { error: "不支持的音频来源地址" });
                    try {
                        const buf = await curlFetchBuffer(target, 35);
                        const lower = target.toLowerCase();
                        const contentType = lower.includes(".ogg") ? "audio/ogg" : lower.includes(".wav") ? "audio/wav" : "audio/mpeg";
                        res.writeHead(200, {
                            "Content-Type": contentType,
                            "Content-Length": String(buf.byteLength),
                            "Cache-Control": "public, max-age=3600",
                            "Accept-Ranges": "bytes",
                        });
                        res.end(buf);
                        return;
                    } catch (error) {
                        return sendJson(502, { error: error instanceof Error ? error.message : "下载音频失败" });
                    }
                }

                return sendJson(404, { error: "未知接口" });
            });
        },
    };
}
