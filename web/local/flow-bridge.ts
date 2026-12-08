import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";

import { DATA_ROOT, dataPath, PROJECT_ROOT } from "./runtime-paths";

/**
 * Google Flow 通道。
 *
 * 和 Muse 一样：不是买官方 API，而是用你自己的 Google 账号登录 Flow，
 * 由本地 flow2api（MIT，逆向 Flow 网页协议）把网页能力转成 OpenAI 兼容接口。
 *
 * 画布只跟本文件说话，不直接碰 flow2api：
 * - 它只认 `/v1/chat/completions`，画布要的是 `/v1/images/*` 和 `/v1/videos`，这里做转译；
 * - API Key 留在服务端，浏览器只拿到占位串；
 * - 登录用独立 Chrome profile，登录完从 CDP 读 Cookie 直接导入，不用手抄。
 */

const flowHome = () => process.env.FLOW2API_HOME || dataPath("flow2api");
const flowPython = () => process.env.FLOW2API_PYTHON || dataPath("venvs", "flow", "Scripts", "python.exe");
const DEFAULT_PORT = Number(process.env.FLOW2API_PORT || 18620);
const CDP_PORT = Number(process.env.FLOW2API_CDP_PORT || 19403);
const profileDir = () => process.env.FLOW2API_PROFILE || dataPath("browser-profiles", "flow");
const loginUrl = "https://flow.google.com/";

const chromePath = (() => {
    const configured = process.env.FLOW2API_CHROME || process.env.CANVAS_CHROME;
    if (configured) return configured;
    const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    const candidates = roots.flatMap((root) => [
        path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
    ]);
    return candidates.find((candidate) => existsSync(candidate)) ?? "chrome";
})();

type FlowSetting = { port: number; apiKey: string; adminUser: string; adminPassword: string; proxyEnabled: boolean; proxyUrl: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 只读 setting.toml 里需要的几项；不引 TOML 解析器，格式很固定。 */
async function readSetting(): Promise<FlowSetting | null> {
    try {
        const text = await readFile(path.join(flowHome(), "config", "setting.toml"), "utf8");
        const section = (name: string) => {
            const match = new RegExp(`\\[${name}\\]([\\s\\S]*?)(?=\\n\\[|$)`, "i").exec(text);
            return match ? match[1] : "";
        };
        const pick = (block: string, key: string) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m").exec(block)?.[1] || "";
        const server = section("server");
        const global = section("global");
        const proxy = section("proxy");
        return {
            port: Number(pick(server, "port")) || DEFAULT_PORT,
            apiKey: pick(global, "api_key"),
            adminUser: pick(global, "admin_username") || "admin",
            adminPassword: pick(global, "admin_password") || "admin",
            proxyEnabled: /^\s*proxy_enabled\s*=\s*true/m.test(proxy),
            proxyUrl: pick(proxy, "proxy_url"),
        };
    } catch {
        return null;
    }
}

async function localFetch(port: number, pathname: string, init?: RequestInit & { timeout?: number }) {
    return fetch(`http://127.0.0.1:${port}${pathname}`, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(init?.timeout ?? 15000),
    });
}

async function healthy(port: number) {
    try {
        const response = await localFetch(port, "/health", { timeout: 2500 });
        return response.ok;
    } catch {
        return false;
    }
}

/** flow2api 是常驻子进程；画布退出时它会跟着走，不会在后台留孤儿。 */
let child: ReturnType<typeof spawn> | null = null;

/**
 * 上次是不是把 Flow 开着？版本更新会重启画布服务，但不会自动拉起 flow2api，
 * 结果更新完 Flow 就"变成未启动"。这里留个标记，画布启动时自动补一次。
 */
const autostartFile = () => dataPath("flow-autostart.json");

async function markAutostart(on: boolean) {
    try {
        if (on) await writeFile(autostartFile(), JSON.stringify({ at: Date.now() }), "utf8");
        else await rm(autostartFile(), { force: true });
    } catch {
        // 标记失败不影响主流程
    }
}

async function shouldAutostart() {
    try {
        await readFile(autostartFile(), "utf8");
        return true;
    } catch {
        return false;
    }
}

