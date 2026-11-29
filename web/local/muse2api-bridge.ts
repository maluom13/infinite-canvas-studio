/**
 * Muse2API 接入：让画布的「Muse」面板直接管理 Muse2API 的账号，并让 Muse 模型
 * 出现在画布的模型下拉里。
 *
 * 背景：画布原来的 Muse 面板只认闭源 MuseCanvas 的私有协议（install.json → 池 + 协议）。
 * Muse2API 是标准 OpenAI 接口、账号靠浏览器会话导入，两者不通。结果用户明明跑着
 * Muse2API，面板里却只看到「未启用」，模型下拉里也没有 Muse。
 *
 * 这里补四个端点：
 *   GET  /muse2api/probe     探测 Muse2API 是否在跑，顺便报告密钥能不能自动读到
 *   GET  /muse2api/accounts  账号列表（含额度、有效期，已整理成前端好用的形状）
 *   POST /muse2api/login     启动官方登录助手，弹一个独立浏览器让用户登录
 *   POST /muse2api/quota     实时读某个账号的额度（打开 muse.ai 设置面板，约 10-20 秒）
 *   任意 /muse2api/v1/*      转发到 Muse2API 的 /v1/*，在其中注入 Bearer 密钥
 *
 * 为什么 /v1 也走本地转发：密钥是 Muse2API 自己的凭据，用户不该看到、也不该在画布里
 * 手填。转发时由本地服务补上 Authorization，前端拿到的渠道配置里只有占位串。
 * 顺带把返回里的媒体绝对地址改写成本机画布地址，避免视频结果被跨域/鉴权挡住。
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, resolve } from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { parseMultipart, videoRequestFromMultipart } from "./multipart-video";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..", "..");

const DEFAULT_BASE = "http://127.0.0.1:18610";
/** 渠道在前端用的地址前缀，由下面的中间件转发到 Muse2API。 */
const PROXY_MOUNT = "/muse2api/v1";

function reply(res: ServerResponse, status: number, payload: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
}

/** 只允许转发到本机地址，避免变成任意 URL 代理。 */
function safeBase(input: unknown): string | null {
    const raw = typeof input === "string" && input.trim() ? input.trim() : DEFAULT_BASE;
    try {
        const url = new URL(raw);
        if (!["http:", "https:"].includes(url.protocol)) return null;
        if (!["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(url.hostname)) return null;
        return url.origin + url.pathname.replace(/\/+$/, "");
    } catch {
        return null;
    }
}

function readHeader(req: IncomingMessage, name: string): string {
    const value = req.headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] || "" : value || "";
}

/** 只有本机画布能用这些端点：密钥不出本机。 */
function isLocalRequest(req: IncomingMessage) {
    const host = req.headers.host || "";
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)) return false;
    const origin = req.headers.origin;
    if (origin && origin !== `http://${host}`) return false;
    if (req.headers["sec-fetch-site"] === "cross-site") return false;
    if (req.method !== "GET" && origin !== `http://${host}`) return false;
    return true;
}

