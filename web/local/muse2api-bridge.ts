import { isMuseAccountUsable, hasMuseExtraQuota, isWeeklyQuotaExhausted } from "../src/lib/muse-account-health";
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
import { cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect } from "node:net";
import { dirname, relative, resolve } from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { parseMultipart, videoRequestFromMultipart } from "./multipart-video";
import { detectLegacyMuse, isolateLegacyMuse } from "./legacy-muse";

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
    // 先看稳定数据目录：客户重装/覆盖程序目录后，账号和密钥都还在那里
    return readEnv(museDataHome()).MUSE2API_KEY || readEnv(home).MUSE2API_KEY || "";
}

/** 端口也按它自己的配置来：改了端口不至于整套失效。数据目录优先。 */
function resolveMuse2apiBase(home: string | null): string {
    const env = { ...readEnv(home), ...readEnv(museDataHome()) };
    const port = Number(env.MUSE2API_PORT || 18610);
    const host = env.MUSE2API_HOST && !["0.0.0.0", "::"].includes(env.MUSE2API_HOST) ? env.MUSE2API_HOST : "127.0.0.1";
    return Number.isInteger(port) && port > 0 ? `http://${host}:${port}` : DEFAULT_BASE;
}

/**
 * 常见的安装位置，按可信度排序。顺序很重要：安装包装的那份在 `程序目录\muse2api`，
 * 必须排在「上一级目录」之前。以前只找 `程序目录\..\muse2api`，结果新装的机器
 * 永远找不到自己那份，反而读到别处旧安装的 .env，密钥对不上。
 */
function knownMuse2apiCandidates(): string[] {
    return [
        process.env.MUSE2API_HOME || "",
        resolve(projectRoot, "muse2api"),
        resolve(projectRoot, "..", "muse2api"),
        "D:\\muse2api",
        "D:\\CodexOutputs\\muse2api",
        resolve(process.env.USERPROFILE || "", "muse2api"),
    ].filter(Boolean);
}

function listMuse2apiHomes(): string[] {
    const candidates = knownMuse2apiCandidates();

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

/**
 * 哪一份能直接启动（有 venv）。
 *
 * 客户机器上一般只有程序目录里那份；但开发机、或者以前自己装过的人，Muse2API 可能
 * 在别处。这时要能认出「已经有一份能跑的」，而不是让用户再装一份、两个抢 18610。
 */
function findStartableHome(): string | null {
    const hasVenv = (dir: string) => existsSync(resolve(dir, "venv", "Scripts", "python.exe"));
    for (const dir of knownMuse2apiCandidates()) {
        if (existsSync(resolve(dir, "app.py")) && hasVenv(dir)) return dir;
    }
    return listMuse2apiHomes().find(hasVenv) || null;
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
    note?: string;
    expires_at?: number | null;
    expires_estimated?: boolean;
    use_count?: number;
    video_days?: {day:string;success:number;firstLimit?:string;atLimit?:number;timeouts?:number}[];
    weekly_video_limited_at?: number;
    last_used?: number | null;
    last_keepalive?: number | null;
    synced_at?: number | null;
    created_at?: number;
    cookie_count?: number;
    essential_ok?: boolean;
    proxy?: { server?: string; enabled?: boolean } | null;
    quota?: Record<string, unknown> | null;
    video_capabilities?: Record<string, { success?: number; failure?: number }> | null;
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
import { legacyVideoDays, weeklyVideoLimits } from "./muse-video-history";
import { dispatchTasks } from "./muse-dispatch";

function normalizeAccount(account: RawAccount) {
    const expiresAt = typeof account.expires_at === "number" ? account.expires_at : null;
    const expired = Boolean(expiresAt && expiresAt * 1000 <= Date.now());
    const status = account.enabled === false ? "disabled" : expired ? "expired" : account.ok === false ? "error" : account.ok === true ? "ok" : "unknown";
    const time = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);
    return {
        id: account.id || "",
        label: account.label || "",
        enabled: account.enabled !== false,
        status,
        ready: Boolean(account.enabled !== false && !expired && account.ok !== false),
        expiresAt,
        expiresEstimated: Boolean(account.expires_estimated),
        weeklyVideoLimitedAt: account.weekly_video_limited_at,
        videoDays: Array.isArray(account.video_days) ? account.video_days.slice(0,7).map(({day,success,firstLimit,atLimit,timeouts})=>({day,success,firstLimit,atLimit,timeouts})) : undefined,
        useCount: typeof account.use_count === "number" ? account.use_count : 0,
        lastUsed: time(account.last_used),
        // 下面这些以前全被丢掉了，面板只能显示「已用几次」——客户说信息太少就是这里
        note: typeof account.note === "string" ? account.note : "",
        createdAt: time(account.created_at),
        lastKeepalive: time(account.last_keepalive),
        syncedAt: time(account.synced_at),
        cookieCount: typeof account.cookie_count === "number" ? account.cookie_count : null,
        essentialOk: typeof account.essential_ok === "boolean" ? account.essential_ok : null,
        proxyServer: typeof account.proxy?.server === "string" ? account.proxy.server : "",
        quota: normalizeQuota(account.quota),
        videoCapabilities: account.video_capabilities && typeof account.video_capabilities === "object"
            ? account.video_capabilities
            : undefined,
    };
}

async function callAdmin(base: string, key: string, path: string, init?: RequestInit, timeoutMs = 8000) {
    return fetch(`${base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${key}`, ...(init?.headers || {}) },
        signal: AbortSignal.timeout(timeoutMs),
    });
}

/**
 * 随包带的 Muse2API 现在是什么状态。
 *
 * 客户可能把 `muse2api` 目录整块删掉（比如和别处那份撞了端口），这时旧版前端会
 * 退回 MuseCanvas 那一套面板，看起来像换了个软件。把「源码还在不在、venv 还在不在、
 * 有没有 Python」一并报给前端，让它给一个明确的「一键装回来」。
 */
