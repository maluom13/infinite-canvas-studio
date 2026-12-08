import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";

import { dataPath } from "./runtime-paths";

/**
 * Flow Music（flowmusic.app）曲库桥接。
 *
 * 官方没有开放 API，网页版靠登录 Cookie 调 wb*.flowmusic.app。
 * 这里的做法是：把你浏览器里已登录的 Cookie 粘进来，服务端用它去读**你自己账号**的曲库，
 * 再把 audio_url 下载成本地文件交给画布。
 *
 * 边界（有意为之）：
 *   - 只读 /clips（自己的作品）与 audio_url（本来就允许下载的音频），不碰生成过程；
 *   - Cookie 只存在本机数据目录，永不出现在接口响应里；
 *   - 不做转售/批量抓取，单次最多下 20 首。
 */

const BACKEND = "https://wb.flowmusic.app";
const COOKIE_FILE = () => dataPath("flow-music", "cookie.txt");
/** 一次最多列 50 首、下 20 首，避免误操作把自己的额度/带宽打满。 */
const LIST_LIMIT = 50;
const DOWNLOAD_LIMIT = 20;

type FlowClip = {
    id: string;
    title: string;
    audioUrl: string;
    duration: number;
    imageUrl: string;
    createdAt: string;
};

function localOnly(req: { headers: Record<string, string | string[] | undefined> }) {
    const host = String(req.headers.host || "");
    return /^(127\.0\.0\.1|localhost):\d+$/.test(host) && (!req.headers.origin || req.headers.origin === `http://${host}`) && req.headers["x-canvas-local"] === "1" && req.headers["sec-fetch-site"] !== "cross-site";
}

function readCookie() {
    try {
        if (!existsSync(COOKIE_FILE())) return "";
        return readFileSync(COOKIE_FILE(), "utf8").trim();
    } catch {
        return "";
    }
}

/**
 * 用户粘贴的可能是整段 "a=1; b=2" cookie，也可能带 "Cookie:" 前缀、换行、引号。
 * 统一清一遍，否则请求头里带换行会直接 400。
 */
function normalizeCookie(raw: string) {
    return raw
        .replace(/^\s*cookie\s*:\s*/i, "")
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();
}

/** 从任意形状的 clip 对象里挑出画布需要的字段，兼容它改名后的可能字段。 */
function toFlowClip(raw: Record<string, unknown>): FlowClip | null {
    const id = String(raw.id ?? raw.clip_id ?? "");
    const audioUrl = String(raw.audio_url ?? raw.audioUrl ?? "");
    if (!id || !audioUrl) return null;
    const duration = Number(raw.duration ?? raw.duration_seconds ?? 0);
    return {
        id,
        title: String(raw.title ?? raw.name ?? "未命名"),
        audioUrl,
        duration: Number.isFinite(duration) ? duration : 0,
        imageUrl: String(raw.image_url ?? raw.imageUrl ?? ""),
        createdAt: String(raw.created_at ?? raw.createdAt ?? ""),
    };
}

async function flowFetch(url: string, cookie: string, init: RequestInit = {}) {
    const response = await fetch(url, {
        ...init,
        headers: {
            ...(init.headers || {}),
            cookie,
            origin: "https://www.flowmusic.app",
            referer: "https://www.flowmusic.app/",
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            accept: "*/*",
        },
    });
    return response;
}

