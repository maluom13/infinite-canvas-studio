import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Plugin } from "vite";

import { DATA_ROOT, dataPath, PROJECT_ROOT } from "./runtime-paths";

/**
 * Grok 通道（grok2api）。
 *
 * 和 Flow 同一个形态：用你自己的 Grok 账号登录网页，本地服务把网页能力转成 OpenAI 接口。
 * 区别是它本身就提供 `/v1/images/*`、`/v1/videos`，所以这里不做转译，只做转发 + 登录态导入。
 *
 * 登录：独立 Chrome profile 打开 grok.com，登录后从 CDP 读 Cookie，取 `sso` 交给
 * `/admin/api/tokens/add`。不装扩展、不手抄。
 */

const grokHome = () => process.env.GROK2API_HOME || dataPath("grok");
const grokPython = () => process.env.GROK2API_PYTHON || path.join(grokHome(), ".venv", "Scripts", "python.exe");
const DEFAULT_PORT = Number(process.env.GROK2API_PORT || 18630);
const CDP_PORT = Number(process.env.GROK2API_CDP_PORT || 19404);
/** 管理接口的钥匙从服务自带配置里读，避免跟着上游默认值漂。 */
let cachedAppKey: string | null = null;
async function appKey() {
    if (process.env.GROK2API_APP_KEY) return process.env.GROK2API_APP_KEY;
    if (cachedAppKey) return cachedAppKey;
    try {
        const text = await readFile(path.join(grokHome(), "config.defaults.toml"), "utf8");
        const match = /^\s*app_key\s*=\s*"([^"]*)"/m.exec(text);
        if (match?.[1]) {
            cachedAppKey = match[1];
            return cachedAppKey;
        }
    } catch { }
    cachedAppKey = "grok2api";
    return cachedAppKey;
}
const profileDir = () => process.env.GROK2API_PROFILE || dataPath("browser-profiles", "grok");
const loginUrl = "https://grok.com/";

const chromePath = (() => {
    const configured = process.env.GROK2API_CHROME || process.env.CANVAS_CHROME;
    if (configured) return configured;
    const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    const candidates = roots.flatMap((root) => [
        path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
    ]);
    return candidates.find((candidate) => existsSync(candidate)) ?? "chrome";
})();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function localFetch(pathname: string, init?: RequestInit & { timeout?: number }) {
    return fetch(`http://127.0.0.1:${DEFAULT_PORT}${pathname}`, {
        ...init,
        signal: init?.signal ?? AbortSignal.timeout(init?.timeout ?? 15000),
    });
}

async function healthy() {
    try {
        const response = await localFetch("/health", { timeout: 2500 });
        return response.ok;
    } catch {
        return false;
    }
}

let child: ReturnType<typeof spawn> | null = null;
let installing = false;
process.once("exit", () => killTree(child?.pid));

async function setupLog() {
    try {
        const text = await readFile(path.join(PROJECT_ROOT, "logs", "grok-setup.txt"), "utf8");
        return text.trim().split(/\r?\n/).slice(-4);
    } catch {
        return [];
    }
}

/** granian 会 fork 一个 worker：只杀父进程会留下子进程占着端口，下次启动就绑不上。 */
function killTree(pid?: number) {
    if (!pid) return;
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => { });
}

/**
 * 上游 Grok2API 用 `proxies={"http":..,"https":..}` 传代理，但 curl_cffi 带 `impersonate`
 * 时这个字典会被忽略 —— 请求悄悄变成直连，国内就是 60 秒 connect timeout。
 * `proxy=` 单值参数是好的。这里对已安装的副本做一次定点修复（幂等，只在旧写法存在时改）。
 */
