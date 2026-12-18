/**
 * 一键更新：让画布里的「更新」按钮真正把程序更新掉。
 *
 * 端点：
 *   GET  /update/status  告诉前端「这台机器支持一键更新吗」
 *   POST /update/apply   启动 update.ps1（独立进程），它自己下载、停服务、覆盖、重启
 *   GET  /update/log     返回最近一次更新的输出，用来排查失败的环节
 *
 * 踩过的坑（都体现在下面的代码里）：
 * 1) 必须给 update.ps1 传 -Force。VERSION 文件可能已经是新版，但内存里跑的
 *    还是旧进程（版本号是启动时注入的常量）。不加 -Force，脚本判定
 *    「已是新版，无需更新」直接退出，用户点了按钮什么都不会发生。
 * 2) 不能把文件句柄直接塞进 stdio。Windows 上 detached + 文件 fd 的组合会让
 *    子进程拿不到有效的标准输出，PowerShell 起来立刻退出（实测 0.44 秒）。
 *    交给 cmd 做重定向、stdio 全 ignore 最稳。
 * 3) 更新会停掉本服务，所以必须 detached，并先把 HTTP 响应发出去再启动它。
 */

import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

// 本文件在 web/local/ 下，项目根要往上退两级（web/local → web → 项目根）
const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..", "..");
const logPath = resolve(projectRoot, "logs", "update.log");

/**
 * 本进程启动时读到的版本。
 *
 * VERSION 文件会被更新脚本随时覆盖，光看文件分不清「文件换了」和「进程也换了」。
 * 这个值在进程启动时就固定了：只有真正重启过，它才会变成新版本。
 */
const BOOT_VERSION = (() => {
    try {
        return readFileSync(resolve(projectRoot, "VERSION"), "utf8").trim();
    } catch {
        return "";
    }
})();

function reply(res: import("node:http").ServerResponse, status: number, payload: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
}

function note(text: string) {
    try {
        mkdirSync(dirname(logPath), { recursive: true });
        appendFileSync(logPath, `${new Date().toISOString()} ${text}\r\n`, "utf8");
    } catch {
        // 日志都写不了就只能放弃诊断
    }
}

// 防止重复触发：连点两下会同时跑两个更新进程，互相抢文件、日志也会串。
// 服务重启后这个模块会重新加载，标记自然清零；再留一个 5 分钟兜底，
// 万一起进程失败也不至于把按钮永久锁死。
let applying = false;
let applyStartedAt = 0;

const REPO = "maluom13/infinite-canvas-studio";
const VERSION_PATTERN = /^v\d+\.\d+\.\d+$/;

/**
 * 这次要更新到哪一版。
 *
 * 不能靠 update.ps1 自己的默认值：那个值写在脚本里，用户装的是旧版脚本，
 * 默认值就停在旧版——按钮看着生效，实际只是把同一版又装了一遍。
 * 所以每次先问 GitHub 最新 Release，再明确把版本号传给脚本。
 */
async function resolveTargetVersion(requested: string, fallback: string) {
    if (VERSION_PATTERN.test(requested.trim())) return requested.trim();
    try {
        const latest = await fetchRealtimeLatest();
        if (latest.version && VERSION_PATTERN.test(latest.version)) return latest.version;
    } catch {
        // 网络不通就退回本地版本，脚本里还有镜像站兜底
    }
    return fallback;
}

/**
 * 提前下载。
 *
 * 实测一次更新约 50 秒，其中下载占 11–16 秒。用户在版本弹窗里读更新说明通常要十几秒，
 * 这段空窗正好可以把安装包先下好：点「立即更新」时直接进解压/覆盖阶段，
 * 感知时间能砍掉三分之一以上。
 *
 * 下载用「对冲」：官方地址先跑，3.5 秒还没完就同时起镜像，谁先完成用谁，
 * 其余立刻中断。这样既优先官方（计入 Release 统计），又不会被慢连接拖住。
 */
const prefetchDir = resolve(projectRoot, "logs", "updates");
type PrefetchState = {
    version: string;
    state: "idle" | "downloading" | "ready" | "failed";
    bytes: number;
    total: number;
    error: string;
    path: string;
};
let prefetch: PrefetchState = { version: "", state: "idle", bytes: 0, total: 0, error: "", path: "" };
let prefetchTask: Promise<boolean> | null = null;