function museEnvInfo() {
    const vendorDir = resolve(projectRoot, "vendor", "muse2api");
    const targetHome = resolve(projectRoot, "muse2api");
    const hasSource = existsSync(resolve(vendorDir, "app.py"));
    // 别处已经有一份能跑的（开发机、以前自己装过）：优先让它启动，不要再装第二份抢端口
    const startableHome =
        knownMuse2apiCandidates().find(
            (dir) => existsSync(resolve(dir, "app.py")) && existsSync(resolve(dir, "venv", "Scripts", "python.exe")),
        ) || "";
    const knownPython = [
        resolve(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python313", "python.exe"),
        resolve(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python312", "python.exe"),
        resolve(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python311", "python.exe"),
        resolve(process.env.LOCALAPPDATA || "", "Programs", "Python", "Python310", "python.exe"),
        resolve(process.env.ProgramFiles || "", "Python313", "python.exe"),
        resolve(process.env.ProgramFiles || "", "Python312", "python.exe"),
    ].filter(Boolean);
    return {
        targetHome,
        vendorDir,
        hasSource,
        hasHome: existsSync(resolve(targetHome, "app.py")),
        venvReady: existsSync(resolve(targetHome, "venv", "Scripts", "python.exe")),
        hasKey: Boolean(readMuse2apiKey(targetHome)),
        dataHome: museDataHome(),
        python: knownPython.find((item) => existsSync(item)) || "",
        canSetup: hasSource,
        startableHome,
        // 启动脚本在后台补齐 Muse2API 时，面板据此显示「正在准备」而不是催客户点安装
        setupRunning: backgroundSetupState().running,
    };
}

/** 进程的 pid 记到画布状态目录，停止脚本才收得掉它。 */
function canvasStateDir() {
    try {
        const config = JSON.parse(readFileSync(resolve(projectRoot, "canvas.config.json"), "utf8")) as { stateDir?: string };
        if (config.stateDir) return config.stateDir;
    } catch {
        // 没有配置文件就按默认位置找
    }
    if (process.env.CANVAS_DATA_ROOT) return process.env.CANVAS_DATA_ROOT;
    const legacy = "D:\\CodexData\\.codex\\infinite-canvas";
    if (existsSync(legacy)) return legacy;
    return resolve(process.env.LOCALAPPDATA || process.env.USERPROFILE || ".", "InfiniteCanvas");
}

/**
 * Muse2API 的账号数据（accounts.json / .env / media）放在画布数据目录，
 * 不再放程序目录。原因：一键更新只覆盖程序文件、客户也可能整目录重装，
 * 数据放里面就会「每次更新都要重新登录」。
 */
function museDataHome() {
    return resolve(canvasStateDir(), "muse2api");
}

function fileMtime(file: string) {
    try {
        return statSync(file).mtimeMs;
    } catch {
        return 0;
    }
}

function accountCount(file: string) {
    try {
        const data = JSON.parse(readFileSync(file, "utf8")) as unknown;
        if (Array.isArray(data)) return data.length;
        const list = (data as { accounts?: unknown[] } | null)?.accounts;
        return Array.isArray(list) ? list.length : 0;
    } catch {
        return 0;
    }
}

/**
 * 把旧位置（程序目录 / 别处安装）的 .env 和 data 搬到稳定目录。
 * 只在稳定目录缺东西时搬；已有账号数据绝不覆盖。优先搬「真的有账号」的那份。
 */
function ensureMuseDataHome(): string {
    const target = museDataHome();
    try {
        mkdirSync(resolve(target, "data"), { recursive: true });
        const targetEnv = resolve(target, ".env");
        const targetAccounts = resolve(target, "data", "accounts.json");

        if (!existsSync(targetEnv) || !existsSync(targetAccounts)) {
            const sources = knownMuse2apiCandidates()
                .filter((dir) => dir && resolve(dir).toLowerCase() !== resolve(target).toLowerCase())
                .map((dir) => ({ dir, env: resolve(dir, ".env"), accounts: resolve(dir, "data", "accounts.json") }))
                .filter((item) => existsSync(item.env) || existsSync(item.accounts))
                .sort((a, b) => accountCount(b.accounts) - accountCount(a.accounts) || fileMtime(b.accounts) - fileMtime(a.accounts));
            const source = sources[0];
            if (source) {
                if (!existsSync(targetEnv) && existsSync(source.env)) copyFileSync(source.env, targetEnv);
                if (!existsSync(targetAccounts) && existsSync(source.accounts)) {
                    cpSync(resolve(source.dir, "data"), resolve(target, "data"), { recursive: true, force: false });
                }
            }
        }

        if (!existsSync(targetEnv)) {
            const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
            let secret = "";
            for (let index = 0; index < 32; index += 1) secret += alphabet[Math.floor(Math.random() * alphabet.length)];
            writeFileSync(targetEnv, `MUSE2API_KEY=m2a_${secret}\r\nMUSE2API_HOST=127.0.0.1\r\nMUSE2API_PORT=18610\r\n`, "utf8");
        }
    } catch {
        // 迁移失败不阻断：退回到读程序目录那份
    }
    return target;
}

/** 读配置时以稳定目录为准，程序目录那份只作兜底。 */
function readMuseEnv(home: string | null): Record<string, string> {
    return { ...readEnv(home), ...readEnv(museDataHome()) };
}

/**
 * 启动脚本（或面板）拉起 tools/setup-muse.ps1 后，这里看它还在不在。
 * 只读锁文件 + 日志尾巴，不重复起进程：装 venv 时起两份会互相踩。
 */
function backgroundSetupState() {
    const lock = resolve(canvasStateDir(), "logs", "muse-setup.lock");
    let pid = 0;
    try {
        pid = Number(readFileSync(lock, "utf8").trim()) || 0;
    } catch {
        pid = 0;
    }
    let running = false;
    if (pid > 0) {
        try {
            process.kill(pid, 0);
            running = true;
        } catch {
            running = false;
        }
    }
    let log: string[] = [];
    try {
        log = readFileSync(resolve(projectRoot, "logs", "muse-setup.txt"), "utf8").trim().split(/\r?\n/).slice(-8);
    } catch {
        log = [];
    }
    return { running, pid, log };
}

/** 缺 venv 时用后台脚本补齐（和启动脚本走同一条路，避免两套安装逻辑）。 */
function startBackgroundSetup() {
    const current = backgroundSetupState();
    if (current.running) return current;
    const script = resolve(projectRoot, "tools", "setup-muse.ps1");
    if (!existsSync(script)) return current;
    try {
        const child = spawn(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Destination", projectRoot, "-Quiet"],
            { detached: true, stdio: "ignore", windowsHide: true },
        );
        child.unref();
        const dir = resolve(canvasStateDir(), "logs");
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, "muse-setup.lock"), String(child.pid || 0), "utf8");
        return { running: true, pid: child.pid || 0, log: current.log };
    } catch {
        return current;
    }
}

function rememberMusePid(pid: number | undefined) {
    if (!pid) return;
    try {
        const dir = canvasStateDir();
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, "muse.pid"), String(pid), "utf8");
    } catch {
        // 记不下来不影响服务本身，只是停止脚本可能收不到它
    }
}