/** 读曲库：GET /clips/auth-user。曲库为空/未登录时给出可读的提示，而不是 500。 */
async function listClips(cookie: string) {
    const url = `${BACKEND}/clips/auth-user?limit=${LIST_LIMIT}&offset=0&filter=generations`;
    const response = await flowFetch(url, cookie);
    if (response.status === 401 || response.status === 403) {
        throw new Error("登录已失效：重新登录 flowmusic.app，把新的 Cookie 粘进来");
    }
    if (!response.ok) throw new Error(`Flow Music 返回 ${response.status}，稍后再试`);
    const payload = (await response.json()) as { clips?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
    const list = Array.isArray(payload) ? payload : payload.clips || [];
    return list.map(toFlowClip).filter((item): item is FlowClip => Boolean(item));
}

/** 下载音频。audio_url 可能指向 storage.googleapis.com，带上 cookie 更稳。 */
async function downloadAudio(audioUrl: string, cookie: string) {
    const response = await flowFetch(audioUrl, cookie);
    if (!response.ok) throw new Error(`音频下载失败（HTTP ${response.status}）`);
    const contentType = response.headers.get("content-type") || "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error("下载到的音频是空的");
    // 有些 CDN 回 HTML 错误页，靠类型兜一下，别把网页存成音频节点
    if (contentType.includes("text/html")) throw new Error("下载到的是网页不是音频，Cookie 可能已过期");
    return { buffer, contentType: contentType.split(";")[0] || "audio/mpeg" };
}

export function flowMusicBridge(): Plugin {
    return {
        name: "local-flow-music",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                if (!url.pathname.startsWith("/local-flow-music")) return next();
                const json = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                if (!localOnly(req as never)) return json(403, { error: "仅允许本机画布访问" });

                // 状态：有没有存 Cookie
                if (url.pathname === "/local-flow-music/status") {
                    const cookie = readCookie();
                    return json(200, { saved: Boolean(cookie), hint: cookie ? "" : "还没填 Cookie：登录 flowmusic.app → F12 → Network 里任意请求，复制请求头里的 Cookie" });
                }

                // 清掉 Cookie（要排在 POST 分支前面，否则 DELETE 会被 POST 分支当成方法错误）
                if (url.pathname === "/local-flow-music/cookie" && req.method === "DELETE") {
                    try {
                        writeFileSync(COOKIE_FILE(), "", "utf8");
                    } catch {
                        /* 文件不存在就算了 */
                    }
                    return json(200, { saved: false });
                }

                // 保存 Cookie
                if (url.pathname === "/local-flow-music/cookie") {
                    if (req.method !== "POST") return json(405, { error: "method not allowed" });
                    const chunks: Buffer[] = [];
                    for await (const chunk of req) chunks.push(Buffer.from(chunk));
                    const body = Buffer.concat(chunks).toString("utf8");
                    const parsed = (() => {
                        try {
                            return JSON.parse(body) as { cookie?: string };
                        } catch {
                            return { cookie: body };
                        }
                    })();
                    const cookie = normalizeCookie(String(parsed.cookie || ""));
                    if (!cookie) return json(400, { error: "Cookie 是空的" });
                    try {
                        await mkdir(path.dirname(COOKIE_FILE()), { recursive: true });
                        writeFileSync(COOKIE_FILE(), cookie, "utf8");
                        // 存完立刻验一次，省得用户以为成功、用的时候才发现过期
                        await listClips(cookie);
                        return json(200, { saved: true, ok: true });
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "Cookie 校验失败", saved: existsSync(COOKIE_FILE()) });
                    }
                }

                const cookie = readCookie();
                if (!cookie) return json(401, { error: "还没填 Flow Music 的 Cookie" });

                // 列曲库
                if (url.pathname === "/local-flow-music/clips") {
                    try {
                        return json(200, { clips: await listClips(cookie) });
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "读取曲库失败" });
                    }
                }

                // 取音频（前端 fetch 成 blob 再存成节点）
                if (url.pathname === "/local-flow-music/audio") {
                    const audioUrl = url.searchParams.get("url") || "";
                    // 只允许下载 flowmusic 自己的地址，避免被当成任意 URL 代理
                    let host = "";
                    try {
                        host = new URL(audioUrl).hostname;
                    } catch {
                        return json(400, { error: "音频地址不合法" });
                    }
                    if (!/^([a-z0-9-]+\.)*(flowmusic\.app|googleapis\.com|googleusercontent\.com)$/i.test(host)) {
                        return json(400, { error: "只支持下载 Flow Music 的音频地址" });
                    }
                    try {
                        const { buffer, contentType } = await downloadAudio(audioUrl, cookie);
                        res.writeHead(200, { "Content-Type": contentType, "Content-Length": String(buffer.length), "Cache-Control": "no-store" });
                        res.end(buffer);
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "下载音频失败" });
                    }
                    return;
                }

                // 批量下载：一次最多 20 首，串行避免被限流
                if (url.pathname === "/local-flow-music/download") {
                    if (req.method !== "POST") return json(405, { error: "method not allowed" });
                    const chunks: Buffer[] = [];
                    for await (const chunk of req) chunks.push(Buffer.from(chunk));
                    const body = (() => {
                        try {
                            return JSON.parse(Buffer.concat(chunks).toString("utf8")) as { ids?: string[] };
                        } catch {
                            return {};
                        }
                    })();
                    const ids = (body.ids || []).slice(0, DOWNLOAD_LIMIT);
                    if (!ids.length) return json(400, { error: "没有选择歌曲" });
                    try {
                        const all = await listClips(cookie);
                        const byId = new Map(all.map((clip) => [clip.id, clip]));
                        const results: Array<{ id: string; title: string; ok: boolean; base64?: string; mimeType?: string; bytes?: number; error?: string }> = [];
                        for (const id of ids) {
                            const clip = byId.get(id);
                            if (!clip) {
                                results.push({ id, title: id, ok: false, error: "曲库里找不到这首" });
                                continue;
                            }
                            try {
                                const { buffer, contentType } = await downloadAudio(clip.audioUrl, cookie);
                                results.push({ id, title: clip.title, ok: true, base64: buffer.toString("base64"), mimeType: contentType, bytes: buffer.length });
                            } catch (error) {
                                results.push({ id, title: clip.title, ok: false, error: error instanceof Error ? error.message : "下载失败" });
                            }
                        }
                        return json(200, { results });
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "批量下载失败" });
                    }
                }

                return json(404, { error: "unknown endpoint" });
            });
        },
    };
}