function readEnv(home: string | null): Record<string, string> {
    if (!home) return {};
    try {
        const text = readFileSync(resolve(home, ".env"), "utf8");
        const out: Record<string, string> = {};
        for (const line of text.split(/\r?\n/)) {
            const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
            if (match) out[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
        }
        return out;
    } catch {
        return {};
    }
}

/**
 * 从 Muse2API 自己的 .env 里读管理密钥。
 *
 * 这个 Key 是 Muse2API 的内部凭据（它自己生成的 m2a_ 串），用户根本不该看到，
 * 更不该让他在画布里手填一遍。既然画布能定位到它的安装目录，就直接读。
 */
function readMuse2apiKey(home: string | null): string {
    return readEnv(home).MUSE2API_KEY || "";
}

/** 端口也按它自己的配置来：改了端口不至于整套失效。 */
function resolveMuse2apiBase(home: string | null): string {
    const env = readEnv(home);
    const port = Number(env.MUSE2API_PORT || 18610);
    const host = env.MUSE2API_HOST && !["0.0.0.0", "::"].includes(env.MUSE2API_HOST) ? env.MUSE2API_HOST : "127.0.0.1";
    return Number.isInteger(port) && port > 0 ? `http://${host}:${port}` : DEFAULT_BASE;
}

/**
 * 所有可能是 Muse2API 安装目录的地方，按可信度排序。
 *
 * 注意顺序：安装包装的那份在 `程序目录\muse2api`，必须排在「上一级目录」之前。
 * 以前只找 `程序目录\..\muse2api`，结果新装的机器永远找不到自己那份，
 * 反而读到别处旧安装的 .env，密钥对不上，面板就报「密钥不被接受」。
 */
function listMuse2apiHomes(): string[] {
    const candidates = [
        process.env.MUSE2API_HOME || "",
        resolve(projectRoot, "muse2api"),
        resolve(projectRoot, "..", "muse2api"),
        "D:\\muse2api",
        "D:\\CodexOutputs\\muse2api",
        resolve(process.env.USERPROFILE || "", "muse2api"),
    ].filter(Boolean);

    const homes: string[] = [];
    const seen = new Set<string>();
    const add = (dir: string) => {
        if (!dir) return;
        const lowered = dir.toLowerCase();
        if (seen.has(lowered)) return;
        seen.add(lowered);
        if (existsSync(resolve(dir, "tools", "get_muse_cookie.py"))) homes.push(dir);
    };

    for (const dir of candidates) add(dir);

    // 再扫常见盘：根目录下的 muse2api，以及一层子目录里的 muse2api（只两层，很快）
    for (const drive of ["D:\\", "E:\\", "F:\\", "C:\\"]) {
        try {
            if (!existsSync(drive)) continue;
            for (const name of readdirSync(drive)) {
                const dir = resolve(drive, name);
                add(dir);
                add(resolve(dir, "muse2api"));
            }
        } catch {
            // 盘不可读就跳过
        }
    }
    return homes;
}

/** 探测成功后记住真正对上的那份，后续读账号/登录都用它。 */
let resolvedMuse2apiHome: string | null = null;

/** 找 Muse2API 的安装目录：登录助手脚本在它下面。 */
function findMuse2apiHome(): string | null {
    if (resolvedMuse2apiHome) return resolvedMuse2apiHome;
    return listMuse2apiHomes()[0] || null;
}

type RawAccount = {
    id?: string;
    label?: string;
    enabled?: boolean;
    ok?: boolean | null;
    expires_at?: number | null;
    expires_estimated?: boolean;
    use_count?: number;
    last_used?: number | null;
    created_at?: number;
    quota?: Record<string, unknown> | null;
};

/**
 * Muse2API 自己的额度解析只认英文和繁体写法，简体界面（「免费版 / 周限额重置时间 /
 * 已使用 0%（剩余 10 亿个口令）」）会漏掉套餐、重置日、额外额度。它把面板原文放在
 * quota.raw 里，这里按中文再补一遍；中英文都试，谁有值用谁。
 */
function parseQuotaRaw(raw: string) {
    const out = {
        plan: "",
        weeklyReset: "",
        weeklyUsedPct: null as number | null,
        extraLeft: "",
        extraUsedPct: null as number | null,
        extraExpires: "",
    };
    if (!raw) return out;
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    // 设置面板前面一堆「通用 / 浏览器 / 钱包」是导航，从「使用情况」开始才算数
    const start = lines.findIndex((line) => /^(使用情况|用量|Usage)$/i.test(line));
    const body = start >= 0 ? lines.slice(start + 1) : lines;
    const plan = body.find((line) => /^(免费版|免费|基础版|专业版|团队版|企业版|Free(?:\s+plan)?|Basic|Starter|Pro|Plus|Professional|Team|Business|Enterprise|Max)$/i.test(line));
    if (plan) out.plan = plan;
    for (const line of body) {
        const reset = /^(?:周限额重置时间|每周限额重置[日期时间]*|额度重置时间)\s*[:：]?\s*(.+)$/i.exec(line) || /^Weekly limit resets? on\s+(.+)$/i.exec(line);
        if (reset && !out.weeklyReset) out.weeklyReset = reset[1].trim();
        const expires = /^(从不过期|永不过期|Never)$/i.exec(line);
        if (expires) out.extraExpires = expires[1];
        const left = /剩余\s*([^)）\n]+)/.exec(line) || /\(([^)]*(?:left|tokens left))\)/i.exec(line);
        if (left && !out.extraLeft) out.extraLeft = `剩余 ${left[1].trim()}`;
    }
    const percents = [...raw.matchAll(/(?:已使用|used)\s*([\d.]+)\s*%/gi)].map((match) => Number(match[1])).filter((value) => Number.isFinite(value));
    if (percents.length) out.weeklyUsedPct = percents[0];
    if (percents.length > 1) out.extraUsedPct = percents[1];
    return out;
}