async function startService(): Promise<{ ok: boolean; message: string }> {
    const setting = await readSetting();
    const port = setting?.port ?? DEFAULT_PORT;
    if (await healthy(port)) return { ok: true, message: "服务已经在运行" };
    if (!existsSync(path.join(flowHome(), "main.py"))) return { ok: false, message: "还没安装 Flow 服务，请先运行安装" };
    if (!existsSync(flowPython())) return { ok: false, message: "还没安装 Flow 的 Python 环境，请先运行安装" };

    const env = { ...process.env };
    // 会话里常带 http_proxy / HTTP_PROXY 两份同值不同大小写的变量，Windows 启动子进程会因此报
    // 「字典中已添加项」。统一清掉，走 flow2api 自己的 [proxy] 配置。
    for (const key of ["http_proxy", "https_proxy", "no_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"]) delete env[key];

    try {
        child = spawn(flowPython(), ["main.py"], {
            cwd: flowHome(),
            windowsHide: true,
            env,
            stdio: ["ignore", "pipe", "pipe"],
        });
        child.stdout?.on("data", () => { });
        child.stderr?.on("data", () => { });
        child.on("exit", () => { child = null; });
    } catch (error) {
        return { ok: false, message: `启动失败：${error instanceof Error ? error.message : String(error)}` };
    }

    for (let i = 0; i < 60; i += 1) {
        await sleep(1000);
        if (await healthy(port)) return { ok: true, message: "服务已启动" };
    }
    return { ok: false, message: "等了 60 秒还没起来，看 flow2api\\flow.err" };
}

async function stopService() {
    const setting = await readSetting();
    const port = setting?.port ?? DEFAULT_PORT;
    if (child && !child.killed) {
        child.kill();
        child = null;
    }
    // 外部已经起过一份的时候，按端口找 PID 收掉（只杀监听该端口的 python）
    await new Promise<void>((resolve) => {
        execFile("netstat", ["-ano", "-p", "TCP"], { windowsHide: true }, (error, stdout) => {
            if (error) return resolve();
            const line = stdout.split(/\r?\n/).find((item) => item.includes(`:${port}`) && /LISTENING/i.test(item));
            const pid = line?.trim().split(/\s+/).pop();
            if (!pid || !/^\d+$/.test(pid)) return resolve();
            execFile("taskkill", ["/PID", pid, "/F"], { windowsHide: true }, () => resolve());
        });
    });
}

let adminToken: { value: string; at: number } | null = null;

/** 一键安装：解压随包源码 + 建 venv 装依赖，跑完面板自己就能看到。 */
let installing = false;

async function setupLog() {
    try {
        const text = await readFile(path.join(PROJECT_ROOT, "logs", "flow-setup.txt"), "utf8");
        return text.trim().split(/\r?\n/).slice(-4);
    } catch {
        return [];
    }
}

async function getAdminToken(setting: FlowSetting) {
    if (adminToken && Date.now() - adminToken.at < 30 * 60 * 1000) return adminToken.value;
    const response = await localFetch(setting.port, "/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: setting.adminUser, password: setting.adminPassword }),
        timeout: 15000,
    });
    if (!response.ok) throw new Error(`Flow 管理接口登录失败（HTTP ${response.status}），可能是之前改过密码`);
    const data = (await response.json()) as { token?: string };
    if (!data.token) throw new Error("Flow 管理接口没有返回会话");
    adminToken = { value: data.token, at: Date.now() };
    return data.token;
}

type FlowAccount = { id?: number; email?: string; credits?: number; imageEnabled?: boolean; videoEnabled?: boolean; active?: boolean };

