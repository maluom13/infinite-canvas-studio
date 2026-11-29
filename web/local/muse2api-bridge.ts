/**
 * Muse2API 接入：让画布的「Muse」面板直接管理 Muse2API 的账号。
 *
 * 背景：画布原来的 Muse 面板只认闭源 MuseCanvas 的私有协议（install.json → 池 + 协议）。
 * Muse2API 是标准 OpenAI 接口、账号靠浏览器会话导入，两者不通。结果用户明明跑着
 * Muse2API，面板里却只看到「未启用」，还以为用不了。
 *
 * 这里补三个端点，把 Muse2API 的账号能力搬到画布面板里：
 *   GET  /muse2api/probe    探测 18610 上有没有 Muse2API（不需要 key）
 *   GET  /muse2api/accounts 转发账号列表（key 由前端传，避免这里存密钥）
 *   POST /muse2api/login    启动官方登录助手，弹一个独立浏览器让用户登录
 *
 * 为什么走本地转发而不是前端直连：18610 没有给 3010 开 CORS，浏览器直连会被拦。
 */

import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..", "..");

const DEFAULT_BASE = "http://127.0.0.1:18610";

function reply(res: import("node:http").ServerResponse, status: number, payload: unknown) {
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

function readHeader(req: import("node:http").IncomingMessage, name: string): string {
    const value = req.headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] || "" : value || "";
}

/** 找 Muse2API 的安装目录：登录助手脚本在它下面。 */
function findMuse2apiHome(): string | null {
    const candidates = [
        process.env.MUSE2API_HOME || "",
        resolve(projectRoot, "..", "muse2api"),
        "D:\\muse2api",
        "D:\\CodexOutputs\\muse2api",
        resolve(process.env.USERPROFILE || "", "muse2api"),
    ].filter(Boolean);

    for (const dir of candidates) {
        if (dir && existsSync(resolve(dir, "tools", "get_muse_cookie.py"))) return dir;
    }

    // 再扫一下常见盘的根目录（只一层，很快）
    for (const drive of ["D:\\", "E:\\", "F:\\", "C:\\"]) {
        try {
            if (!existsSync(drive)) continue;
            for (const name of readdirSync(drive)) {
                const dir = resolve(drive, name);
                if (existsSync(resolve(dir, "tools", "get_muse_cookie.py"))) return dir;
            }
        } catch {
            // 盘不可读就跳过
        }
    }
    return null;
}

export function muse2apiBridge(): Plugin {
    return {
        name: "lingjing-muse2api-bridge",
        configureServer(server) {
            // 探测：不需要 key，用来判断面板该显示哪一套
            server.middlewares.use("/muse2api/probe", async (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const base = safeBase(new URL(req.url || "/", "http://localhost").searchParams.get("base"));
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                try {
                    const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1500) });
                    const home = findMuse2apiHome();
                    reply(res, 200, { available: response.ok, base, home });
                } catch {
                    reply(res, 200, { available: false, base, home: null });
                }
            });

            // 账号列表：key 由前端带过来（存在浏览器里），这里不落盘
            server.middlewares.use("/muse2api/accounts", async (req, res) => {
                if (req.method !== "GET") return reply(res, 405, { error: "method not allowed" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const base = safeBase(params.get("base"));
                const key = readHeader(req, "x-muse2api-key") || params.get("key") || "";
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                if (!key) return reply(res, 400, { error: "还没有填 Muse2API 的 API Key" });
                try {
                    const response = await fetch(`${base}/admin/accounts`, {
                        headers: { Authorization: `Bearer ${key}` },
                        signal: AbortSignal.timeout(5000),
                    });
                    const text = await response.text();
                    res.statusCode = response.status;
                    res.setHeader("Content-Type", "application/json; charset=utf-8");
                    res.end(text);
                } catch (error) {
                    reply(res, 502, { error: `连不上 Muse2API：${String(error)}` });
                }
            });

            // 弹登录：启动官方助手脚本，它会开一个独立浏览器等用户登录
            server.middlewares.use("/muse2api/login", (req, res) => {
                if (req.method !== "POST") return reply(res, 405, { error: "method not allowed" });
                const params = new URL(req.url || "/", "http://localhost").searchParams;
                const base = safeBase(params.get("base"));
                const key = readHeader(req, "x-muse2api-key") || params.get("key") || "";
                const label = params.get("label") || "";
                if (!base) return reply(res, 400, { error: "只支持本机地址" });
                if (!key) return reply(res, 400, { error: "还没有填 Muse2API 的 API Key" });

                const home = findMuse2apiHome();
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
                    reply(res, 200, { ok: true, message: "已打开登录窗口，登录完成后账号会自动出现", home });
                } catch (error) {
                    reply(res, 500, { error: `启动登录窗口失败：${String(error)}` });
                }
            });
        },
    };
}