/** 起一个子进程并等它结束：装依赖这种一次性动作，需要拿到退出码和报错原文。 */
function runCommand(exe: string, args: string[], options: { cwd?: string; timeoutMs?: number } = {}) {
    return new Promise<{ code: number | null; output: string }>((done) => {
        let output = "";
        let settled = false;
        const finish = (code: number | null) => {
            if (settled) return;
            settled = true;
            done({ code, output });
        };
        let child;
        try {
            child = spawn(exe, args, {
                cwd: options.cwd,
                windowsHide: true,
                stdio: ["ignore", "pipe", "pipe"],
                env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
            });
        } catch (error) {
            finish(-1);
            output = String(error);
            return;
        }
        const append = (chunk: Buffer) => {
            output += chunk.toString("utf8");
            if (output.length > 20000) output = output.slice(-20000);
        };
        child.stdout?.on("data", append);
        child.stderr?.on("data", append);
        const timer = setTimeout(() => {
            try {
                child.kill();
            } catch {
                // 已经退出了
            }
            finish(-1);
        }, options.timeoutMs ?? 300000);
        child.on("error", (error) => {
            clearTimeout(timer);
            append(Buffer.from(String(error)));
            finish(-1);
        });
        child.on("close", (code) => {
            clearTimeout(timer);
            finish(code);
        });
    });
}

async function findBasePython() {
    const info = museEnvInfo();
    if (info.python) return info.python;
    const launcher = await runCommand("py.exe", ["-3", "-c", "import sys;print(sys.executable)"], { timeoutMs: 15000 });
    const candidate = launcher.output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => /python\.exe$/i.test(line) && !line.includes("WindowsApps"));
    if (launcher.code === 0 && candidate) return candidate;
    const where = await runCommand("where.exe", ["python.exe"], { timeoutMs: 10000 });
    const first = where.output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => /python\.exe$/i.test(line) && !line.includes("WindowsApps"));
    return first || "";
}

/** 复制随包源码，绝不覆盖客户的 .env 和 data（那里是账号会话）。 */
function copyMuseSource(vendorDir: string, targetHome: string) {
    mkdirSync(targetHome, { recursive: true });
    cpSync(vendorDir, targetHome, {
        recursive: true,
        force: true,
        filter: (src) => {
            const rel = relative(vendorDir, src);
            if (!rel) return true;
            const first = rel.split(/[\\/]/)[0];
            if (["data", "__pycache__", ".git", "venv", ".venv", "logs"].includes(first)) return false;
            if (rel === ".env" || rel.endsWith(".pyc")) return false;
            return true;
        },
    });
}

function ensureMuseKey(home: string) {
    // 密钥跟账号一起放稳定目录：换程序文件、重装都不变
    const dataHome = ensureMuseDataHome();
    const existing = readEnv(dataHome).MUSE2API_KEY || readEnv(home).MUSE2API_KEY;
    if (existing) return existing;
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    let secret = "";
    for (let index = 0; index < 32; index += 1) secret += alphabet[Math.floor(Math.random() * alphabet.length)];
    const key = `m2a_${secret}`;
    writeFileSync(resolve(dataHome, ".env"), `MUSE2API_KEY=${key}\r\nMUSE2API_HOST=127.0.0.1\r\nMUSE2API_PORT=18610\r\n`, "utf8");
    return key;
}

/** 改端口时只动这一行，密钥和其它配置保持原样。数据目录必写，程序目录有就同步。 */
function writeMusePort(home: string, port: number) {
    const files = [resolve(museDataHome(), ".env")];
    const legacy = resolve(home, ".env");
    if (legacy !== files[0] && existsSync(legacy)) files.push(legacy);
    for (const file of files) {
        let text = "";
        try {
            text = readFileSync(file, "utf8");
        } catch {
            // 没有就新建
        }
        if (/^\s*MUSE2API_PORT\s*=/m.test(text)) {
            text = text.replace(/^\s*MUSE2API_PORT\s*=.*$/m, `MUSE2API_PORT=${port}`);
        } else {
            text = `${text}${text && !text.endsWith("\n") ? "\r\n" : ""}MUSE2API_PORT=${port}\r\n`;
        }
        writeFileSync(file, text, "utf8");
    }
}