function updateAssetUrls(version: string) {
    const tagZip = `https://github.com/${REPO}/archive/refs/tags/${version}.zip`;
    const asset = `https://github.com/${REPO}/releases/download/${version}/lingjing-canvas-update-${version}.zip`;
    return [
        tagZip,
        `https://gh-proxy.com/${tagZip}`,
        `https://ghproxy.net/${tagZip}`,
        asset,
        `https://gh-proxy.com/${asset}`,
        `https://ghproxy.net/${asset}`,
    ];
}

/**
 * 预下载必须走系统 curl。
 *
 * Node 的 fetch 不认系统代理（Clash 默认只设了系统代理，不设环境变量），国内直连
 * github.com 会一直挂到超时 —— 用户看到的就是「检查到新版本、点了更新一直转圈」。
 * curl 可以用 `--proxy` 明确走本地代理，而且在 Windows 上自带。
 */
const PROXY_CANDIDATES = ["http://127.0.0.1:7897", "http://127.0.0.1:7890", "http://127.0.0.1:10808", "http://127.0.0.1:10809", "http://127.0.0.1:1080"];

function readWindowsSystemProxy(): Promise<string> {
    if (process.platform !== "win32") return Promise.resolve("");
    return new Promise((resolve) => {
        const child = spawn(
            "powershell.exe",
            [
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$i = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction SilentlyContinue; if ($i -and $i.ProxyEnable -eq 1 -and $i.ProxyServer) { $i.ProxyServer }",
            ],
            { windowsHide: true },
        );
        let out = "";
        child.stdout?.on("data", (chunk) => (out += String(chunk)));
        child.on("error", () => resolve(""));
        child.on("exit", () => {
            let raw = out.trim();
            if (!raw) return resolve("");
            const httpsMatch = /https=([^;]+)/i.exec(raw);
            const httpMatch = /http=([^;]+)/i.exec(raw);
            raw = (httpsMatch?.[1] || httpMatch?.[1] || raw.split(";")[0] || "").trim();
            if (!raw) return resolve("");
            resolve(/^https?:\/\//i.test(raw) ? raw : `http://${raw}`);
        });
    });
}

function curlProbe(url: string, proxy?: string) {
    return new Promise<boolean>((resolve) => {
        const args = ["-s", "-o", process.platform === "win32" ? "NUL" : "/dev/null", "-m", "6", "-w", "%{http_code}"];
        if (proxy) args.push("--proxy", proxy);
        else args.push("--noproxy", "*");
        args.push(url);
        const child = spawn("curl", args, { windowsHide: true });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += String(chunk)));
        child.on("error", () => resolve(false));
        child.on("exit", () => resolve(/^[23]/.test(out.trim())));
    });
}

let cachedProxy: string | null = null;
let proxyProbe: Promise<string> | null = null;
async function resolveDownloadProxy() {
    if (cachedProxy !== null) return cachedProxy;
    if (!proxyProbe) {
        proxyProbe = (async () => {
            const sysProxy = await readWindowsSystemProxy();
            const envProxy = [process.env.HTTPS_PROXY, process.env.https_proxy, process.env.ALL_PROXY, process.env.all_proxy].filter(
                (value): value is string => Boolean(value && value.trim()),
            );
            const candidates = [...new Set([sysProxy, ...envProxy, "", ...PROXY_CANDIDATES].filter((value) => value !== undefined))] as string[];
            const winner = await Promise.any(
                candidates.map(async (candidate) => {
                    if (!(await curlProbe("https://github.com/", candidate || undefined))) throw new Error("proxy unavailable");
                    return candidate;
                }),
            ).catch(() => "");
            if (winner) note(`预下载使用代理：${winner}`);
            return winner;
        })().finally(() => {
            proxyProbe = null;
        });
    }
    cachedProxy = await proxyProbe;
    return cachedProxy;
}

