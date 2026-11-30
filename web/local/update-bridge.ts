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
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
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
        const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
            headers: { Accept: "application/vnd.github+json" },
            signal: AbortSignal.timeout(6000),
        });
        if (response.ok) {
            const data = (await response.json()) as { tag_name?: string };
            if (data.tag_name && VERSION_PATTERN.test(data.tag_name)) return data.tag_name;
        }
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
let prefetchProgress: number[] = [];

function updateAssetUrls(version: string) {
    const asset = `https://github.com/${REPO}/releases/download/${version}/lingjing-canvas-update-${version}.zip`;
    return [asset, `https://gh-proxy.com/${asset}`, `https://ghproxy.net/${asset}`];
}

async function downloadWorker(url: string, dest: string, controller: AbortController, index: number) {
    const timeout = setTimeout(() => controller.abort(), 180000);
    try {
        const response = await fetch(url, { signal: controller.signal, redirect: "follow" });
        if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get("content-length") || 0);
        if (total) prefetch.total = Math.max(prefetch.total, total);
        const writer = createWriteStream(dest, { flags: "w" });
        let received = 0;
        try {
            const reader = response.body.getReader();
            for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (controller.signal.aborted) throw new Error("aborted");
                received += value.byteLength;
                prefetchProgress[index] = received;
                prefetch.bytes = Math.max(...prefetchProgress.filter((item) => Number.isFinite(item)), 0);
                if (!writer.write(Buffer.from(value))) await new Promise<void>((ok) => writer.once("drain", () => ok()));
            }
        } finally {
            await new Promise<void>((ok) => writer.end(() => ok()));
        }
        const size = statSync(dest).size;
        if (size < 200_000) throw new Error(`文件太小（${size} 字节）`);
    } finally {
        clearTimeout(timeout);
    }
}

async function prefetchVersion(version: string) {
    prefetch = { version, state: "downloading", bytes: 0, total: 0, error: "", path: "" };
    prefetchProgress = [];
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

        const urls = updateAssetUrls(version);
        const controllers = urls.map(() => new AbortController());
        let winner = -1;
        const tasks = urls.map((url, index) =>
            (async () => {
                // 官方先跑；3.5 秒后镜像才加入，避免白花流量
                if (index > 0) await new Promise<void>((wait) => setTimeout(() => wait(), index * 3500));
                if (winner >= 0) throw new Error("cancelled");
                const part = `${finalPath}.${index}.part`;
                try {
                    await downloadWorker(url, part, controllers[index], index);
                    if (winner >= 0) throw new Error("cancelled");
                    winner = index;
                    controllers.forEach((controller, other) => {
                        if (other !== index) controller.abort();
                    });
                    renameSync(part, finalPath);
                    return true;
                } catch (error) {
                    try {
                        unlinkSync(part);
                    } catch {
                        // 还没创建或已清理
                    }
                    throw error;
                }
            })(),
        );

        try {
            await Promise.any(tasks);
        } catch {
            prefetch.state = "failed";
            prefetch.error = "所有下载源都没成功（网络不通或被拦截）。";
            return false;
        }

        if (winner < 0) {
            prefetch.state = "failed";
            prefetch.error = "下载没有完成。";
            return false;
        }
        const size = statSync(finalPath).size;
        prefetch.state = "ready";
        prefetch.path = finalPath;
        prefetch.bytes = size;
        prefetch.total = size;
        note(`预下载完成：${version}（${(size / 1048576).toFixed(1)} MB，源 ${winner + 1}）`);
        return true;
    } catch (error) {
        prefetch.state = "failed";
        prefetch.error = error instanceof Error ? error.message : String(error);
        return false;
    }
}

export function updateBridge(): Plugin {
    return {
        name: "lingjing-update-bridge",
        configureServer(server) {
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
                if (prefetch.version === version && prefetch.state === "ready" && existsSync(prefetch.path)) {
                    return reply(res, 200, { ok: true, started: false, ...prefetch });
                }
                if (!prefetchTask || prefetch.version !== version) {
                    prefetchTask = prefetchVersion(version);
                }
                reply(res, 200, { ok: true, started: true, version, state: prefetch.state });
            });

            // 更新跑到哪一步了：前端拿它显示「正在覆盖文件」这类真实进度，
            // 而不是只让秒数一直跳。日志由 update.ps1 的包装脚本写到 logs/update-run.log。
            server.middlewares.use("/update/progress", (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const file = resolve(projectRoot, "logs", "update-run.log");
                let tail: string[] = [];
                let idleSeconds = 0;
                try {
                    tail = readFileSync(file, "utf8").trim().split(/\r?\n/).slice(-20);
                    idleSeconds = Math.max(0, Math.round((Date.now() - statSync(file).mtimeMs) / 1000));
                } catch {
                    tail = [];
                }
                const meaningful = tail
                    .map((line) => line.replace(/\^C/g, "").replace(/^[\s=*>]+|[\s=*>]+$/g, "").trim())
                    .filter((line) => line && !/^(reset|start v|exit \d)/.test(line))
                    .filter((line) => !/^powershell:|^update\.ps1:|^包装脚本|^已启动更新进程/.test(line));
                const phase = meaningful.length ? meaningful[meaningful.length - 1] : "";
                const failed = tail.some((line) => /所有下载源都失败|覆盖时有文件失败|更新没能启动|exit [1-9]\d*/.test(line));
                const done = tail.some((line) => /更新完成：/.test(line));
                reply(res, 200, {
                    running: applying,
                    phase,
                    failed,
                    done,
                    idleSeconds,
                    seconds: applyStartedAt ? Math.round((Date.now() - applyStartedAt) / 1000) : 0,
                    logPath: file,
                    tail,
                });
            });

            server.middlewares.use("/update/apply", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });

                const script = resolve(projectRoot, "update.ps1");
                if (!existsSync(script)) {
                    return reply(res, 400, { error: "这台机器上没有 update.ps1，无法一键更新。请手动下载覆盖。" });
                }
                if (applying) {
                    return reply(res, 409, { error: "更新已经在进行中，等它完成就好，不用重复点。" });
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