/** 端口有没有人在听。用来判断 18610 是不是被旧 MuseCanvas 之类的程序占着。 */
function isPortListening(port: number) {
    return new Promise<boolean>((done) => {
        const socket = connect({ host: "127.0.0.1", port });
        let settled = false;
        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            done(value);
        };
        socket.setTimeout(500);
        socket.once("connect", () => finish(true));
        socket.once("timeout", () => finish(false));
        socket.once("error", () => finish(false));
    });
}

/** 从 preferred 往上找一个没被占用的端口，跳过旧 MuseCanvas 的 18611。 */
async function findFreePort(preferred: number) {
    for (let port = preferred; port < preferred + 20; port += 1) {
        if (port === 18611) continue;
        if (!(await isPortListening(port))) return port;
    }
    return 0;
}

function ensureMuseLauncher(home: string, port: number) {
    const launcher = resolve(home, "启动 Muse.cmd");
    const dataHome = ensureMuseDataHome();
    const text = [
        "@echo off",
        "chcp 65001 >nul",
        "cd /d \"%~dp0\"",
        // 手动启动也读稳定数据目录，别在这里又生出一份空账号
        `set "MUSE2API_HOME=${dataHome}"`,
        `echo 启动 Muse 服务（端口 ${port}），关掉这个窗口就停止。`,
        `"%~dp0venv\\Scripts\\python.exe" -m uvicorn app:app --host 127.0.0.1 --port ${port}`,
        "pause",
    ].join("\r\n");
    writeFileSync(launcher, text, "utf8");
    try {
        writeFileSync(resolve(home, "data-home.txt"), dataHome, "utf8");
    } catch {
        // 写不了就只靠环境变量
    }
}

async function waitHealth(base: string, attempts: number, intervalMs: number) {
    for (let index = 0; index < attempts; index += 1) {
        try {
            const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1500) });
            if (response.ok) return true;
        } catch {
            // 还没起来，继续等
        }
        if (index < attempts - 1) await new Promise((wait) => setTimeout(wait, intervalMs));
    }
    return false;
}

/**
 * 拉起 Muse 服务。
 *
 * 用 cmd 包装脚本而不是直接 spawn python：日志有地方落盘，出问题时客户能把
 * `muse2api\logs\service.log` 发过来；同时 pid 记成 cmd 的，停止脚本 /T 能连 python 一起收。
 */