function curlDownload(url: string, dest: string, proxy: string) {
    return new Promise<boolean>((resolve) => {
        const host = (() => {
            try {
                return new URL(url).host;
            } catch {
                return "";
            }
        })();
        const args = ["-L", "--fail", "--silent", "--show-error", "-o", dest, "--max-time", "40", "--connect-timeout", "6"];
        if (proxy && host === "github.com") args.push("--proxy", proxy);
        args.push(url);
        const child = spawn("curl", args, { windowsHide: true });
        const timer = setInterval(() => {
            try {
                prefetch.bytes = statSync(dest).size;
            } catch {
                // 文件还没建出来
            }
        }, 400);
        child.on("error", () => {
            clearInterval(timer);
            resolve(false);
        });
        child.on("exit", (code) => {
            clearInterval(timer);
            if (code !== 0) return resolve(false);
            try {
                resolve(statSync(dest).size > 200_000);
            } catch {
                resolve(false);
            }
        });
    });
}

/** 问一次文件多大，好让界面显示百分比（拿不到就按 6.5 MB 估）。 */
function curlContentLength(url: string, proxy: string) {
    return new Promise<number>((resolve) => {
        const args = ["-sIL", "-m", "10"];
        if (proxy) args.push("--proxy", proxy);
        args.push(url);
        const child = spawn("curl", args, { windowsHide: true });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += String(chunk)));
        child.on("error", () => resolve(0));
        child.on("exit", () => {
            const matches = [...out.matchAll(/content-length:\s*(\d+)/gi)].map((match) => Number(match[1]));
            resolve(matches.length ? Math.max(...matches) : 0);
        });
    });
}

async function prefetchVersion(version: string) {
    prefetch = { version, state: "downloading", bytes: 0, total: 0, error: "", path: "" };
    const finalPath = resolve(prefetchDir, `update-${version}.zip`);

    try {
        mkdirSync(prefetchDir, { recursive: true });
        // 只留当前目标版本，旧的安装包占空间也没用
        for (const name of readdirSync(prefetchDir)) {
            if (name !== `update-${version}.zip` && /^update-v\d+\.\d+\.\d+\.zip$/.test(name)) {
                try {
                    unlinkSync(resolve(prefetchDir, name));
                } catch {
                    // 被占用就留着，不影响这次更新
                }
            }
        }
        if (existsSync(finalPath)) {
            const size = statSync(finalPath).size;
            if (size > 200_000) {
                prefetch.state = "ready";
                prefetch.path = finalPath;
                prefetch.bytes = size;
                prefetch.total = size;
                return true;
            }
            try {
                unlinkSync(finalPath);
            } catch {
                // 删不掉就覆盖写
            }
        }

        const proxy = await resolveDownloadProxy();
        const urls = updateAssetUrls(version);
        prefetch.total = await curlContentLength(urls[0], proxy);
        for (const url of urls) {
            const part = `${finalPath}.part`;
            prefetch.bytes = 0;
            const ok = await curlDownload(url, part, proxy);
            if (!ok) {
                try {
                    unlinkSync(part);
                } catch {
                    // 没下下来或已清理
                }
                continue;
            }
            renameSync(part, finalPath);
            const size = statSync(finalPath).size;
            prefetch.state = "ready";
            prefetch.path = finalPath;
            prefetch.bytes = size;
            prefetch.total = size;
            note(`预下载完成：${version}（${(size / 1048576).toFixed(1)} MB，${new URL(url).host}）`);
            return true;
        }
        prefetch.state = "failed";
        prefetch.error = "所有下载源都没成功（网络不通或被拦截）。";
        return false;
    } catch (error) {
        prefetch.state = "failed";
        prefetch.error = error instanceof Error ? error.message : String(error);
        return false;
    }
}

function curlText(url: string, proxy: string, timeoutSec = 5): Promise<string> {
    return new Promise((resolve) => {
        const args = ["-sL", "--fail", "--max-time", String(timeoutSec), "--connect-timeout", "3", "-H", "Cache-Control: no-cache"];
        if (proxy) args.push("--proxy", proxy);
        args.push(url);
        const child = spawn("curl", args, { windowsHide: true });
        let out = "";
        child.stdout?.on("data", (chunk) => (out += String(chunk)));
        child.on("error", () => resolve(""));
        child.on("exit", (code) => resolve(code === 0 ? out : ""));
    });
}

