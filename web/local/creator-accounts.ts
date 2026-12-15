import { spawn } from "node:child_process";
import path from "node:path";
import { readFile } from "node:fs/promises";
import type { Plugin } from "vite";
import { dataPath } from "./runtime-paths";

const root = process.env.PUBLISHER_HOME || dataPath("publisher");
const platforms = ["xiaohongshu", "bilibili"];

export function creatorAccounts(): Plugin {
    const running = new Set<string>();
    return {
        name: "creator-accounts",
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                const route = /^\/local-publication\/creator-accounts(?:\/(xiaohongshu|bilibili))?$/.exec(req.url || "");
                if (!route) return next();
                const reply = (status: number, body: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(body));
                };
                const host = req.headers.host || "";
                if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || req.headers["sec-fetch-site"] === "cross-site" ||
                    (req.headers.origin && req.headers.origin !== "http://" + host)) return reply(403, {});
                const id = route[1];
                if (!id && req.method === "GET") {
                    return reply(200, await Promise.all(platforms.map(async platform => {
                        const state = await readFile(path.join(root,"accounts",platform,"creator-state"),"utf8").catch(() => "");
                        return { platform, state: running.has(platform) ? (state === "ready" ? "ready" : "waiting") :
                            state === "ready" ? "saved" : state === "error" ? "error" : "closed" };
                    })));
                }
                if (!id || req.method !== "POST" || req.headers.origin !== "http://" + host || req.headers["x-canvas-local"] !== "1") return reply(403, {});
                if (running.has(id)) return reply(409, {error:"请切换至已打开的 Edge 窗口"});
                running.add(id);
                const child = spawn(path.join(root,"venv","Scripts","python.exe"), [path.resolve(server.config.root,"local/creator-login.py"), id, root],
                    {windowsHide:true, stdio:"ignore"});
                child.once("error", () => { running.delete(id); reply(500,{error:"无法启动登录组件，请检查发布环境"}); });
                child.once("spawn", () => reply(202, {ok:true}));
                child.once("exit", () => running.delete(id));
            });
        },
    };
}
