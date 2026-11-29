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
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
                // 兜底：更新脚本最坏情况要试 5 个下载源，别在它还在跑的时候放第二次进来
                setTimeout(() => {
                    applying = false;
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
                    try {
                        mkdirSync(dirname(wrapper), { recursive: true });
                        writeFileSync(
                            wrapper,
                            [
                                "@echo off",
                                "chcp 65001 >nul",
                                `echo ===== start ${target} ===== >> "%~dp0update-run.log"`,
                                `"${exe}" -NoProfile -ExecutionPolicy Bypass -File "${script}" -Destination "${projectRoot}" -Force -Version ${target} >> "%~dp0update-run.log" 2>&1`,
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