function compareSemver(a: string, b: string): number {
    const parse = (v: string) => {
        const m = v.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ? Number(m[4]) : 0] : [0, 0, 0, 0];
    };
    const pa = parse(a);
    const pb = parse(b);
    for (let i = 0; i < 4; i++) {
        if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
}

/**
 * 实时查询最新版本号（不依赖 jsDelivr 的 @main 12~24 小时边缘缓存）。
 * 并发询问 GitHub Tags API、raw.githubusercontent（带时间戳防缓存）及国内镜像，
 * 先返回已成功的源，再给其它源很短的时间参与比较，不被慢镜像拖住。
 */
type LatestVersionResult = { version: string; changelog: string; source: string };
let latestVersionCache: (LatestVersionResult & { checkedAt: number }) | null = null;
let latestVersionRequest: Promise<LatestVersionResult> | null = null;
const LATEST_VERSION_CACHE_TTL = 30_000;

async function fetchChangelogFor(version: string, proxy: string) {
    const changelogUrls = [
        `https://raw.githubusercontent.com/${REPO}/${version}/CHANGELOG.md`,
        `https://cdn.jsdelivr.net/gh/${REPO}@${version}/CHANGELOG.md`,
        `https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${version}/CHANGELOG.md`,
    ];
    return Promise.any(
        changelogUrls.map(async (url) => {
            const text = await curlText(url, proxy, 4);
            if (!text.trim()) throw new Error("empty");
            return text;
        }),
    ).catch(() => "");
}

async function fetchRealtimeLatestUncached(): Promise<LatestVersionResult> {
    const proxy = await resolveDownloadProxy();
    const bust = Date.now();
    const rawVersion = `https://raw.githubusercontent.com/${REPO}/main/VERSION?t=${bust}`;
    const collected: Array<{ name: string; version: string }> = [];
    const sources: Array<{ name: string; run: () => Promise<string> }> = [
        {
            name: "github-tags",
            run: async () => {
                const text = await curlText(`https://api.github.com/repos/${REPO}/tags?per_page=10`, proxy, 5);
                if (!text) return "";
                try {
                    const list = JSON.parse(text) as Array<{ name?: string }>;
                    const tags = list.map((item) => String(item.name || "").trim()).filter((name) => VERSION_PATTERN.test(name));
                    return tags.sort((a, b) => compareSemver(b, a))[0] || "";
                } catch {
                    return "";
                }
            },
        },
        {
            name: "raw-github",
            run: async () => {
                const text = (await curlText(rawVersion, proxy, 5)).trim();
                return VERSION_PATTERN.test(text) ? text : "";
            },
        },
        {
            name: "gh-proxy",
            run: async () => {
                const text = (await curlText(`https://gh-proxy.com/${rawVersion}`, proxy, 5)).trim();
                return VERSION_PATTERN.test(text) ? text : "";
            },
        },
        {
            name: "ghproxy-net",
            run: async () => {
                const text = (await curlText(`https://ghproxy.net/${rawVersion}`, proxy, 5)).trim();
                return VERSION_PATTERN.test(text) ? text : "";
            },
        },
    ];

    const sourceTasks = sources.map(async (item) => {
        const version = await item.run().catch(() => "");
        if (!version) throw new Error("source failed");
        const entry = { name: item.name, version };
        collected.push(entry);
        return entry;
    });
    const allDone = Promise.allSettled(sourceTasks);
    const firstVersion = Promise.any(sourceTasks).then(() => true).catch(() => false);
    // 先等第一个可用源，给其它源留一点时间比较版本，避免每次都固定等满 4.5 秒。
    const firstReady = await Promise.race([firstVersion, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1600))]);
    if (firstReady) {
        await Promise.race([allDone, new Promise((resolve) => setTimeout(resolve, 250))]);
    } else {
        await Promise.race([allDone, new Promise((resolve) => setTimeout(resolve, 2600))]);
    }

    if (!collected.length) return { version: "", changelog: "", source: "" };
    collected.sort((a, b) => compareSemver(b.version, a.version));
    return { version: collected[0].version, changelog: "", source: collected[0].name };
}