async function patchGrokProxySession() {
    const file = path.join(grokHome(), "app", "dataplane", "proxy", "adapters", "session.py");
    let text = "";
    try {
        text = await readFile(file, "utf8");
    } catch {
        return;
    }
    if (!text.includes('kwargs.setdefault("proxies"')) return;
    const next = text.replace(
        /[ \t]*scheme = urlparse\(proxy_url\)\.scheme\.lower\(\)\r?\n[ \t]*if scheme\.startswith\("socks"\):\r?\n[ \t]*kwargs\.setdefault\("proxy", proxy_url\)\r?\n[ \t]*else:\r?\n[ \t]*kwargs\.setdefault\("proxies", \{"http": proxy_url, "https": proxy_url\}\)/,
        '        # 统一用 proxy= 单值：proxies= 字典在带 impersonate 时会被 curl_cffi 忽略（会直连超时）\n        kwargs.setdefault("proxy", proxy_url)',
    );
    if (next !== text) await writeFile(file, next, "utf8");
}

/** 读一下服务当前的出口设置，面板上直接显示「直连 / 代理 xxx」，省得客户猜。 */
async function egressInfo() {
    try {
        const text = await readFile(path.join(grokHome(), "data", "config.toml"), "utf8");
        const section = /\[proxy\.egress\]([\s\S]*?)(?:\n\[|$)/.exec(text)?.[1] || "";
        const mode = /^\s*mode\s*=\s*"([^"]*)"/m.exec(section)?.[1] || "direct";
        const proxy = /^\s*proxy_url\s*=\s*"([^"]*)"/m.exec(section)?.[1] || "";
        return { mode, proxy };
    } catch {
        return { mode: "direct", proxy: "" };
    }
}

