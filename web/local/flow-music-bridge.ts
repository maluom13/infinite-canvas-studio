import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";

import { dataPath } from "./runtime-paths";

/**
 * Flow Music（flowmusic.app）曲库桥接。
 *
 * 官方没有开放 API。网页版真实的接口是同源的 `/__api/...`，认证走 `Authorization: Bearer <token>`，
 * 不是 Cookie（Cookie 只用来维持网页登录态）。这里的做法是：把网页里那个 Bearer token 粘进来，
 * 服务端用它去读**你自己账号**的曲库，再把 audio_url 下载成本地文件交给画布。
 *
 * 边界（有意为之）：
 *   - 只读 /clips/auth-user（自己的作品）与 audio_url（本来就允许下载的音频），不碰生成过程；
 *   - token 只存在本机数据目录，永不出现在接口响应里；
 *   - 不做转售/批量抓取，单次最多下 20 首。
 */

const BACKEND = "https://www.flowmusic.app";
const TOKEN_FILE = () => dataPath("flow-music", "token.txt");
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

function readToken() {
    try {
        if (!existsSync(TOKEN_FILE())) return "";
        return readFileSync(TOKEN_FILE(), "utf8").trim();
    } catch {
        return "";
    }
}

/**
 * 用户粘进来的可能是：
 *   - `Bearer eyJ...`（从请求头整段复制）
 *   - `Authorization: Bearer eyJ...`
 *   - 裸 token
 *   - 带换行/引号/空格
 * 统一清成裸 token，否则请求头里带换行会直接 400。
 */