function normalizeQuota(quota: Record<string, unknown> | null | undefined) {
    if (!quota) return null;
    const parsed = parseQuotaRaw(typeof quota.raw === "string" ? quota.raw : "");
    const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : "");
    const num = (value: unknown) => (typeof value === "number" ? value : null);
    return {
        plan: text(quota.plan) || parsed.plan,
        weeklyUsedPct: num(quota.weekly_used_pct) ?? parsed.weeklyUsedPct,
        weeklyReset: text(quota.weekly_reset) || parsed.weeklyReset,
        extraLeft: text(quota.extra_left) || parsed.extraLeft,
        extraUsedPct: num(quota.extra_used_pct) ?? parsed.extraUsedPct,
        extraExpires: text(quota.extra_expires) || parsed.extraExpires,
        checkedAt: num(quota.checked_at),
    };
}

/** 把 Muse2API 的账号字段整理成前端要的形状：状态、有效期、额度都在一处。 */
function normalizeAccount(account: RawAccount) {
    const expiresAt = typeof account.expires_at === "number" ? account.expires_at : null;
    const expired = Boolean(expiresAt && expiresAt * 1000 <= Date.now());
    const status = account.enabled === false ? "disabled" : expired ? "expired" : account.ok === false ? "error" : account.ok === true ? "ok" : "unknown";
    return {
        id: account.id || "",
        label: account.label || "",
        enabled: account.enabled !== false,
        status,
        ready: Boolean(account.enabled !== false && !expired && account.ok !== false),
        expiresAt,
        expiresEstimated: Boolean(account.expires_estimated),
        useCount: typeof account.use_count === "number" ? account.use_count : 0,
        lastUsed: typeof account.last_used === "number" ? account.last_used : null,
        quota: normalizeQuota(account.quota),
    };
}

async function callAdmin(base: string, key: string, path: string, init?: RequestInit, timeoutMs = 8000) {
    return fetch(`${base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${key}`, ...(init?.headers || {}) },
        signal: AbortSignal.timeout(timeoutMs),
    });
}