async function startService(): Promise<{ ok: boolean; message: string }> {
    if (await healthy()) return { ok: true, message: "服务已经在运行" };
    if (!existsSync(path.join(grokHome(), "app", "main.py"))) return { ok: false, message: "还没安装 Grok 服务" };
    if (!existsSync(grokPython())) return { ok: false, message: "Grok 的 Python 环境还没装好" };

    // 先确认出口：直连不通就写代理，否则服务起来也用不了（21 秒后 connect timeout）
    const egress = await ensureEgressProxy();
    // 图片/视频地址改成本地：assets.grok.com 在国内既连不上、带 Cookie 取也 403
    await ensureLocalFileUrls();
    // 旧安装副本里 proxies= 写法不生效，起服务前修掉
    await patchGrokProxySession();

    const env = { ...process.env };
    // Windows 上 http_proxy / HTTP_PROXY 两份会让 Start-Process 类调用报「字典中已添加项」。
    for (const key of ["http_proxy", "https_proxy", "no_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"]) delete env[key];
    Object.assign(env, {
        SERVER_HOST: "127.0.0.1",
        SERVER_PORT: String(DEFAULT_PORT),
        SERVER_WORKERS: "1",
        ACCOUNT_STORAGE: "local",
        DATA_DIR: path.join(grokHome(), "data"),
        LOG_DIR: path.join(grokHome(), "logs"),
        GROK_APP_APP_KEY: await appKey(),
    });

    try {
        child = spawn(grokPython(), ["-m", "granian", "--interface", "asgi", "--host", "127.0.0.1", "--port", String(DEFAULT_PORT), "--workers", "1", "app.main:app"], {
            cwd: grokHome(),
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
    for (let i = 0; i < 40; i += 1) {
        await sleep(1000);
        if (await healthy()) return { ok: true, message: `服务已启动（${egress.message}）` };
    }
    return { ok: false, message: "等了 40 秒还没起来，看 grok\logs" };
}

async function stopService() {
    if (child && !child.killed) {
        killTree(child.pid);
        child = null;
    }
    // netstat 里的 PID 可能是 granian 的父进程，而父进程先退出、worker 还占着端口，
    // 按 PID 杀就成了「杀了个不存在的进程」。改成按命令行找 granian 进程树。
    await new Promise<void>((resolve) => {
        execFile(
            "powershell.exe",
            [
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -match 'granian|app\\.main:app' } | ForEach-Object { & taskkill /PID $_.ProcessId /T /F }",
            ],
            { windowsHide: true },
            () => resolve(),
        );
    });
    for (let i = 0; i < 10; i += 1) {
        await sleep(500);
        if (!(await healthy())) break;
    }
}

type GrokQuota = { remaining?: number; total?: number; window_seconds?: number };
type GrokAccount = {
    token?: string;
    pool?: string;
    status?: string;
    quota?: Record<string, GrokQuota>;
    use_count?: number;
    fail_count?: number;
    last_used_at?: number | null;
    last_fail_reason?: string | null;
    tags?: string[];
};

/** 上游的 mode key → 面板上的中文说法。顺序就是展示顺序。 */
const QUOTA_MODES: Array<{ key: string; label: string; kind: "image" | "chat" }> = [
    { key: "fast", label: "出图", kind: "image" },
    { key: "auto", label: "出图·标准", kind: "image" },
    { key: "expert", label: "出图·专家", kind: "image" },
    { key: "heavy", label: "出图·Heavy", kind: "image" },
    { key: "console", label: "对话", kind: "chat" },
];

const POOL_LABELS: Record<string, string> = {
    basic: "基础号（免费）",
    super: "SuperGrok",
    heavy: "SuperGrok Heavy",
};

/**
 * 上游 `/admin/api/tokens` 把额度裁成只剩 remaining/total，窗口被丢了。
 * 这里按上游 quota_defaults 的固定口径补回来：basic 的 fast 是每天 30，console 是每小时 20；
 * 付费号各类额度都是 2 小时一档。
 */
function windowFallback(pool: string, key: string) {
    if (key === "console") return 3600;
    return pool === "basic" ? 86400 : 7200;
}

export type GrokPublicAccount = {
    masked: string;
    pool: string;
    poolLabel: string;
    status: string;
    quotas: Array<{ key: string; label: string; kind: "image" | "chat"; remaining: number; total: number; windowSeconds: number }>;
    imageRemaining: number;
    chatRemaining: number;
    useCount: number;
    failCount: number;
    lastUsedAt: number | null;
    lastFailReason: string | null;
    tags: string[];
    canImagine: boolean;
    canVideo: boolean;
};

/** 拿完整 token 列表（只在桥内部用，不往外发）。 */
async function rawAccounts(): Promise<GrokAccount[]> {
    const response = await localFetch(`/admin/api/tokens?app_key=${encodeURIComponent(await appKey())}`, { timeout: 15000 });
    if (!response.ok) return [];
    const payload = (await response.json()) as { tokens?: GrokAccount[] };
    return payload.tokens || [];
}

/** 面板要看的账号信息：额度分模式列出来，而不是加成一个看不懂的数字。 */
function describeAccount(row: GrokAccount): GrokPublicAccount {
    const pool = row.pool || "basic";
    const quotas = QUOTA_MODES.map(({ key, label, kind }) => {
        const quota = row.quota?.[key] || {};
        return {
            key,
            label,
            kind,
            remaining: Number(quota.remaining ?? 0),
            total: Number(quota.total ?? 0),
            windowSeconds: Number(quota.window_seconds ?? 0) || windowFallback(pool, key),
        };
    }).filter((item) => item.total > 0 || item.remaining > 0);

    const imageRemaining = quotas.filter((item) => item.kind === "image").reduce((sum, item) => sum + item.remaining, 0);
    const chatRemaining = quotas.filter((item) => item.kind === "chat").reduce((sum, item) => sum + item.remaining, 0);
    const paid = pool === "super" || pool === "heavy";

    return {
        masked: row.token ? `…${row.token.slice(-6)}` : "未知账号",
        pool,
        poolLabel: POOL_LABELS[pool] || pool,
        status: row.status || "active",
        quotas,
        imageRemaining,
        chatRemaining,
        useCount: Number(row.use_count ?? 0),
        failCount: Number(row.fail_count ?? 0),
        lastUsedAt: row.last_used_at ?? null,
        lastFailReason: row.last_fail_reason ?? null,
        tags: row.tags || [],
        canImagine: imageRemaining > 0,
        canVideo: paid,
    };
}

async function listAccounts(): Promise<GrokPublicAccount[]> {
    return (await rawAccounts()).map(describeAccount);
}

/** 让上游去 grok.com 拉一次真实额度（导入时已经拉过，这里给面板一个手动按钮）。 */
async function refreshAccounts() {
    const tokens = (await rawAccounts()).map((row) => row.token).filter((token): token is string => Boolean(token));
    const query = new URLSearchParams({ app_key: await appKey() });
    if (!tokens.length) return { refreshed: 0 };
    query.set("all_manageable", "1");
    const response = await localFetch(`/admin/api/batch/refresh?${query.toString()}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokens: [] }),
        timeout: 90000,
    });
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(text.slice(0, 200) || `刷新失败（HTTP ${response.status}）`);
    }
    const payload = (await response.json().catch(() => ({}))) as { results?: unknown[] };
    return { refreshed: Array.isArray(payload.results) ? payload.results.length : tokens.length };
}

/** 从登录用的浏览器里读 Cookie，取 Grok 的 sso。 */
async function readSsoCookie(): Promise<string> {
    const version = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(5000) }).then((response) => response.json()) as { webSocketDebuggerUrl?: string };
    if (!version.webSocketDebuggerUrl) throw new Error("没连上登录用的浏览器，请先点「打开登录页」");

    const result = await new Promise<{ cookies?: Array<{ name: string; value: string; domain: string }> }>((resolve, reject) => {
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

    const cookies = (result.cookies || []).filter((cookie) => /(^|\.)grok\.com$|(^|\.)x\.com$/.test(cookie.domain));
    const sso = cookies.find((cookie) => cookie.name === "sso")?.value || "";
    if (!sso) throw new Error("浏览器里还没登录 Grok：先在打开的窗口里登录，再点「我已登录」");
    return sso;
}

async function openLoginBrowser() {
    await mkdir(profileDir(), { recursive: true });
    const args = [
        `--user-data-dir=${profileDir()}`,
        `--remote-debugging-port=${CDP_PORT}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=Translate",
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

async function importAccount() {
    const sso = await readSsoCookie();
    const response = await localFetch(`/admin/api/tokens/add?app_key=${encodeURIComponent(await appKey())}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokens: [sso], pool: "basic" }),
        timeout: 60000,
    });
    const payload = (await response.json().catch(() => ({}))) as { status?: string; count?: number; detail?: string; message?: string };
    if (!response.ok) throw new Error(payload.detail || payload.message || `导入失败（HTTP ${response.status}）`);
    return { added: payload.count ?? 1 };
}

/** 用系统 curl 探一次 grok.com，登录页打不开时能分出是网络还是别的原因。 */
function probeGrok() {
    return probeUrl();
}

function probeUrl(proxy?: string, timeoutSeconds = proxy ? 12 : 6) {
    return new Promise<{ ok: boolean; status: string; ms: number }>((resolve) => {
        const started = Date.now();
        const args = ["-sS", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-m", String(timeoutSeconds), "-w", "%{http_code}"];
        if (proxy) args.push("--proxy", proxy);
        else args.push("--noproxy", "*");
        args.push("https://grok.com/");
        execFile("curl", args, { windowsHide: true, timeout: 15000 }, (error, stdout) => {
            const code = String(stdout || "").trim();
            resolve({ ok: !error && /^[23]/.test(code), status: code || (error ? "fail" : "unknown"), ms: Date.now() - started });
        });
    });
}

/** 国内直连 grok.com 基本不通：常见的本机代理端口都试一遍。 */
const PROXY_CANDIDATES = ["http://127.0.0.1:7897", "http://127.0.0.1:7890", "http://127.0.0.1:10809", "http://127.0.0.1:1080"];

/**
 * 服务自己的出口写死在 `data/config.toml` 的 `[proxy.egress]`（默认 direct）。
 * 直连不通时它会等 21 秒后报 `Failed to connect to grok.com`，画布上就是「生成失败」。
 * 启动前先探一次：直连能用就不动配置；不能用就找一个通的本地代理写进去。
 */
async function ensureEgressProxy() {
    const direct = await probeUrl();
    if (direct.ok) {
        await writeEgress("direct", "");
        return { ok: true, message: `直连 grok.com 可用（${direct.ms}ms）` };
    }
    const envProxy = [process.env.HTTPS_PROXY, process.env.https_proxy, process.env.ALL_PROXY, process.env.all_proxy].filter(
        (value): value is string => Boolean(value && value.trim()),
    );
    const candidates = [...new Set([...envProxy, ...PROXY_CANDIDATES])];
    for (const candidate of candidates) {
        const proxied = await probeUrl(candidate);
        if (proxied.ok) {
            await writeEgress("single_proxy", candidate);
            return { ok: true, message: `直连不通，已改用代理 ${candidate}（${proxied.ms}ms）` };
        }
    }
    return { ok: false, message: "这台机器直连和常见本地代理都到不了 grok.com" };
}

/** 只改 `[proxy.egress]` 段里的 mode / proxy_url，其余配置原样保留。 */
async function writeEgress(mode: string, url: string) {
    await writeConfigKeys({ "proxy.egress": { mode: `"${mode}"`, proxy_url: `"${url}"` } });
}

/** 画布页面的地址：服务返回的本地文件 URL 要指回画布，才能被 <img>/fetch 直接取到。 */
const WEB_ORIGIN = process.env.CANVAS_WEB_ORIGIN || `http://127.0.0.1:${process.env.CANVAS_PORT || 3010}`;

/**
 * Grok 生成的图片/视频挂在 assets.grok.com 上：国内直连打不开，带账号 Cookie 用代理取也 403。
 * 让服务把成品落到本地、返回 `http://127.0.0.1:3010/grok/v1/files/...`（经画布同源转发），
 * 画布才显示得出来。
 */
async function ensureLocalFileUrls() {
    await writeConfigKeys({
        app: { app_url: `"${WEB_ORIGIN}/grok"` },
        features: { video_format: `"local_url"` },
    });
}

/** 按 `[section]` 定点替换 key，缺段就补；不认识的配置一律原样保留。 */
async function writeConfigKeys(sections: Record<string, Record<string, string>>) {
    const file = path.join(grokHome(), "data", "config.toml");
    let text = "";
    try {
        text = await readFile(file, "utf8");
    } catch {
        text = await readFile(path.join(grokHome(), "config.defaults.toml"), "utf8").catch(() => "");
    }
    if (!text) return;

    const wanted = new Map(Object.entries(sections).map(([section, values]) => [section, { ...values }]));
    const out: string[] = [];
    const flush = (section: string) => {
        const values = wanted.get(section);
        if (!values) return;
        for (const [key, raw] of Object.entries(values)) out.push(`${key} = ${raw}`);
        wanted.delete(section);
    };

    let current = "";
    for (const line of text.split(/\r?\n/)) {
        const header = /^\s*\[([^\]]+)\]\s*$/.exec(line);
        if (header) {
            flush(current);
            current = header[1].trim();
            out.push(line);
            continue;
        }
        const values = wanted.get(current);
        const key = values ? Object.keys(values).find((item) => new RegExp(`^\\s*${item}\\s*=`).test(line)) : undefined;
        if (values && key) {
            out.push(`${key} = ${values[key]}`);
            delete values[key];
            continue;
        }
        out.push(line);
    }
    flush(current);
    for (const [section, values] of wanted) {
        const entries = Object.entries(values);
        if (!entries.length) continue;
        out.push("", `[${section}]`, ...entries.map(([key, raw]) => `${key} = ${raw}`));
    }

    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, out.join("\n"), "utf8");
}

export function grokBridge(): Plugin {
    return {
        name: "local-grok",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "/", "http://127.0.0.1");
                if (!url.pathname.startsWith("/grok")) return next();

                const host = req.headers.host || "";
                const origin = String(req.headers.origin || "");
                // 画布自己发出图/出视频请求时只带 Authorization，不带 X-Canvas-Local；
                // 以前这里一刀切要求自定义头，结果所有生成请求都被挡成 403，画布显示「鉴权失败」。
                // 现在按来源判断：同一 origin（或没有 Origin 的本机请求）放行，跨站请求照旧拦。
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

                try {
                    if (url.pathname === "/grok/status") {
                        const installed = existsSync(path.join(grokHome(), "app", "main.py"));
                        const running = await healthy();
                        const accounts = running ? await listAccounts().catch(() => []) : [];
                        json(200, {
                            installed,
                            python: existsSync(grokPython()),
                            running,
                            installing,
                            setupLog: await setupLog(),
                            port: DEFAULT_PORT,
                            accounts,
                            egress: await egressInfo(),
                            // 免费号只能用 lite 出图；Pro/编辑/视频要 SuperGrok，面板据此只挂能用的模型。
                            entitlement: {
                                image: accounts.length > 0,
                                imagePro: accounts.some((account) => account.pool === "super" || account.pool === "heavy"),
                                video: accounts.some((account) => account.canVideo),
                            },
                            profile: profileDir(),
                        });
                        return;
                    }
                    if (url.pathname === "/grok/install" && req.method === "POST") {
                        if (installing) return json(200, { ok: true, message: "正在安装，稍等" });
                        if (existsSync(path.join(grokHome(), "app", "main.py"))) return json(200, { ok: true, message: "已经装好了" });
                        installing = true;
                        const runner = spawn("powershell.exe", [
                            "-NoProfile", "-ExecutionPolicy", "Bypass",
                            "-File", path.join(PROJECT_ROOT, "tools", "setup-grok.ps1"),
                            "-Destination", PROJECT_ROOT,
                            "-DataRoot", DATA_ROOT,
                            "-Quiet",
                        ], { windowsHide: true, stdio: "ignore" });
                        runner.on("exit", () => { installing = false; });
                        runner.on("error", () => { installing = false; });
                        json(200, { ok: true, message: "已开始安装（约 2–4 分钟）" });
                        return;
                    }
                    if (url.pathname === "/grok/start" && req.method === "POST") {
                        json(200, await startService());
                        return;
                    }
                    if (url.pathname === "/grok/stop" && req.method === "POST") {
                        await stopService();
                        json(200, { ok: true });
                        return;
                    }
                    if (url.pathname === "/grok/login" && req.method === "POST") {
                        json(200, await openLoginBrowser());
                        return;
                    }
                    if (url.pathname === "/grok/import" && req.method === "POST") {
                        if (!(await healthy())) throw new Error("Grok 服务没在运行，先点「启动 Grok 服务」");
                        json(200, { ok: true, ...(await importAccount()) });
                        return;
                    }
                    if (url.pathname === "/grok/accounts") {
                        json(200, { accounts: (await healthy()) ? await listAccounts().catch(() => []) : [] });
                        return;
                    }
                    if (url.pathname === "/grok/accounts/refresh" && req.method === "POST") {
                        if (!(await healthy())) throw new Error("Grok 服务没在运行，先点「启动 Grok 服务」");
                        json(200, { ok: true, ...(await refreshAccounts()), accounts: await listAccounts().catch(() => []) });
                        return;
                    }
                    if (url.pathname === "/grok/netcheck") {
                        json(200, { direct: await probeGrok() });
                        return;
                    }
                    if (url.pathname === "/grok/admin") {
                        if (!(await healthy())) {
                            const started = await startService();
                            if (!started.ok) {
                                res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                                res.end(`<!doctype html><meta charset="utf-8"><title>Grok 服务没起来</title><body style="font-family:system-ui,-apple-system,'Microsoft YaHei';padding:48px;line-height:1.7;color:#333"><h2 style="margin:0 0 12px">Grok 服务没起来</h2><p>${started.message}</p><p style="opacity:.7">回到画布 → 配置 → Grok 点「启动 Grok 服务」；还不行看 <code>logs\\grok-setup.txt</code>。</p></body>`);
                                return;
                            }
                        }
                        res.writeHead(302, { Location: `http://127.0.0.1:${DEFAULT_PORT}/admin/login` });
                        res.end();
                        return;
                    }

                    // 其余 /grok/v1/* 原样转发（它本身就是 OpenAI 兼容，不需要转译）
                    if (!(await healthy())) return json(503, { error: { message: "Grok 服务没在运行，先在配置里启动" } });
                    const target = url.pathname.replace(/^\/grok/, "") + url.search;
                    // 转发时必须带上上游的钥匙：画布发过来的是占位 key（local-session），
                    // 直接透传会被 Grok2API 判 401，画布上就显示「鉴权失败」。
                    const bodyBuffer = ["GET", "HEAD"].includes(req.method || "GET")
                        ? undefined
                        : await new Promise<Buffer>((resolve) => {
                              const chunks: Buffer[] = [];
                              req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
                              req.on("end", () => resolve(Buffer.concat(chunks)));
                          });
                    const key = await appKey();
                    // 参考图走 /images/edits：上游只接受 `image[]`（可多个），画布发的是 `image`，
                    // 直接转发会被判 422「Field required」。免费号则根本没有编辑模型，早点说清楚。
                    const isEdits = target.startsWith("/v1/images/edits");
                    if (isEdits) {
                        const pools = await listAccounts().catch(() => []);
                        const canEdit = pools.some((account) => account.pool === "super" || account.pool === "heavy");
                        if (!canEdit) {
                            return json(400, {
                                error: {
                                    message:
                                        "这台机器登录的是免费 Grok 号：参考图 / 图片编辑需要 SuperGrok（或 X Premium+）。" +
                                        "可以先去掉参考图，用纯文字出图；或到「配置 → Grok」换成付费号再试。",
                                },
                            });
                        }
                    }
                    let outBody = bodyBuffer;
                    if (isEdits && outBody) {
                        const text = outBody.toString("latin1");
                        if (text.includes('name="image"')) {
                            outBody = Buffer.from(text.split('name="image"').join('name="image[]"'), "latin1");
                        }
                    }
                    const send = () =>
                        localFetch(target, {
                            method: req.method,
                            headers: {
                                "Content-Type": String(req.headers["content-type"] || "application/json"),
                                Authorization: `Bearer ${key}`,
                            },
                            body: outBody as unknown as BodyInit | undefined,
                            timeout: 15 * 60 * 1000,
                        });
                    let upstream = await send();
                    // 代理节点抖动时上游会直接 500（connect timeout / reset）。出图、出视频各重试一次，
                    // 失败请求不会产出图片，重试不会白扣额度。
                    if (upstream.status >= 500 && req.method === "POST" && /\/(images|videos)(\/|$)/.test(target)) {
                        await upstream.body?.cancel().catch(() => { });
                        await sleep(1000);
                        upstream = await send();
                    }
                    res.writeHead(upstream.status, {
                        "Content-Type": upstream.headers.get("content-type") || "application/json",
                        "Cache-Control": "no-store",
                    });
                    if (upstream.body) {
                        const reader = upstream.body.getReader();
                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            res.write(Buffer.from(value));
                        }
                    }
                    res.end();
                } catch (error) {
                    json(500, { error: { message: error instanceof Error ? error.message : "Grok 请求失败" } });
                }
            });
        },
    };
}