async function listAccounts(setting: FlowSetting): Promise<FlowAccount[]> {
    const token = await getAdminToken(setting);
    const response = await localFetch(setting.port, "/api/tokens", { headers: { Authorization: `Bearer ${token}` }, timeout: 20000 });
    if (!response.ok) return [];
    const payload = (await response.json()) as { tokens?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
    const rows = Array.isArray(payload) ? payload : payload.tokens || [];
    return rows.map((row) => ({
        id: Number(row.id) || undefined,
        email: String(row.email || ""),
        credits: Number(row.credits ?? row.video_credits ?? 0) || 0,
        imageEnabled: row.image_enabled !== false,
        videoEnabled: row.video_enabled !== false,
        active: row.active !== false && row.status !== "expired",
    }));
}

/**
 * 浏览器里读 Cookie：用 CDP 的 Storage.getCookies，能拿到 httpOnly，不用手抄。
 *
 * 为什么交 **带 domain 的 JSON** 而不是 `a=1; b=2` 的扁平串：
 * flow2api 按域把 Cookie 塞进 cookie jar。扁平串丢失域信息，`.google.com` 上的 SID 与
 * `flow.google.com` 上的 OSID 会被混成同一域，重复同名值互相覆盖 —— 表现就是"登录态被重定向"。
 * 换成 Cookie-Editor 那种 JSON（domain/path/secure/httpOnly/expirationDate）后一次通过。
 */
async function readBrowserCookies(): Promise<{ payload: string; hasLogin: boolean }> {
    const version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(5000) }).then((response) => response.json()) as { webSocketDebuggerUrl?: string };
    if (!version.webSocketDebuggerUrl) throw new Error("没连上登录用的浏览器，请先点「打开登录页」");

    const result = await new Promise<{ cookies?: Array<{ name: string; value: string; domain: string; path?: string; secure?: boolean; httpOnly?: boolean; expires?: number }> }>((resolve, reject) => {
        const socket = new WebSocket(version.webSocketDebuggerUrl!);
        const timer = setTimeout(() => { try { socket.close(); } catch { } reject(new Error("读取浏览器 Cookie 超时")); }, 15000);
        socket.addEventListener("open", () => socket.send(JSON.stringify({ id: 1, method: "Storage.getCookies" })));
        socket.addEventListener("message", (event) => {
            try {
                const message = JSON.parse(String(event.data)) as { id?: number; result?: { cookies?: Array<{ name: string; value: string; domain: string }> }; error?: { message?: string } };
                if (message.id !== 1) return;
                clearTimeout(timer);
                socket.close();
                if (message.error) reject(new Error(message.error.message || "浏览器拒绝读取 Cookie"));
                else resolve(message.result || {});
            } catch { }
        });
        socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("读取浏览器 Cookie 失败")); });
    });

    const cookies = (result.cookies || []).filter((cookie) => cookie.domain.includes("google.com"));
    const hasLogin = cookies.some((cookie) => ["SID", "__Secure-1PSID", "__Secure-3PSID"].includes(cookie.name));
    const payload = JSON.stringify(cookies.map((cookie) => ({
        domain: cookie.domain,
        name: cookie.name,
        value: cookie.value,
        path: cookie.path || "/",
        secure: Boolean(cookie.secure),
        httpOnly: Boolean(cookie.httpOnly),
        ...(cookie.expires && cookie.expires > 0 ? { expirationDate: cookie.expires } : {}),
        hostOnly: !String(cookie.domain).startsWith("."),
        session: !(cookie.expires && cookie.expires > 0),
    })));
    return { payload, hasLogin };
}

