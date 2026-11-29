/**
 * 一键更新：让画布里的「更新」按钮真正把程序更新掉。
 *
 * 原来版本弹窗只有一个下载链接，用户还得手动解压覆盖。
 * 这里提供两个本地端点：
 *   GET  /update/status  告诉前端「这台机器支持一键更新吗」
 *   POST /update/apply   启动 update.ps1（独立进程），它自己下载、停服务、覆盖、重启
 *
 * 关键点：更新过程会把当前这个服务停掉，所以必须用 detached 子进程跑，
 * 并且先把 HTTP 响应发出去，再去启动它。
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

// 本文件在 web/local/ 下，项目根要往上退两级（web/local → web → 项目根）
const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..", "..");

function reply(res: import("node:http").ServerResponse, status: number, payload: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(payload));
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
                reply(res, 200, { supported: existsSync(script), version, projectRoot });
            });

            server.middlewares.use("/update/apply", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });

                const script = resolve(projectRoot, "update.ps1");
                if (!existsSync(script)) {
                    return reply(res, 400, { error: "这台机器上没有 update.ps1，无法一键更新。请手动下载覆盖。" });
                }

                // 先把响应发出去：一旦 update.ps1 开始跑，它会停掉本服务，
                // 那时再想返回就来不及了。
                reply(res, 200, { ok: true, message: "已开始更新，页面稍后会自动恢复" });

                setTimeout(() => {
                    try {
                        const child = spawn(
                            "powershell.exe",
                            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Destination", projectRoot],
                            {
                                cwd: projectRoot,
                                detached: true,
                                stdio: "ignore",
                                windowsHide: false,
                            },
                        );
                        // 脱离父进程：本服务马上会被它停掉，不能让它成为子进程陪葬
                        child.unref();
                    } catch {
                        // 起不来就算了，前端会超时并提示手动更新
                    }
                }, 600);
            });
        },
    };
}