/**
 * 实时检查结果短暂缓存，避免顶栏、画布栏和更新弹窗同时重复探测网络。
 * 手动点击「检查更新」时由前端传入 force，仍会立即重新查询。
 */
async function fetchRealtimeLatest(withChangelog = false, force = false): Promise<LatestVersionResult> {
    const now = Date.now();
    if (!force && latestVersionCache && now - latestVersionCache.checkedAt < LATEST_VERSION_CACHE_TTL && (!withChangelog || latestVersionCache.changelog)) {
        return latestVersionCache;
    }
    if (!force && withChangelog && latestVersionCache && now - latestVersionCache.checkedAt < LATEST_VERSION_CACHE_TTL && latestVersionCache.version) {
        latestVersionCache.changelog = await fetchChangelogFor(latestVersionCache.version, await resolveDownloadProxy());
        return latestVersionCache;
    }
    if (!latestVersionRequest) {
        latestVersionRequest = fetchRealtimeLatestUncached().finally(() => {
            latestVersionRequest = null;
        });
    }
    const base = await latestVersionRequest;
    if (!base.version) return base;
    if (withChangelog && !base.changelog) {
        base.changelog = await fetchChangelogFor(base.version, await resolveDownloadProxy());
    }
    latestVersionCache = { ...base, checkedAt: Date.now() };
    return latestVersionCache;
}