async function startMuseService(home: string): Promise<{ ok: boolean; message: string }> {
    const dataHome = ensureMuseDataHome();
    const env = readMuseEnv(home);
    const configured = Number(env.MUSE2API_PORT || 18610);
    const host = env.MUSE2API_HOST && !["0.0.0.0", "::"].includes(env.MUSE2API_HOST) ? env.MUSE2API_HOST : "127.0.0.1";
    const key = env.MUSE2API_KEY || "";

    // 这个端口上跑的是不是「我们自己那份」Muse2API。
    // 旧的 MuseCanvas 也占 18610，光看 /healthz 200 会被骗过去。
    const ours = async (port: number) => {
        const base = `http://${host}:${port}`;
        if (!(await waitHealth(base, 1, 0))) return false;
        if (!key) return true;
        try {
            const probe = await callAdmin(base, key, "/admin/accounts", undefined, 4000);
            // 401/403 说明端口上的实例在运行，但它使用的是另一套密钥。
            // 以前把这种情况当成「我们的服务已启动」，后续所有请求都会继续
            // 401，用户看到的就是“启动失败”。让启动流程继续走端口冲突分支，
            // 在空闲端口拉起当前画布对应的实例，避免复用旧安装的服务。
            return probe.ok;
        } catch {
            return false;
        }
    };

    if (await ours(configured)) return { ok: true, message: `Muse 服务已经在运行（http://${host}:${configured}）` };

    // 端口被别的程序占着（最常见是残留的旧 MuseCanvas）。不要求客户去关它——
    // 换一个空闲端口起来，画布的所有请求都走本地转发，端口变了客户无感。
    let port = configured;
    let moved = false;
    if (await isPortListening(configured)) {
        const free = await findFreePort(configured + 2);
        if (!free) {
            return { ok: false, message: `${configured} 被别的程序占着，也没找到空闲端口。请关掉占用它的程序后重试。` };
        }
        port = free;
        moved = true;
        writeMusePort(home, port);
        ensureMuseLauncher(home, port);
    }
    const base = `http://${host}:${port}`;

    const python = resolve(home, "venv", "Scripts", "python.exe");
    if (!existsSync(python)) return { ok: false, message: "Muse 服务还没安装（缺少运行环境）。请先点「一键安装 Muse 通道」。" };

    // 每次启动托管 Muse2API 前，自动把随包更新的 vendor/muse2api 源码同步到运行目录（不碰 .env、data、venv），
    // 确保老用户更新画布版本后立即获得最新 engine.py 修复（如 muse.ai 改版适配）。
    const vendorDir = resolve(projectRoot, "vendor", "muse2api");
    if (existsSync(resolve(vendorDir, "engine.py")) && resolve(home).toLowerCase() === resolve(projectRoot, "muse2api").toLowerCase()) {
        try {
            copyMuseSource(vendorDir, home);
            // 旧安装可能曾残留同名模块。显式覆盖额度模块，避免 app.py 已更新但
            // video_daily.py 仍没有 weekly_video_limit，导致长视频直接报模块错误。
            const quotaModule = resolve(vendorDir, "video_daily.py");
            if (existsSync(quotaModule)) cpSync(quotaModule, resolve(home, "video_daily.py"), { force: true });
        } catch {
            // 同步失败不阻塞启动
        }
    }

    const logDir = resolve(home, "logs");
    mkdirSync(logDir, { recursive: true });
    const logFile = resolve(logDir, "service.log");
    const wrapper = resolve(logDir, "start-service.cmd");
    writeFileSync(
        wrapper,
        [
            "@echo off",
            "chcp 65001 >nul",
            `cd /d "${home}"`,
            // 账号数据固定指向画布数据目录，覆盖程序文件不会丢登录态
            `set "MUSE2API_HOME=${dataHome}"`,
            `"${python}" -m uvicorn app:app --host ${host} --port ${port} >> "${logFile}" 2>&1`,
        ].join("\r\n"),
        "utf8",
    );

    const cmdExe = resolve(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
    try {
        const child = spawn(cmdExe, ["/c", wrapper], { cwd: home, detached: true, stdio: "ignore", windowsHide: true });
        child.once("error", () => undefined);
        child.unref();
        rememberMusePid(child.pid);
    } catch (error) {
        return { ok: false, message: `启动失败：${String(error)}` };
    }

    if (await waitHealth(base, 45, 800)) {
        return {
            ok: true,
            message: moved
                ? `Muse 服务已启动（${base}）。${configured} 被别的程序占着，已自动换端口，不影响使用。`
                : `Muse 服务已启动（${base}）`,
        };
    }
    return { ok: false, message: `Muse 服务没起来。日志：${logFile}` };
}

type SetupState = { running: boolean; ok: boolean; phase: string; log: string[]; error: string };
let setupState: SetupState = { running: false, ok: false, phase: "idle", log: [], error: "" };

function setupNote(phase: string, line: string) {
    setupState.phase = phase;
    setupState.log.push(`${new Date().toLocaleTimeString("zh-CN", { hour12: false })} ${line}`);
    if (setupState.log.length > 80) setupState.log.splice(0, setupState.log.length - 80);
}

function tail(text: string, length = 600) {
    const trimmed = text.trim();
    return trimmed.length > length ? `…${trimmed.slice(-length)}` : trimmed;
}

/** 一键补齐：源码 → .env → venv → 依赖 → 启动。全程只动 muse2api 目录。 */
async function runSetup() {
    setupState = { running: true, ok: false, phase: "prepare", log: [], error: "" };
    try {
        const info = museEnvInfo();
        if (!info.hasSource) throw new Error(`安装包里没有 Muse2API 源码（${info.vendorDir}）。请重新运行一次程序目录里的 install.cmd 补齐。`);

        setupNote("copy", "复制 Muse2API 源码…");
        copyMuseSource(info.vendorDir, info.targetHome);

        setupNote("env", "生成访问密钥（只保存在本机，不用填）…");
        ensureMuseKey(info.targetHome);

        const venvPython = resolve(info.targetHome, "venv", "Scripts", "python.exe");
        if (!existsSync(venvPython)) {
            setupNote("python", "查找本机 Python…");
            const basePython = await findBasePython();
            if (!basePython) throw new Error("本机没有 Python 3。装一个 Python 3.10 以上（安装时勾选 Add python.exe to PATH）后再点一次。");
            setupNote("venv", "创建运行环境（约 10 秒）…");
            const created = await runCommand(basePython, ["-m", "venv", resolve(info.targetHome, "venv")], { cwd: info.targetHome, timeoutMs: 180000 });
            if (!existsSync(venvPython)) throw new Error(`创建运行环境失败：${tail(created.output)}`);
        }

        const depsMark = resolve(info.targetHome, "venv", ".deps-ok");
        if (!existsSync(depsMark)) {
            setupNote("deps", "安装依赖（首次约 1–2 分钟）…");
            const requirements = resolve(info.targetHome, "requirements.txt");
            let installed = await runCommand(venvPython, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "-r", requirements], { cwd: info.targetHome, timeoutMs: 600000 });
            if (installed.code !== 0) {
                setupNote("deps", "直连 PyPI 不通，换清华镜像重试…");
                installed = await runCommand(venvPython, ["-m", "pip", "install", "--disable-pip-version-check", "--quiet", "-r", requirements, "-i", "https://pypi.tuna.tsinghua.edu.cn/simple"], { cwd: info.targetHome, timeoutMs: 600000 });
            }
            if (installed.code !== 0) throw new Error(`依赖没装上（多半是网络）：${tail(installed.output)}`);
            writeFileSync(depsMark, new Date().toISOString(), "utf8");
        }

        ensureMuseLauncher(info.targetHome, Number(readEnv(info.targetHome).MUSE2API_PORT || 18610));

        setupNote("start", "启动 Muse 服务…");
        const started = await startMuseService(info.targetHome);
        if (!started.ok) throw new Error(started.message);
        resolvedMuse2apiHome = info.targetHome;
        setupNote("done", "Muse 通道已就绪");
        setupState.ok = true;
    } catch (error) {
        setupState.error = error instanceof Error ? error.message : String(error);
        setupNote("failed", setupState.error);
    } finally {
        setupState.running = false;
    }
}