/** 打开独立 profile 的 Chrome：和画布自己的登录互不干扰，登录一次长期有效。 */
async function openLoginBrowser() {
    await mkdir(profileDir(), { recursive: true });
    const setting = await readSetting();
    const args = [
        `--user-data-dir=${profileDir()}`,
        `--remote-debugging-port=${CDP_PORT}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=Translate",
        // 系统代理坏掉时 Chrome 会直接 ERR_CONNECTION_ABORTED，让人以为是画布的问题。
        // 按 flow2api 自己的 [proxy] 显式指定；没配就直连，别跟着系统代理走。
        setting?.proxyEnabled && setting.proxyUrl ? `--proxy-server=${setting.proxyUrl}` : "--no-proxy-server",
        loginUrl,
    ];
    try {
        const browser = spawn(chromePath, args, { detached: true, stdio: "ignore", windowsHide: false });
        browser.unref();
    } catch (error) {
        throw new Error(`打不开浏览器：${error instanceof Error ? error.message : String(error)}`);
    }
    return { ok: true };
}

/** 读 flow2api 里已有的账号（重复导入时用来回显邮箱/额度） */
async function listTokens(setting: FlowSetting): Promise<Array<{ email?: string; credits?: number }>> {
    const token = await getAdminToken(setting);
    const response = await localFetch(setting.port, "/api/tokens", { headers: { Authorization: `Bearer ${token}` }, timeout: 15000 });
    if (!response.ok) return [];
    const data = (await response.json().catch(() => ({}))) as { tokens?: Array<{ email?: string; credits?: number }>; items?: Array<{ email?: string; credits?: number }> } | Array<{ email?: string; credits?: number }>;
    if (Array.isArray(data)) return data;
    return data.tokens || data.items || [];
}

async function importCookies(setting: FlowSetting) {
    const { payload, hasLogin } = await readBrowserCookies();
    if (!hasLogin) throw new Error("浏览器里还没登录 Google：先在打开的窗口里登录，再点「我已登录」");
    if (!payload || payload === "[]") throw new Error("没读到 Flow 的 Cookie，确认页面已经打开 flow.google.com");
    const token = await getAdminToken(setting);
    const response = await localFetch(setting.port, "/api/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ google_cookies: payload, image_enabled: true, video_enabled: true }),
        timeout: 120000,
    });
    const result = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string; detail?: string; token?: { email?: string; credits?: number } };
    const failure = `${result.detail || ""} ${result.message || ""}`.trim();
    if (!response.ok || result.success === false) {
        // 同一个号重复点「导入」不该是红色报错：Cookie 已经验证通过，账号就在库里
        if (failure.includes("已存在")) {
            const email = /([^\s:：]+@[^\s]+)/.exec(failure)?.[1] || "";
            const existing = await listTokens(setting).catch(() => []);
            const hit = existing.find((item) => !email || item.email === email) || {};
            return { email: email || hit.email || "", credits: hit.credits ?? 0, existed: true };
        }
        throw new Error(failure || `导入失败（HTTP ${response.status}）`);
    }
    return { email: result.token?.email || "", credits: result.token?.credits ?? 0, existed: false };
}

type Part = { name: string; filename?: string; contentType: string; bytes: Buffer };

/** 只够用的 multipart 解析：按 boundary 切，字段当 utf8，文件留二进制。 */
export function parseMultipart(body: Buffer, contentType: string) {
    const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType);
    if (!boundary) return null;
    const marker = `--${(boundary[1] || boundary[2]).trim()}`;
    const raw = body.toString("binary");
    const fields: Record<string, string> = {};
    const parts: Part[] = [];
    for (const chunk of raw.split(marker).slice(1)) {
        if (!chunk.startsWith("\r\n")) continue;
        const split = chunk.indexOf("\r\n\r\n");
        if (split < 0) continue;
        const head = chunk.slice(2, split);
        const data = chunk.slice(split + 4).replace(/\r\n$/, "");
        const name = /name="([^"]*)"/i.exec(head)?.[1] || "";
        const filename = /filename="([^"]*)"/i.exec(head)?.[1];
        const type = /Content-Type:\s*([^\r\n;]+)/i.exec(head)?.[1] || "";
        if (filename === undefined) {
            fields[name] = Buffer.from(data, "binary").toString("utf8");
            continue;
        }
        if (!data.length) continue;
        parts.push({ name, filename, contentType: type, bytes: Buffer.from(data, "binary") });
    }
    return { fields, parts };
}

const extFor = (type: string, filename = "") => {
    const value = `${type} ${filename}`.toLowerCase();
    if (value.includes("png")) return "png";
    if (value.includes("webp")) return "webp";
    if (value.includes("mp4")) return "mp4";
    return "jpg";
};

/** 走 flow2api 的 chat/completions（流式），拿到最终那段 markdown。 */
async function generate(setting: FlowSetting, input: { model: string; prompt: string; images?: Part[]; timeout?: number }) {
    const content: Array<Record<string, unknown>> = [{ type: "text", text: input.prompt }];
    for (const image of input.images || []) {
        content.push({ type: "image_url", image_url: { url: `data:image/${extFor(image.contentType, image.filename)};base64,${image.bytes.toString("base64")}` } });
    }
    const response = await localFetch(setting.port, "/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${setting.apiKey}` },
        body: JSON.stringify({ model: input.model, stream: true, messages: [{ role: "user", content }] }),
        timeout: input.timeout ?? 10 * 60 * 1000,
    });
    if (!response.ok || !response.body) {
        const detail = await response.text().catch(() => "");
        throw new Error(readError(detail) || `Flow 返回 HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let text = "";
    let failure = "";
    while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const data = trimmed.slice(5).trim();
            if (!data || data === "[DONE]") continue;
            try {
                const event = JSON.parse(data) as { error?: { message?: string }; choices?: Array<{ delta?: { content?: string } }> };
                if (event.error?.message) failure = event.error.message;
                const delta = event.choices?.[0]?.delta?.content;
                if (delta) text += delta;
            } catch { }
        }
    }
    if (failure) throw new Error(failure);
    return text;
}


/** 用系统 curl 探一次：Chrome 里看到 ERR_CONNECTION_ABORTED 时，得能分清是代理挂了还是 Google 到不了。 */
function probeFlow(direct: boolean, proxy?: string) {
    return new Promise<{ ok: boolean; status: string; ms: number }>((resolve) => {
        const started = Date.now();
        const args = ["-sS", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-m", "6", "-w", "%{http_code}"];
        if (direct) args.push("--noproxy", "*");
        else args.push("-x", proxy || "");
        args.push("https://flow.google.com/");
        execFile("curl", args, { windowsHide: true, timeout: 15000 }, (error, stdout) => {
            const code = String(stdout || "").trim();
            resolve({ ok: !error && /^[23]/.test(code), status: code || (error ? "fail" : "unknown"), ms: Date.now() - started });
        });
    });
}

function readError(text: string) {
    if (!text) return "";
    try {
        const payload = JSON.parse(text) as { detail?: string; error?: { message?: string } | string; message?: string };
        if (typeof payload.detail === "string") return payload.detail;
        if (typeof payload.error === "string") return payload.error;
        if (payload.error && typeof payload.error === "object" && payload.error.message) return payload.error.message;
        return payload.message || "";
    } catch {
        return text.slice(0, 200);
    }
}

const IMAGE_URL = /!\[[^\]]*\]\(([^)\s]+)\)/g;
const VIDEO_URL = /<video[^>]*src=['"]([^'"]+)['"]/i;

/** 画布给的是像素尺寸，flow2api 的图片模型名带比例后缀，这里按比例换名字。 */
export function imageModelFor(model: string, size: string) {
    if (/-(landscape|portrait|square|four-three|three-four)(-\d+k)?$/i.test(model)) return model;
    const match = /^(\d+)\s*x\s*(\d+)$/i.exec(size || "");
    let suffix = "square";
    if (match) {
        const ratio = Number(match[1]) / Number(match[2]);
        if (ratio > 1.15) suffix = "landscape";
        else if (ratio < 0.87) suffix = "portrait";
    }
    const base = /image/i.test(model) ? model : "gemini-3.1-flash-image";
    return `${base.replace(/-(landscape|portrait|square)$/i, "")}-${suffix}`;
}

/** 视频模型名由家族 + 模式 + 秒数 + 方向拼出来，画布只给了模式。 */
export function videoModelFor(model: string, seconds: number, frames: number, references: number) {
    const family = /^(veo-3\.1-(?:lite|fast|quality)|omni-1\.2-flash)/i.exec(model)?.[1] || "veo-3.1-fast";
    const omni = /^omni/i.test(family);
    const portrait = /portrait|9:16/i.test(model);
    const duration = omni ? Math.min(15, Math.max(3, seconds || 8)) : Math.min(8, Math.max(4, seconds || 8));
    const suffix = `${duration}s-${portrait ? "portrait" : "landscape"}`;
    if (frames >= 2 && !omni) return `${family}-i2v-${suffix}`;
    if (frames >= 1 && !omni) return `${family}-i2v-${suffix}`;
    if (references >= 1) return omni ? `${family}-${suffix}` : `${family}-r2v-8s-${portrait ? "portrait" : "landscape"}`;
    return `${family}-${suffix}`;
}

/** 积分用量：每跑一次视频就记一笔"这次扣了多少"，攒成价目表。 */
type UsageRow = { calls: number; total: number; last: number; updatedAt: number };
type UsageBook = Record<string, UsageRow>;

const usageFile = () => dataPath("flow-usage.json");

async function readUsage(): Promise<UsageBook> {
    try {
        const raw = await readFile(usageFile(), "utf8");
        const parsed = JSON.parse(raw) as UsageBook;
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

async function writeUsage(book: UsageBook) {
    try {
        await mkdir(path.dirname(usageFile()), { recursive: true });
        await writeFile(usageFile(), JSON.stringify(book, null, 2), "utf8");
    } catch {
        // 记账失败不影响生成
    }
}

/** 当前账号剩余积分；读不到就返回 null（不把 0 当成"没额度"） */
async function creditsOf(setting: FlowSetting): Promise<number | null> {
    try {
        const list = await listTokens(setting);
        const total = list.reduce((sum, item) => sum + (Number(item.credits) || 0), 0);
        return list.length ? total : null;
    } catch {
        return null;
    }
}

/** 让服务端去 Google 刷新一次余额（生成后才准） */
async function refreshCredits(setting: FlowSetting) {
    try {
        const token = await getAdminToken(setting);
        const list = await listTokens(setting);
        for (let index = 0; index < list.length; index += 1) {
            const id = (list[index] as { id?: number }).id ?? index + 1;
            await localFetch(setting.port, `/api/tokens/${id}/refresh-credits`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, timeout: 20000 }).catch(() => undefined);
        }
    } catch {
        // 刷新失败就用旧值
    }
}

/** 记一笔：这次生成扣了多少积分 */
async function recordUsage(model: string, delta: number) {
    if (!Number.isFinite(delta) || delta < 0) return;
    const book = await readUsage();
    const row = book[model] || { calls: 0, total: 0, last: 0, updatedAt: 0 };
    book[model] = { calls: row.calls + 1, total: row.total + delta, last: delta, updatedAt: Date.now() };
    await writeUsage(book);
}

type VideoJob = { id: string; status: "queued" | "running" | "completed" | "failed"; url?: string; error?: string; model: string; createdAt: number; updatedAt: number };

const videoJobs = new Map<string, VideoJob>();

function startVideoJob(setting: FlowSetting, model: string, prompt: string, images: Part[]) {
    const id = `flow_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const job: VideoJob = { id, status: "queued", model, createdAt: Date.now(), updatedAt: Date.now() };
    videoJobs.set(id, job);
    void (async () => {
        job.status = "running";
        job.updatedAt = Date.now();
        const before = await creditsOf(setting);
        try {
            const text = await generate(setting, { model, prompt, images, timeout: 20 * 60 * 1000 });
            await refreshCredits(setting);
            const after = await creditsOf(setting);
            if (before !== null && after !== null && before >= after) void recordUsage(model, before - after);
            const url = VIDEO_URL.exec(text)?.[1] || /(https?:\/\/[^\s)'"]+\.mp4[^\s)'"]*)/i.exec(text)?.[1] || "";
            if (!url) throw new Error("Flow 没有返回视频地址，可能这一段被上游拒绝");
            job.status = "completed";
            job.url = url;
        } catch (error) {
            job.status = "failed";
            job.error = error instanceof Error ? error.message : String(error);
        } finally {
            job.updatedAt = Date.now();
        }
    })();
    return job;
}

/** 任务只留一小时，避免内存里越攒越多。 */
function sweepJobs() {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, job] of videoJobs) if (job.updatedAt < cutoff) videoJobs.delete(id);
}