function normalizeToken(raw: string) {
    return raw
        .replace(/^\s*authorization\s*:\s*/i, "")
        .replace(/^\s*bearer\s+/i, "")
        .replace(/[\r\n\t"']+/g, "")
        .replace(/\s+/g, "")
        .trim();
}

/** 从任意形状的 clip 对象里挑出画布需要的字段，兼容它改名后的可能字段。 */
function toFlowClip(raw: Record<string, unknown>): FlowClip | null {
    const id = String(raw.id ?? raw.clip_id ?? "");
    if (!id) return null;
    // audio_url 有时直接给；没有就走服务端下载接口，那个地址需要鉴权，前端拿不到
    const audioUrl = String(raw.audio_url ?? raw.audioUrl ?? "");
    // duration 在新版里是 { status, value } 对象，老版是数字
    const rawDuration = raw.duration as unknown;
    const duration = typeof rawDuration === "object" && rawDuration !== null ? Number((rawDuration as { value?: unknown }).value ?? 0) : Number(rawDuration ?? raw.duration_seconds ?? 0);
    return {
        id,
        title: String(raw.title ?? raw.name ?? "未命名"),
        audioUrl,
        duration: Number.isFinite(duration) ? duration : 0,
        imageUrl: String(raw.image_url ?? raw.imageUrl ?? ""),
        createdAt: String(raw.created_at ?? raw.createdAt ?? ""),
    };
}

async function flowFetch(url: string, token: string, init: RequestInit = {}) {
    const response = await fetch(url, {
        ...init,
        headers: {
            ...(init.headers || {}),
            authorization: `Bearer ${token}`,
            origin: "https://www.flowmusic.app",
            referer: "https://www.flowmusic.app/",
            "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            accept: "application/json",
        },
    });
    return response;
}

/** 读曲库：GET /__api/clips/auth-user。曲库为空/未登录时给出可读的提示，而不是 500。 */
async function listClips(token: string) {
    const url = `${BACKEND}/__api/clips/auth-user?limit=${LIST_LIMIT}&offset=0&filter=generations`;
    const response = await flowFetch(url, token);
    if (response.status === 401 || response.status === 403) {
        throw new Error("登录已失效：重新登录 flowmusic.app，把新的 token 粘进来");
    }
    if (!response.ok) throw new Error(`Flow Music 返回 ${response.status}，稍后再试`);
    const payload = (await response.json()) as { clips?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
    const list = Array.isArray(payload) ? payload : payload.clips || [];
    return list.map(toFlowClip).filter((clip): clip is FlowClip => Boolean(clip));
}

/**
 * 下载音频。
 *
 * 优先走 `/__api/download/audio/<id>`：这是网页里「下载」按钮真正打的接口，
 * 需要 Bearer 鉴权。clip 里那个 `audio_url`（storage.googleapis.com）裸请求会 401，
 * 只有浏览器带着它自己的凭据才能下，所以不走它。
 */
async function downloadAudio(clip: FlowClip, token: string) {
    const response = await flowFetch(`${BACKEND}/__api/download/audio/${encodeURIComponent(clip.id)}`, token, { headers: { accept: "*/*" } });
    if (response.status === 401 || response.status === 403) {
        throw new Error("登录已失效：重新登录 flowmusic.app，把新的 token 粘进来");
    }
    if (!response.ok) throw new Error(`音频下载失败（HTTP ${response.status}）`);
    const contentType = response.headers.get("content-type") || "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) throw new Error("下载到的音频是空的");
    // 有些 CDN 回 HTML 错误页，靠类型兜一下，别把网页存成音频节点
    if (contentType.includes("text/html")) throw new Error("下载到的是网页不是音频，token 可能已过期");
    return { buffer, contentType: contentType.split(";")[0] || "audio/mp4" };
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

                // 状态：有没有存 token
                if (url.pathname === "/local-flow-music/status") {
                    const token = readToken();
                    return json(200, { saved: Boolean(token), hint: token ? "" : "还没填 token：登录 flowmusic.app → F12 → Network 里任意 __api 请求，复制请求头里的 Authorization" });
                }

                // 清掉 token（要排在 POST 分支前面，否则 DELETE 会被 POST 分支当成方法错误）
                if (url.pathname === "/local-flow-music/token" && req.method === "DELETE") {
                    try {
                        writeFileSync(TOKEN_FILE(), "", "utf8");
                    } catch {
                        /* 文件不存在就算了 */
                    }
                    return json(200, { saved: false });
                }

                // 保存 token
                if (url.pathname === "/local-flow-music/token") {
                    if (req.method !== "POST") return json(405, { error: "method not allowed" });
                    const chunks: Buffer[] = [];
                    for await (const chunk of req) chunks.push(Buffer.from(chunk));
                    const body = Buffer.concat(chunks).toString("utf8");
                    const parsed = (() => {
                        try {
                            return JSON.parse(body) as { token?: string; cookie?: string };
                        } catch {
                            return { token: body };
                        }
                    })();
                    // 兼容旧版前端字段名 cookie
                    const token = normalizeToken(String(parsed.token || parsed.cookie || ""));
                    if (!token) return json(400, { error: "token 是空的" });
                    try {
                        await mkdir(path.dirname(TOKEN_FILE()), { recursive: true });
                        writeFileSync(TOKEN_FILE(), token, "utf8");
                        // 存完立刻验一次，省得用户以为成功、用的时候才发现过期
                        await listClips(token);
                        return json(200, { saved: true, ok: true });
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "token 校验失败", saved: existsSync(TOKEN_FILE()) });
                    }
                }

                const token = readToken();
                if (!token) return json(401, { error: "还没填 Flow Music 的 token" });

                // 列曲库
                if (url.pathname === "/local-flow-music/clips") {
                    try {
                        return json(200, { clips: await listClips(token) });
                    } catch (error) {
                        return json(400, { error: error instanceof Error ? error.message : "读取曲库失败" });
                    }
                }

                // 取音频（前端 fetch 成 blob 再存成节点）
                if (url.pathname === "/local-flow-music/audio") {
                    const clipId = url.searchParams.get("id") || "";
                    if (!clipId) return json(400, { error: "缺少歌曲 id" });
                    try {
                        const { buffer, contentType } = await downloadAudio({ id: clipId, title: "", audioUrl: "", duration: 0, imageUrl: "", createdAt: "" }, token);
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
                        const all = await listClips(token);
                        const byId = new Map(all.map((clip) => [clip.id, clip]));
                        const results: Array<{ id: string; title: string; ok: boolean; base64?: string; mimeType?: string; bytes?: number; error?: string }> = [];
                        for (const id of ids) {
                            const clip = byId.get(id);
                            if (!clip) {
                                results.push({ id, title: id, ok: false, error: "曲库里找不到这首" });
                                continue;
                            }
                            try {
                                const { buffer, contentType } = await downloadAudio(clip, token);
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