export function muse2apiBridge(): Plugin {
    return {
        name: "lingjing-muse2api-bridge",
        configureServer(server) {
            const config = resolve(canvasStateDir(), "muse-check-minutes.txt");
            let minutes = 3;
            try {
                const value = Number(readFileSync(config, "utf8"));
                if ([1,2,3,4,5].includes(value)) minutes = value;
            } catch { /* first launch */ }
            let started = 0;
            let checked = 0;
            let checking = false;
            let results: string[] = [];
            async function checkMuse() {
                if (checking || Date.now() - started < minutes * 60000) return;
                started = Date.now();
                checking = true;
                try {
                    const home = findMuse2apiHome();
                    const base = resolveMuse2apiBase(home);
                    const key = readMuse2apiKey(home);
                    if (!key) { results = ["缺少本机 Muse 服务密钥，请检查安装"]; return; }
                    const response = await callAdmin(base, key, "/admin/accounts");
                    if (!response.ok) { results = [response.status === 401 || response.status === 403 ? "本机 Muse 密钥不匹配" : "账号服务异常 HTTP " + response.status]; return; }
                    const data = await response.json() as {accounts: RawAccount[]};
                    const accounts = data.accounts.map(normalizeAccount).filter(a => a.enabled && a.id);
                    const lines: string[] = [];
                    for (const a of accounts) {
                        let reason = "";
                        try {
                            const res = await callAdmin(base, key, "/admin/accounts/" + encodeURIComponent(a.id) + "/keepalive", {method:"POST"}, 45000);
                            const info = await res.json() as {ok?:boolean; busy?:boolean; wake_ok?:boolean; vm_state?:string; error?:string};
                            const err = info.error || "";
                            if (info.busy || res.status === 409) reason = "账号忙，下轮重试";
                            else if (!res.ok) reason = "检查接口异常 HTTP " + res.status;
                            else if (info.ok) reason = info.wake_ok === true ? "登录有效，工作区就绪" : info.vm_state === "DISABLED" ? "登录有效，工作区已停用" : info.vm_state === "UNKNOWN" ? "登录有效，工作区状态未知" : "登录有效，工作区尚未确认就绪";
                            else if (/proxy|代理/i.test(err)) reason = "经代理验证失败，请检查账号代理及工作区连接";
                            else if (/timeout|timed out|超时|network|connect|dns|ssl/i.test(err)) reason = "Muse 网络连接异常或超时";
                            else if (/401|cookie|expired|过期|登录|失效/i.test(err) || a.status === "expired") reason = "登录失效，请重新登录";
                            else if (/403|captcha|验证/i.test(err)) reason = "访问受限，请在官网检查验证提示";
                            else reason = "会话验证失败，请点账号体检查看详情";
                        } catch (e) { reason = e instanceof Error && e.name === "TimeoutError" ? "验证超时，下轮重试" : "检查接口连接或响应异常"; }
                        lines.push((a.label || "账号 " + (lines.length + 1)) + " · " + reason + (isWeeklyQuotaExhausted(a.quota) ? hasMuseExtraQuota(a.quota) ? "（周额度已满，赠送额度" + (a.quota?.extraLeft || "仍有剩余") + "）" : "（周额度已满，未确认有赠送余额，请刷新额度）" : ""));
                        results = [...lines];
                    }
                    results = lines.length ? lines : ["没有启用的账号，请登录或启用账号"];
                } catch (e) {
                    results = [e instanceof Error && e.name === "TimeoutError" ? "本机 Muse 服务响应超时" : "本机 Muse 服务不可达或账号列表异常，请检查服务"];
                    // 启动瞬间或短暂抖动时不锁死整整 3 分钟，15 秒后自动重试
                    checked = Date.now() - minutes * 60000 + 15000;
                    checking = false;
                    return;
                } finally { checking = false; }
                checked = Date.now();
            }
            const monitor = setInterval(() => void checkMuse(), 5000);
            server.httpServer?.once("close", () => clearInterval(monitor));
            server.middlewares.use("/muse2api/monitor", (req,res) => {
                if (!isLocalRequest(req)) return reply(res,403,{error:"只允许本机画布访问"});
                if (req.method === "POST") {
                    const value = Number(new URL(req.url || "/", "http://localhost").searchParams.get("minutes"));
                    if (![1,2,3,4,5].includes(value) || req.headers["x-canvas-local"] !== "1") return reply(res,400,{error:"参数错误"});
                    try {
                        mkdirSync(canvasStateDir(), {recursive:true});
                        writeFileSync(config, String(value));
                        minutes = value;
                    } catch { return reply(res,500,{error:"保存失败"}); }
                } else if (req.method !== "GET") return reply(res,405,{error:"method not allowed"});
                res.setHeader("Cache-Control","no-store");
                return reply(res,200,{minutes,checked,checking,results});
            });
            // Muse 偶尔会被系统或安装器发一个 Ctrl+C 带走（logs/service.log 里只剩一个 ^C），
            // 画布这边只表现为「连不上 127.0.0.1:18610」，得让客户自己去面板点启动。
            // 装好之后每 45 秒探一次，掉了就自己拉起来。
            let watchdogBusy = false;
            const watchdog = setInterval(async () => {
                if (watchdogBusy) return;
                try {
                    const home = findMuse2apiHome();
                    if (!home) return;
                    if (!existsSync(resolve(home, "app.py"))) return;
                    if (!existsSync(resolve(home, "venv", "Scripts", "python.exe"))) return;
                    const base = resolveMuse2apiBase(home);
                    if (!base) return;
                    if (await waitHealth(base, 1, 0)) return;
                    const port = Number(new URL(base).port);
                    // 端口被别人占着就别抢（可能是客户自己另开的 MuseCanvas）
                    if (port && (await isPortListening(port))) return;
                    watchdogBusy = true;
                    const result = await startMuseService(home);
                    if (result.ok) console.log(`[muse] 自动重启：${result.message}`);
                } catch {
                    // 探不到就算了，下一轮再看
                } finally {
                    watchdogBusy = false;
                }
            }, 45_000);
            watchdog.unref?.();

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
                    // 老版本安装包带的是 MuseCanvas：它还占着 18610 时，画布两边都用不了。
                    // 面板据此给出「停掉旧版」这一个动作，别让客户自己去任务管理器里找。
                    legacy: await detectLegacyMuse(),
                    env: museEnvInfo(),
                    setup: setupState,
                });
            });

            // 注意顺序：connect 的前缀匹配会让 /muse2api/setup 也吃掉 /setup/status，
            // 所以更具体的 /setup/status 必须先注册，否则轮询会被当成非法方法。
            server.middlewares.use("/muse2api/setup/status", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                return reply(res, 200, { ...setupState, background: backgroundSetupState(), env: museEnvInfo() });
            });

            // 一键补齐 Muse 通道：客户把 muse2api 目录删了也能就地装回来
            server.middlewares.use("/muse2api/setup", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                if (setupState.running) return reply(res, 409, { error: "正在安装中，稍等它跑完。" });
                const background = backgroundSetupState();
                if (background.running) {
                    return reply(res, 409, { error: "后台正在准备 Muse 通道（首次 1–2 分钟），装好会自己启动；稍后点「重新检测」即可。" });
                }
                const info = museEnvInfo();
                if (!info.hasSource) {
                    return reply(res, 400, {
                        error: `安装包里没有 Muse2API 源码（${info.vendorDir}）。请重新运行一次程序目录里的 install.cmd，或下载最新的安装包覆盖安装。`,
                    });
                }
                setupState = { running: true, ok: false, phase: "prepare", log: ["正在准备…"], error: "" };
                // 装依赖要一两分钟，不能堵在这个请求里——立刻回响应，前端轮询状态
                void runSetup();
                return reply(res, 200, { ok: true, started: true, message: "已开始安装，大约 1–2 分钟" });
            });

            // 只是没启动（目录和运行环境都还在）：直接拉起来，不必重装
            server.middlewares.use("/muse2api/start", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const home = findStartableHome() || findMuse2apiHome();
                if (!home || !existsSync(resolve(home, "app.py"))) {
                    return reply(res, 400, { error: "Muse 通道还没安装，请先点「一键安装 Muse 通道」。" });
                }
                if (!existsSync(resolve(home, "venv", "Scripts", "python.exe"))) {
                    return reply(res, 400, { error: "Muse2API 目录在，但缺少运行环境（venv）。请点「一键安装 Muse 通道」补齐。" });
                }
                const started = await startMuseService(home);
                if (started.ok) resolvedMuse2apiHome = home;
                return reply(res, started.ok ? 200 : 500, started);
            });

            // 停掉旧版 Muse Canvas，把 18610 让给随包的 Muse2API。
            // 老安装包带的是 MuseCanvas，客户升级后它还在开机自启、占着同一个端口，
            // 结果两边都像坏了。这里只停进程 + 关自启，不卸载、不删它的账号数据。
            server.middlewares.use("/muse2api/legacy/stop", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const logDir = canvasStateDir();
                const cleanup = await isolateLegacyMuse(logDir, { force: true });

                const home = findStartableHome() || (museEnvInfo().venvReady ? museEnvInfo().targetHome : "");
                let start: { ok: boolean; message: string };
                if (home && existsSync(resolve(home, "app.py")) && existsSync(resolve(home, "venv", "Scripts", "python.exe"))) {
                    // 18610 空出来了就接回去：客户以前加的渠道、书签都按这个端口写的
                    if (cleanup.freed && !(await isPortListening(18610))) writeMusePort(home, 18610);
                    start = await startMuseService(home);
                    if (start.ok) resolvedMuse2apiHome = home;
                } else if (museEnvInfo().canSetup) {
                    // 旧版停掉了，但新版还没装过（一键更新不带 venv）：
                    // 直接后台补齐，别让客户自己在「安装 / 启动」之间猜
                    startBackgroundSetup();
                    start = { ok: false, message: "旧版已经处理完。新版 Muse 通道正在后台准备（首次 1–2 分钟），装好会自动启动；稍后点「重新检测」即可。" };
                } else {
                    start = { ok: false, message: "旧版已经处理完了，但安装包里没有 Muse2API 源码。请重新下载完整安装包覆盖安装（不会动你的作品）。" };
                }

                const message = [cleanup.message, start.message].filter(Boolean).join(" ");
                return reply(res, cleanup.ok || start.ok ? 200 : 500, {
                    ...cleanup,
                    start,
                    message,
                    legacy: await detectLegacyMuse(0),
                    env: museEnvInfo(),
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
                    const withDispatch = params.get("dispatch") === "1";
                    let dispatch: ReturnType<typeof dispatchTasks> | null = null;
                    if (withDispatch || accounts.some(a=>!a.videoDays?.length)) {
                        try {
                            const history = await callAdmin(base,key,"/admin/tasks?limit=1000",{},4000);
                            const data = history.ok ? await history.json() : null;
                            if (Array.isArray(data?.tasks)) {
                                if (withDispatch) dispatch = dispatchTasks(data.tasks);
                                const weekly = weeklyVideoLimits(data.tasks);
                                for (const account of accounts) {
                                    account.weeklyVideoLimitedAt ??= weekly.get(account.id);
                                    if (!account.videoDays?.length) Object.assign(account, {
                                        videoDays: legacyVideoDays(data.tasks,account.id), videoHistoryOnly: true,
                                    });
                                }
                            }
                        } catch { /* The account list remains available if history cannot be read. */ }
                    }
                    const upstream = payload.stats || {};
                    const usable = accounts.filter(
                        (account) => isMuseAccountUsable(account),
                    ).length;
                    return reply(res, 200, {
                        accounts,
                        ...(withDispatch ? { dispatch } : {}),
                        stats: {
                            total: accounts.length,
                            ready: accounts.filter((account) => account.ready).length,
                            usable,
                            expired: accounts.filter((account) => account.status === "expired").length,
                            error: accounts.filter((account) => account.status === "error").length,
                            disabled: accounts.filter((account) => account.status === "disabled").length,
                            // 上游的判定：healthy=ok 且没过期；expiring=7 天内到期
                            healthy: typeof upstream.healthy === "number" ? upstream.healthy : accounts.filter((account) => account.status === "ok").length,
                            expiring: typeof upstream.expiring === "number" ? upstream.expiring : 0,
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

            // 单账号一键体检：真实打开 muse.ai 验活 + 同步最新 Cookie + 顺手拉取最新额度
            server.middlewares.use("/muse2api/account/test", async (req, res) => {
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
                    const response = await callAdmin(base, key, `/admin/accounts/${encodeURIComponent(id)}/test`, { method: "POST" }, 120000);
                    const payload = (await response.json().catch(() => ({}))) as {
                        ok?: boolean;
                        message?: string;
                        detail?: string;
                        synced?: boolean;
                        quota?: Record<string, unknown> | null;
                        quota_error?: string | null;
                    };
                    if (!response.ok) return reply(res, response.status, { error: payload?.detail || payload?.message || `检测失败（HTTP ${response.status}）` });
                    return reply(res, 200, {
                        ok: Boolean(payload.ok),
                        message: payload.message || (payload.ok ? "会话有效，可正常生成" : "会话已失效，请重新登录"),
                        synced: Boolean(payload.synced),
                        quota: normalizeQuota(payload.quota),
                        quotaError: payload.quota_error || "",
                    });
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    return reply(res, 502, { error: /timeout|aborted/i.test(message) ? "账号检测超时（Muse 页面响应过慢），请稍后重试。" : `检测失败：${message}` });
                }
            });

            // 启用 / 停用单个账号
            server.middlewares.use("/muse2api/account/toggle", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const home = findMuse2apiHome();
                const base = safeBase(params.get("base")) || resolveMuse2apiBase(home);
                const id = (params.get("id") || "").trim();
                const enabled = params.get("enabled") !== "false";
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                if (!id) return reply(res, 400, { error: "缺少账号 id" });
                const key = readMuse2apiKey(home);
                if (!key) return reply(res, 400, { error: "读不到 Muse2API 的密钥（它的目录里没有 .env）。" });
                try {
                    const response = await callAdmin(
                        base,
                        key,
                        `/admin/accounts/${encodeURIComponent(id)}`,
                        {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ enabled }),
                        },
                        15000,
                    );
                    const payload = (await response.json().catch(() => ({}))) as { detail?: string };
                    if (!response.ok) return reply(res, response.status, { error: payload?.detail || `操作失败（HTTP ${response.status}）` });
                    return reply(res, 200, { ok: true, enabled });
                } catch (error) {
                    return reply(res, 502, { error: `操作失败：${error instanceof Error ? error.message : String(error)}` });
                }
            });

            // 删除单个失效账号
            server.middlewares.use("/muse2api/account/delete", async (req, res) => {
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
                    const response = await callAdmin(base, key, `/admin/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }, 15000);
                    const payload = (await response.json().catch(() => ({}))) as { detail?: string };
                    if (!response.ok) return reply(res, response.status, { error: payload?.detail || `删除失败（HTTP ${response.status}）` });
                    return reply(res, 200, { ok: true, id });
                } catch (error) {
                    return reply(res, 502, { error: `删除失败：${error instanceof Error ? error.message : String(error)}` });
                }
            });

            // 弹登录：启动官方助手脚本，它会开一个独立浏览器等用户登录
            server.middlewares.use("/muse2api/account/window", async (req,res) => {
                if (req.method !== "POST" || !isLocalRequest(req) || req.headers["x-canvas-local"] !== "1")
                    return reply(res,403,{error:"仅允许本机画布打开账号"});
                const id=new URL(req.url || "/", "http://localhost").searchParams.get("id") || "";
                if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return reply(res,400,{error:"账号无效"});
                const home=findMuse2apiHome();
                if (!home) return reply(res,404,{error:"未找到 Muse 服务"});
                const python=["publisher/venv","venvs/flow"].map(p=>resolve(canvasStateDir(),p,"Scripts/python.exe")).find(p=>existsSync(p));
                if (!python) return reply(res,503,{error:"请先安装画布的浏览器组件"});
                const file=resolve(readEnv(museDataHome()).MUSE2API_KEY ? museDataHome() : home,"data/accounts.json");
                const status=await new Promise<string>(done=>{
                    const child=spawn(python,["-B",resolve(here,"muse-account-window.py"),file,id],{
                        windowsHide:true,stdio:["ignore","pipe","ignore"],detached:true,
                        env:{...process.env,TEMP:canvasStateDir(),TMP:canvasStateDir()},
                    });
                    const timer=setTimeout(()=>done("timeout"),30000);
                    const finish=(s:string)=>{clearTimeout(timer);done(s);};
                    child.once("error",()=>finish("failed"));
                    child.stdout.once("data",buf=>finish(String(buf).trim()));
                    child.once("close",()=>finish("closed"));
                    child.unref();
                });
                if(status==="opened") return reply(res,200,{ok:true});
                return reply(res,503,{error:status==="missing"?"未找到该账号的会话，请重新登录":status==="network"?"已打开窗口，Muse 加载失败，请检查该账号网络或代理":"打开失败，请检查 Edge 和画布浏览器组件"});
            });

            server.middlewares.use("/muse2api/login", async (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                if (!isLocalRequest(req)) return reply(res, 403, { error: "只允许本机画布访问" });
                let email = "";
                try {
                    for await (const chunk of req) email += chunk.toString();
                } catch {
                    return reply(res, 400, { error: "未收到完整邮箱，请重新填写。" });
                }
                if (email && !/^[a-z\d._%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(email)) {
                    return reply(res, 400, { error: "请核对登录邮箱。" });
                }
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
                const script = resolve(email ? resolve(projectRoot, "vendor", "muse2api") : home, "tools", "get_muse_cookie.py");
                const size = req.headers["x-canvas-login-size"];
                if (!existsSync(script)) return reply(res, 400, { error: "缺少登录助手，请更新画布或使用普通登录。" });
                const args = [script, "--base", base, "--key", key];
                if (label) args.push("--label", label);

                try {
                    const child = spawn(exe, args, {
                        cwd: home,
                        detached: true,
                        stdio: "ignore",
                        windowsHide: false,
                        env: {
                            ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", CANVAS_MUSE_LOGIN_EMAIL: email,
                            CANVAS_MUSE_LOGIN_SIZE: typeof size === "string" && /^\d+,\d+$/.test(size) ? size : "",
                        },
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