export function updateBridge(): Plugin {
    return {
        name: "lingjing-update-bridge",
        configureServer(server) {
            // 实时检测最新版本：走本机 curl（自动探测代理 + 国内镜像 + GitHub Tags API），绕过 jsDelivr @main 长缓存
            server.middlewares.use("/update/latest", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const url = new URL(req.url || "/", "http://127.0.0.1");
                const withChangelog = url.searchParams.get("withChangelog") === "1";
                const force = url.searchParams.get("force") === "1";
                void fetchRealtimeLatest(withChangelog, force)
                    .then((result) => {
                        if (!result.version) return reply(res, 502, { error: "无法获取最新版本" });
                        reply(res, 200, result);
                    })
                    .catch((error) => {
                        reply(res, 502, { error: error instanceof Error ? error.message : String(error) });
                    });
            });

            server.middlewares.use("/update/status", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const script = resolve(projectRoot, "update.ps1");
                const version = (() => {
                    try {
                        return readFileSync(resolve(projectRoot, "VERSION"), "utf8").trim();
                    } catch {
                        return "";
                    }
                })();
                // 只有「程序目录里有 update.ps1」才支持一键更新。
                // 从 GitHub Pages 或别的静态托管打开时没有这个文件，前端就退回下载链接。
                // bootVersion 是本进程启动时的版本：文件换了但没重启时，它会和 version 不一致。
                reply(res, 200, { supported: existsSync(script), version, bootVersion: BOOT_VERSION, projectRoot, logPath });
            });

            // 更新时服务会断，前端连不上，所以把输出留在磁盘上，回来能查。
            // 优先读 update.txt：Start-Transcript 写的 update.log 在无控制台时中文会变问号。
            server.middlewares.use("/update/log", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const plain = resolve(projectRoot, "logs", "update.txt");
                const file = existsSync(plain) ? plain : logPath;
                if (!existsSync(file)) return reply(res, 200, { exists: false, tail: "", logPath: file });
                try {
                    reply(res, 200, { exists: true, tail: readFileSync(file, "utf8").slice(-6000), logPath: file });
                } catch (error) {
                    reply(res, 200, { exists: false, tail: "", logPath: file, error: String(error) });
                }
            });

            // 预下载状态：前端打开版本弹窗时轮询它，显示「已提前下载好」
            server.middlewares.use("/update/prefetch/status", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                reply(res, 200, { ...prefetch });
            });

            // 打开弹窗就开始下，用户点按钮时通常已经下完
            server.middlewares.use("/update/prefetch", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                const version = (new URL(req.url || "/", "http://localhost").searchParams.get("version") || "").trim();
                if (!VERSION_PATTERN.test(version)) return reply(res, 400, { error: "版本号不合法" });
                const ready = prefetch.version === version && prefetch.state === "ready" && existsSync(prefetch.path);
                if (ready) {
                    return reply(res, 200, { ok: true, started: false, ...prefetch });
                }
                // 上次失败、或文件被清掉了：允许重来。
                // 以前只看「有没有 prefetchTask」，同一版本失败一次就再也下不动，只能重启画布。
                const running = prefetchTask !== null && prefetch.version === version && prefetch.state === "downloading";
                if (!running) prefetchTask = prefetchVersion(version);
                reply(res, 200, { ok: true, started: !running, version, state: "downloading" });
            });

            // 更新跑到哪一步了：前端拿它显示「正在下载 2/5」「正在覆盖文件」这类真实进度。
            //
            // 以前读的是 update-run.log，但 PowerShell 的 Write-Host 不写标准输出，
            // 那个文件里永远只有 start / exit 两行 —— 界面只能一直显示「正在更新 N 秒」。
            // update.ps1 自己按 UTF-8 追加 logs/update.txt（每行带时间），这里按本次开始时间过滤。
            server.middlewares.use("/update/progress", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const file = resolve(projectRoot, "logs", "update.txt");
                // 更新会把本进程一起停掉，重启后的新进程没有 applyStartedAt。
                // 起点时间落一份到磁盘，否则新进程会把历史日志（包括上次的失败行）当成这次的进度，
                // 用户就会在更新成功后看到「更新失败」。
                let marker = 0;
                try {
                    marker = Number(readFileSync(resolve(projectRoot, "logs", "update-start.txt"), "utf8").trim()) || 0;
                } catch {
                    marker = 0;
                }
                const startedAt = applyStartedAt || marker || 0;
                const since = startedAt ? startedAt - 30_000 : 0;
                let entries: Array<{ time: number; level: string; text: string }> = [];
                let idleSeconds = 0;
                try {
                    idleSeconds = Math.max(0, Math.round((Date.now() - statSync(file).mtimeMs) / 1000));
                    for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
                        const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) \[(\w+)\] (.*)$/.exec(line.trim());
                        if (!match) continue;
                        const time = Date.parse(`${match[1]}T${match[2]}`);
                        if (!Number.isFinite(time) || time < since) continue;
                        entries.push({ time, level: match[3], text: match[4] });
                    }
                } catch {
                    entries = [];
                }
                const phase = entries.length ? entries[entries.length - 1].text : "";
                const failed = entries.some((entry) => entry.level === "FAIL");
                const done = entries.some((entry) => entry.text.includes("更新完成"));
                reply(res, 200, {
                    running: applying,
                    phase,
                    failed,
                    done,
                    idleSeconds,
                    seconds: startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0,
                    logPath: file,
                    tail: entries.slice(-20).map((entry) => entry.text),
                });
            });

            server.middlewares.use("/update/apply", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });

                const script = resolve(projectRoot, "update.ps1");
                if (!existsSync(script)) {
                    return reply(res, 400, { error: "这台机器上没有 update.ps1，无法一键更新。请手动下载覆盖。" });
                }
                if (applying) {
                    // 正常更新 40–90 秒；超过 3 分钟还挂着，多半是上次脚本异常退出、
                    // 进程没重启导致标记没清（用户再点就是「更新已经在进行中」却什么也没发生）。
                    if (Date.now() - applyStartedAt < 3 * 60 * 1000) {
                        return reply(res, 409, { error: "更新已经在进行中，等它完成就好，不用重复点。" });
                    }
                    applying = false;
                }
                applying = true;
                applyStartedAt = Date.now();
                // 兜底：更新脚本最坏情况要试 5 个下载源，别在它还在跑的时候放第二次进来
                setTimeout(() => {
                    applying = false;
                    applyStartedAt = 0;
                }, 15 * 60 * 1000).unref?.();

                const requested = new URL(req.url || "/", "http://localhost").searchParams.get("version") || "";
                const localVersion = (() => {
                    try {
                        return readFileSync(resolve(projectRoot, "VERSION"), "utf8").trim();
                    } catch {
                        return "";
                    }
                })();

                // 先把响应发出去：一旦 update.ps1 开始跑，它会停掉本服务，
                // 那时再想返回就来不及了。
                reply(res, 200, { ok: true, message: "已开始更新，页面稍后会自动恢复" });

                setTimeout(async () => {
                    const target = await resolveTargetVersion(requested, localVersion);
                    try {
                        writeFileSync(resolve(projectRoot, "logs", "update-start.txt"), String(Date.now()), "utf8");
                    } catch {
                        // 写不了就退回进程内的 applyStartedAt
                    }
                    note(`===== 收到一键更新请求，目标版本 ${target}（请求：${requested || "未指定"}，本地：${localVersion}）=====`);

                    // 预下载还在跑就等它（最多 30 秒）：同一份文件没必要再下一遍。
                    // 等太久反而让用户以为卡住；等不到就让脚本自己下载，脚本有镜像兜底。
                    if (prefetchTask && prefetch.version === target && prefetch.state === "downloading") {
                        note("等待预下载完成（最多 30 秒）…");
                        await Promise.race([prefetchTask, new Promise<void>((wait) => setTimeout(() => wait(), 30000))]);
                    }
                    const cached = prefetch.version === target && prefetch.state === "ready" && existsSync(prefetch.path) ? prefetch.path : "";
                    if (cached) note(`使用已下载的安装包：${cached}`);
                    else note("没有可用的预下载文件，脚本将自行下载");

                    // 用绝对路径：某些环境的 PATH 里没有 powershell.exe，
                    // 直接写名字会 ENOENT，而异常被吞掉后用户只看到「点了没反应」。
                    const psExe = resolve(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
                    const exe = existsSync(psExe) ? psExe : "powershell.exe";
                    note(`powershell: ${exe}（存在: ${existsSync(exe === "powershell.exe" ? psExe : exe)}）`);
                    note(`update.ps1: ${script}（存在: ${existsSync(script)}）`);

                    // 直接 spawn powershell 时，Node 组出来的参数在 cmd 里容易被引号转义搞坏，
                    // 结果就是「进程起来了但什么也没干」。改成写一个 .cmd 包装脚本再调用：
                    // 命令行只有一个路径，不存在转义问题；输出也顺手落到 logs/update-run.log。
                    //
                    // 不用 start /b 做「孤儿进程」：实测那样启动时好时坏（PowerShell 偶尔直接退出）。
                    // 改为普通子进程，由 update.ps1 自己按 PID 停 web（不带 /T），
                    // 这样它不会被自己停服务的那一步杀掉。
                    const wrapper = resolve(projectRoot, "logs", "run-update.cmd");
                    const runLog = resolve(projectRoot, "logs", "update-run.log");
                    const cmdExe = resolve(process.env.SystemRoot || "C:\\Windows", "System32", "cmd.exe");
                    // 有预下载文件就直接交给脚本，省掉它的下载阶段
                    const args = [
                        `"${exe}"`,
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-File",
                        `"${script}"`,
                        "-Destination",
                        `"${projectRoot}"`,
                        "-Force",
                        "-Version",
                        target,
                        // 让脚本自己转成独立进程：它是本服务的子进程，停服务时会连坐退出
                        "-Background",
                        ...(cached ? ["-FromZip", `"${cached}"`] : []),
                    ].join(" ");
                    try {
                        mkdirSync(dirname(wrapper), { recursive: true });
                        writeFileSync(
                            wrapper,
                            [
                                "@echo off",
                                "chcp 65001 >nul",
                                `echo ===== start ${target} ===== >> "%~dp0update-run.log"`,
                                `${args} >> "%~dp0update-run.log" 2>&1`,
                                `echo ===== exit %ERRORLEVEL% ===== >> "%~dp0update-run.log"`,
                            ].join("\r\n"),
                            "utf8",
                        );
                        note(`包装脚本：${wrapper}`);
                        const child = spawn(cmdExe, ["/c", wrapper], {
                            cwd: projectRoot,
                            detached: true,
                            stdio: "ignore",
                            windowsHide: true,
                        });
                        note(`已启动更新进程 PID ${child.pid ?? "未知"}，输出重定向到 ${runLog}`);
                        child.once("error", (error) => note(`子进程错误: ${String(error)}`));
                        // 脱离父进程：本服务马上会被它停掉，不能让它成为子进程陪葬
                        child.unref();
                    } catch (error) {
                        note(`启动失败: ${String(error)}`);
                    }
                }, 600);
            });
        },
    };
}