export function muse2apiBridge(): Plugin {
    return {
        name: "lingjing-muse2api-bridge",
        configureServer(server) {
            // 探测：用来判断面板该显示哪一套、模型要不要接进来
            server.middlewares.use("/muse2api/probe", async (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const homes = listMuse2apiHomes();
                const base = safeBase(new URL(req.url || "/", "http://localhost").searchParams.get("base")) || resolveMuse2apiBase(homes[0] || null);
                if (!base) return reply(res, 400, { error: "只支持本机地址" });

                // 只看 /healthz 会被同端口的别的服务骗过去（MuseCanvas 也占 18610），
                // 所以还要走一次管理接口；而且机器上可能装了两份 Muse2API，
                // 逐个用各自的密钥试，谁能过就用谁，别让客户自己去猜是哪一份。
                let available = false;
                try {
                    const health = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1500) });
                    available = health.ok;
                } catch {
                    available = false;
                }

                let keyOk = false;
                let home: string | null = homes[0] || null;
                let reason = available ? "" : "offline";
                const tried: Array<{ home: string; keyHead: string; status: string }> = [];

                if (!available) {
                    reason = "offline";
                } else if (!homes.length) {
                    reason = "no-key";
                } else {
                    for (const dir of homes) {
                        const key = readMuse2apiKey(dir);
                        if (!key) {
                            tried.push({ home: dir, keyHead: "", status: "no-key" });
                            continue;
                        }
                        const keyHead = key.slice(0, 8);
                        try {
                            const probe = await callAdmin(base, key, "/admin/accounts");
                            if (probe.ok) {
                                keyOk = true;
                                home = dir;
                                resolvedMuse2apiHome = dir;
                                reason = "";
                                break;
                            }
                            tried.push({ home: dir, keyHead, status: String(probe.status) });
                            if (probe.status === 401 || probe.status === 403) reason = "key-rejected";
                            else if (probe.status === 404) reason = "not-muse2api";
                            else reason = `http-${probe.status}`;
                        } catch {
                            tried.push({ home: dir, keyHead, status: "error" });
                            reason = "unreachable";
                        }
                    }

                    // 401 也可能是「18610 上根本不是 Muse2API」，用模型列表再确认一次
                    if (!keyOk && reason === "key-rejected") {
                        try {
                            const models = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(2000) });
                            const text = await models.text();
                            if (!/muse-(image|video|spark)/i.test(text)) reason = "not-muse2api";
                        } catch {
                            // 拿不到模型列表就保留原判断
                        }
                    }
                }

                // 只告诉前端「密钥有没有自动拿到」，不把密钥本身吐给页面
                return reply(res, 200, {
                    available,
                    base,
                    home,
                    hasKey: homes.some((dir) => Boolean(readMuse2apiKey(dir))),
                    keyOk,
                    reason,
                    tried,
                });
            });

            // 账号列表：密钥后端自己读，前端不用填
            server.middlewares.use("/muse2api/accounts", async (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const home = findMuse2apiHome();
                const base = safeBase(params.get("base")) || resolveMuse2apiBase(home);
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                const key = readMuse2apiKey(home);
                if (!key) return reply(res, 400, { error: "读不到 Muse2API 的密钥（它的目录里没有 .env）。请确认 Muse2API 已正确安装。" });
                try {
                    const response = await callAdmin(base, key, "/admin/accounts");
                    const payload = (await response.json().catch(() => ({}))) as { accounts?: RawAccount[]; stats?: Record<string, unknown>; detail?: string };
                    if (!response.ok) return reply(res, response.status, { error: payload?.detail || `Muse2API 返回 ${response.status}` });
                    const accounts = (payload.accounts || []).map(normalizeAccount);
                    return reply(res, 200, {
                        accounts,
                        stats: {
                            total: accounts.length,
                            ready: accounts.filter((account) => account.ready).length,
                            expired: accounts.filter((account) => account.status === "expired").length,
                            error: accounts.filter((account) => account.status === "error").length,
                        },
                    });
                } catch (error) {
                    return reply(res, 502, { error: `连不上 Muse2API：${error instanceof Error ? error.message : String(error)}` });
                }
            });

            // 实时额度：Muse2API 要真的打开一次 muse.ai 设置面板，慢，所以单独一个接口
            server.middlewares.use("/muse2api/quota", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const home = findMuse2apiHome();
                const base = safeBase(params.get("base")) || resolveMuse2apiBase(home);
                const id = (params.get("id") || "").trim();
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                if (!id) return reply(res, 400, { error: "缺少账号 id" });
                const key = readMuse2apiKey(home);
                if (!key) return reply(res, 400, { error: "读不到 Muse2API 的密钥（它的目录里没有 .env）。" });
                try {
                    const response = await callAdmin(base, key, `/admin/accounts/${encodeURIComponent(id)}/quota`, { method: "POST" }, 120000);
                    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown> & { detail?: string };
                    if (!response.ok) return reply(res, response.status, { error: payload?.detail || `读额度失败（HTTP ${response.status}）` });
                    return reply(res, 200, { ok: true, quota: normalizeQuota(payload) });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    return reply(res, 502, { error: /timeout|aborted/i.test(message) ? "读额度超时（Muse 面板没响应），稍后再试一次。" : `读额度失败：${message}` });
                }
            });

            // 弹登录：启动官方助手脚本，它会开一个独立浏览器等用户登录
            server.middlewares.use("/muse2api/login", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const home = findMuse2apiHome();
                const base = safeBase(params.get("base")) || resolveMuse2apiBase(home);
                const label = params.get("label") || "";
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                const key = readMuse2apiKey(home);
                if (!key) return reply(res, 400, { error: "读不到 Muse2API 的密钥（它的目录里没有 .env）。请确认 Muse2API 已正确安装。" });

                if (!home) {
                    return reply(res, 400, {
                        error: "没找到 Muse2API 的安装目录（里面应有 tools/get_muse_cookie.py）。请到 Muse2API 目录里双击「Muse登录-添加账号.cmd」。",
                    });
                }

                const python = resolve(home, "venv", "Scripts", "python.exe");
                const exe = existsSync(python) ? python : "python";
                const script = resolve(home, "tools", "get_muse_cookie.py");
                const args = [script, "--base", base, "--key", key];
                if (label) args.push("--label", label);

                try {
                    const child = spawn(exe, args, {
                        cwd: home,
                        detached: true,
                        stdio: "ignore",
                        windowsHide: false,
                        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
                    });
                    child.unref();
                    return reply(res, 200, { ok: true, message: "已打开登录窗口，登录完成后账号会自动出现", home });
                } catch (error) {
                    return reply(res, 500, { error: `启动登录窗口失败：${String(error)}` });
                }
            });

            // /muse2api/v1/* → Muse2API 的 /v1/*，在这里补上 Bearer 密钥。
            // 前端的渠道只需要填 /muse2api/v1，密钥永远不进浏览器。
            server.middlewares.use(PROXY_MOUNT, (req, res) => {
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const home = findMuse2apiHome();
                const base = resolveMuse2apiBase(home);
                const key = readMuse2apiKey(home);
                if (!key) return reply(res, 400, { error: "读不到 Muse2API 的密钥（它的目录里没有 .env）。请确认 Muse2API 已正确安装。" });
                const suffix = req.url || "/";
                // 挂载点 /muse2api/v1 被去掉后，剩下的就是 Muse2API 的 /v1 后面的路径
                const target = `${base}/v1${suffix.startsWith("/") ? suffix : `/${suffix}`}`;
                const open = (jsonBody?: string) => {
                    const headers: Record<string, string | string[]> = { Authorization: `Bearer ${key}` };
                    if (jsonBody !== undefined) {
                        headers["content-type"] = "application/json";
                        headers["content-length"] = String(Buffer.byteLength(jsonBody));
                    } else {
                        for (const name of ["content-type", "accept", "range", "content-length"]) {
                            const value = req.headers[name];
                            if (value) headers[name] = value;
                        }
                    }
                    const upstream = httpRequest(target, { method: req.method, headers }, (response) => {
                        const contentType = String(response.headers["content-type"] || "application/octet-stream");
                        const status = response.statusCode || 502;
                        if (contentType.includes("application/json")) {
                            const chunks: Buffer[] = [];
                            response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
                            response.on("error", () => { if (!res.writableEnded) reply(res, 502, { error: "Muse2API 响应中断" }); });
                            response.on("end", () => {
                                let body = Buffer.concat(chunks).toString("utf8");
                                // 结果里的媒体地址是 Muse2API 自己的绝对地址，浏览器直接取会被鉴权挡住；
                                // 改写成画布同源地址，走本中间件再带一次密钥。
                                const host = req.headers.host || "";
                                body = body
                                    .replaceAll(`${base}/v1/`, `http://${host}${PROXY_MOUNT}/`)
                                    .replaceAll(`"/v1/media/`, `"http://${host}${PROXY_MOUNT}/media/`)
                                    .replaceAll(`"/v1/videos/`, `"http://${host}${PROXY_MOUNT}/videos/`);
                                res.statusCode = status;
                                res.setHeader("Content-Type", contentType);
                                res.setHeader("Cache-Control", "no-store");
                                res.end(body);
                            });
                            return;
                        }
                        res.statusCode = status;
                        res.setHeader("Content-Type", contentType);
                        res.setHeader("Cache-Control", "no-store");
                        if (response.headers["content-range"]) res.setHeader("Content-Range", response.headers["content-range"]);
                        if (response.headers["content-length"]) res.setHeader("Content-Length", response.headers["content-length"]);
                        pipeline(response, res, () => undefined);
                    });
                    upstream.on("error", (error) => {
                        if (!res.headersSent) reply(res, 503, { error: `连不上 Muse2API：${error.message}` });
                        else res.destroy();
                    });
                    res.on("close", () => { if (!res.writableEnded) upstream.destroy(); });
                    if (jsonBody !== undefined) upstream.end(jsonBody);
                    else req.pipe(upstream);
                };

                // 画布按 OpenAI 习惯用 multipart 传视频（图片是文件），Muse2API 的
                // /v1/videos 只认 JSON。这里拆开重拼，否则永远 422。
                const contentType = String(req.headers["content-type"] || "");
                const isMultipartVideo = req.method === "POST" && /^\/(?:videos|videos\/generations)(?:[?#]|$)/.test(suffix) && contentType.includes("multipart/form-data");
                if (isMultipartVideo) {
                    const chunks: Buffer[] = [];
                    let size = 0;
                    let rejected = false;
                    req.on("data", (chunk: Buffer) => {
                        if (rejected) return;
                        size += chunk.length;
                        if (size > 64 * 1024 * 1024) {
                            rejected = true;
                            reply(res, 413, { error: "参考素材太大（超过 64MB），请减少图片数量或压缩后再试。" });
                            req.destroy();
                            return;
                        }
                        chunks.push(Buffer.from(chunk));
                    });
                    req.on("end", () => {
                        if (rejected) return;
                        try {
                            const parts = parseMultipart(Buffer.concat(chunks), contentType);
                            open(JSON.stringify(videoRequestFromMultipart(parts, "muse-video")));
                        } catch (error) {
                            reply(res, 400, { error: `视频请求解析失败：${error instanceof Error ? error.message : String(error)}` });
                        }
                    });
                    return;
                }
                open();
            });
        },
    };
}