export function flowBridge(): Plugin {
    return {
        name: "local-flow2api",
        configureServer(server) {
            // 启动 6 秒后检查一次：上次是开着的、现在没跑，就自动拉起来
            setTimeout(() => {
                void (async () => {
                    try {
                        if (!(await shouldAutostart())) return;
                        const setting = await readSetting();
                        if (!setting) return;
                        if (await healthy(setting.port ?? DEFAULT_PORT)) return;
                        await startService();
                    } catch {
                        // 自动恢复失败就让用户手动点「启动 Flow 服务」
                    }
                })();
            }, 6000);
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "/", "http://127.0.0.1");
                if (!url.pathname.startsWith("/flow")) return next();

                const host = req.headers.host || "";
                const origin = String(req.headers.origin || "");
                // 画布的生成请求只带 Authorization，不带 X-Canvas-Local；以前这里一刀切要求
                // 自定义头，出图/出视频全被挡成 403（面板上就显示「鉴权失败」）。
                // 现在按来源判断：同 origin 或本机无 Origin 的请求放行，跨站请求照旧拦。
                const sameOrigin = !origin || origin === `http://${host}`;
                const crossSite = req.headers["sec-fetch-site"] === "cross-site";
                if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host) || crossSite || !sameOrigin) {
                    res.writeHead(403).end();
                    return;
                }

                const json = (status: number, body: unknown) => {
                    if (res.destroyed) return;
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                const setting = await readSetting();

                try {
                    if (url.pathname === "/flow/admin") {
                        // 管理页在 18620 上，服务没起时直接跳过去只有 ERR_CONNECTION_REFUSED。
                        // 这里先把服务拉起来再跳，用户点一次就能到位。
                        const current = await readSetting();
                        if (!current || !(await healthy(current.port))) {
                            const started = await startService();
                            if (!started.ok || !current) {
                                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                                res.end(`<!doctype html><meta charset="utf-8"><title>Flow 服务没起来</title><body style="font-family:system-ui,-apple-system,'Microsoft YaHei';padding:48px;line-height:1.7;color:#333"><h2 style="margin:0 0 12px">Flow 服务没起来</h2><p>${started.message}</p><p style="opacity:.7">回到画布 → 配置 → Flow，点「启动 Flow 服务」；还不行就看 <code>logs\\flow-setup.txt</code>。</p></body>`);
                                return;
                            }
                        }
                        res.writeHead(302, { Location: `http://127.0.0.1:${current.port}/` });
                        res.end();
                        return;
                    }
                    if (url.pathname === "/flow/netcheck") {
                        const current = await readSetting();
                        const proxy = current?.proxyEnabled ? current.proxyUrl : "";
                        const [direct, viaProxy] = await Promise.all([probeFlow(true), proxy ? probeFlow(false, proxy) : Promise.resolve(null)]);
                        json(200, { direct, proxy: viaProxy, proxyUrl: proxy });
                        return;
                    }
                    if (url.pathname === "/flow/status") {
                        const installed = existsSync(path.join(flowHome(), "main.py"));
                        const running = setting ? await healthy(setting.port) : false;
                        let accounts: FlowAccount[] = [];
                        if (running && setting) accounts = await listAccounts(setting).catch(() => []);
                        json(200, {
                            installed,
                            python: existsSync(flowPython()),
                            running,
                            installing,
                            setupLog: await setupLog(),
                            port: setting?.port ?? DEFAULT_PORT,
                            accounts,
                            profile: profileDir(),
                            chrome: chromePath,
                        });
                        return;
                    }
                    if (url.pathname === "/flow/install" && req.method === "POST") {
                        if (installing) return json(200, { ok: true, message: "正在安装，稍等" });
                        if (existsSync(path.join(flowHome(), "main.py"))) return json(200, { ok: true, message: "已经装好了" });
                        installing = true;
                        const runner = spawn("powershell.exe", [
                            "-NoProfile", "-ExecutionPolicy", "Bypass",
                            "-File", path.join(PROJECT_ROOT, "tools", "setup-flow.ps1"),
                            "-Destination", PROJECT_ROOT,
                            "-DataRoot", DATA_ROOT,
                            "-Quiet",
                        ], { windowsHide: true, stdio: "ignore" });
                        runner.on("exit", () => { installing = false; });
                        runner.on("error", () => { installing = false; });
                        json(200, { ok: true, message: "已开始安装（约 1–3 分钟），这个面板会自动刷新" });
                        return;
                    }
                    if (url.pathname === "/flow/start" && req.method === "POST") {
                        const result = await startService();
                        if (result.ok) await markAutostart(true);
                        json(200, result);
                        return;
                    }
                    if (url.pathname === "/flow/stop" && req.method === "POST") {
                        await stopService();
                        await markAutostart(false);
                        json(200, { ok: true });
                        return;
                    }
                    if (url.pathname === "/flow/login" && req.method === "POST") {
                        json(200, await openLoginBrowser());
                        return;
                    }
                    if (url.pathname === "/flow/import" && req.method === "POST") {
                        if (!setting) throw new Error("还没安装 Flow 服务");
                        json(200, { ok: true, ...(await importCookies(setting)) });
                        return;
                    }
                    if (url.pathname === "/flow/accounts") {
                        if (!setting) return json(200, { accounts: [] });
                        json(200, { accounts: await listAccounts(setting) });
                        return;
                    }

                    // 下面是转发与转译：都需要服务在跑
                    if (!setting || !(await healthy(setting.port))) {
                        json(503, { error: { message: "Flow 服务没在运行，先在配置里启动" } });
                        return;
                    }

                    if (url.pathname === "/flow/usage") {
                        const setting = await readSetting();
                        const book = await readUsage();
                        const credits = setting ? await creditsOf(setting) : null;
                        json(200, {
                            credits,
                            models: Object.entries(book)
                                .map(([model, row]) => ({ model, calls: row.calls, total: row.total, last: row.last, avg: row.calls ? Math.round((row.total / row.calls) * 10) / 10 : 0, updatedAt: row.updatedAt }))
                                .sort((a, b) => b.calls - a.calls),
                        });
                        return;
                    }
                    if (url.pathname === "/flow/v1/models") {
                        const response = await localFetch(setting.port, "/v1/models", { headers: { Authorization: `Bearer ${setting.apiKey}` }, timeout: 20000 });
                        json(response.status, await response.json().catch(() => ({ data: [] })));
                        return;
                    }

                    if (url.pathname === "/flow/v1/images/generations" && req.method === "POST") {
                        const chunks: Buffer[] = [];
                        for await (const chunk of req) chunks.push(Buffer.from(chunk));
                        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { model?: string; prompt?: string; size?: string; n?: number };
                        const model = imageModelFor(String(body.model || "gemini-3.1-flash-image"), String(body.size || ""));
                        const text = await generate(setting, { model, prompt: String(body.prompt || "") });
                        const urls = [...text.matchAll(IMAGE_URL)].map((match) => match[1]);
                        if (!urls.length) throw new Error("Flow 没返回图片，可能提示词被拒绝或额度用完了");
                        json(200, { created: Math.floor(Date.now() / 1000), data: urls.map((link) => ({ url: link })) });
                        return;
                    }

                    if (url.pathname === "/flow/v1/images/edits" && req.method === "POST") {
                        const chunks: Buffer[] = [];
                        for await (const chunk of req) chunks.push(Buffer.from(chunk));
                        const parsed = parseMultipart(Buffer.concat(chunks), String(req.headers["content-type"] || ""));
                        if (!parsed) throw new Error("参考图读取失败");
                        const model = imageModelFor(String(parsed.fields.model || "gemini-3.1-flash-image"), String(parsed.fields.size || ""));
                        const text = await generate(setting, { model, prompt: String(parsed.fields.prompt || ""), images: parsed.parts });
                        const urls = [...text.matchAll(IMAGE_URL)].map((match) => match[1]);
                        if (!urls.length) throw new Error("Flow 没返回图片，可能参考图被上游拒绝");
                        json(200, { created: Math.floor(Date.now() / 1000), data: urls.map((link) => ({ url: link })) });
                        return;
                    }

                    if (url.pathname === "/flow/v1/videos" && req.method === "POST") {
                        const chunks: Buffer[] = [];
                        for await (const chunk of req) chunks.push(Buffer.from(chunk));
                        const type = String(req.headers["content-type"] || "");
                        const parsed = type.includes("multipart/form-data")
                            ? parseMultipart(Buffer.concat(chunks), type)
                            : { fields: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, string>, parts: [] as Part[] };
                        if (!parsed) throw new Error("请求解析失败");
                        const fields = parsed.fields as Record<string, string>;
                        const frames = parsed.parts.filter((part) => /first_frame|last_frame/.test(part.name));
                        const references = parsed.parts.filter((part) => /image/i.test(part.name) && !/first_frame|last_frame/.test(part.name));
                        const images = frames.length ? frames.sort((a, b) => (a.name.includes("first") ? -1 : 1) - (b.name.includes("first") ? -1 : 1)) : references;
                        const seconds = Number(fields.seconds) || 8;
                        const model = videoModelFor(String(fields.model || "veo-3.1-fast-8s-landscape"), seconds, frames.length, references.length);
                        sweepJobs();
                        const job = startVideoJob(setting, model, String(fields.prompt || ""), images.slice(0, 3));
                        json(200, { id: job.id, status: job.status, model });
                        return;
                    }

                    const videoMatch = /^\/flow\/v1\/videos\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
                    if (videoMatch) {
                        const job = videoJobs.get(videoMatch[1]);
                        if (!job) return json(404, { error: { message: "任务不存在或已过期" } });
                        json(200, {
                            id: job.id,
                            status: job.status,
                            url: job.url,
                            video_url: job.url,
                            model: job.model,
                            ...(job.error ? { error: { message: job.error } } : {}),
                        });
                        return;
                    }

                    // chat/completions 等其它 v1 接口原样转发，保留流式
                    const passthrough = await localFetch(setting.port, url.pathname.replace(/^\/flow/, "") + url.search, {
                        method: req.method,
                        headers: { "Content-Type": String(req.headers["content-type"] || "application/json"), Authorization: `Bearer ${setting.apiKey}` },
                        body: (["GET", "HEAD"].includes(req.method || "GET") ? undefined : await new Promise<Buffer>((resolve) => {
                            const chunks: Buffer[] = [];
                            req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
                            req.on("end", () => resolve(Buffer.concat(chunks)));
                        })) as unknown as BodyInit | undefined,
                        timeout: 10 * 60 * 1000,
                    });
                    res.writeHead(passthrough.status, {
                        "Content-Type": passthrough.headers.get("content-type") || "application/json",
                        "Cache-Control": "no-store",
                    });
                    if (passthrough.body) {
                        const reader = passthrough.body.getReader();
                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            res.write(Buffer.from(value));
                        }
                    }
                    res.end();
                } catch (error) {
                    json(500, { error: { message: error instanceof Error ? error.message : "Flow 请求失败" } });
                }
            });
        },
    };
}
