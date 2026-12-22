import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createInterface } from "node:readline";
import type { Plugin } from "vite";
import { TEMP_ROOT, projectPath, tempPath } from "./runtime-paths";
import type { RelayAccount } from "../src/services/api/relay-account";

type Chat = { model: string; messages: { role: string; content: string }[] };
type Result = { models?: string[]; reply?: string; error?: string };
export async function runAccount(account: RelayAccount, signal: AbortSignal, chat?: Chat): Promise<Result> {
    await mkdir(TEMP_ROOT, { recursive: true });
    const home = await mkdtemp(tempPath("relay-"));
    try {
        if (signal.aborted) return { error: "已取消" };
        const env = { ...process.env, CODEX_HOME: home } as NodeJS.ProcessEnv;
        for (const k of Object.keys(env)) if (/^(OPENAI_|CODEX_(?!HOME$)|CHATGPT_)/i.test(k)) delete env[k];
        const executable = process.env.CANVAS_CODEX_EXECUTABLE;
        const args = executable ? [] : [projectPath("canvas-agent", "node_modules", "@openai", "codex", "bin", "codex.js")];
        const child = spawn(executable || process.execPath, [...args, "app-server"], {
            cwd: home, windowsHide: true, env, stdio: ["pipe", "pipe", "ignore"],
        });
        const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
        const stop = () => { child.stdin.end(); child.kill(); };
        signal.addEventListener("abort", stop, { once: true });
        child.on("error", () => child.stdout.destroy());
        child.stdin.on("error", () => child.stdout.destroy());
        const send = (value: unknown) => child.stdin.write(JSON.stringify(value) + "\n");
        const rpc = (id: number, method: string, params: unknown) => send({ id, method, params });
        try {
            rpc(1, "initialize", { clientInfo: { name: "canvas_relay", version: "1.0" }, capabilities: { experimentalApi: true } });
            let reply = "";
            const models = new Set<string>();
            for await (const line of createInterface({ input: child.stdout })) {
                const { id, method, result, error, params } = JSON.parse(line);
                if (signal.aborted) break;
                if (method && id != null) {
                    if (method === "account/chatgptAuthTokens/refresh") return { error: "账号授权已失效，请重新导出文件。" };
                    send({ id, error: { code: -32601, message: "Unavailable" } });
                    continue;
                }
                if (error) return { error: id === 2 ? "账号授权不可用，请重新导出文件。" : "Codex 无法完成请求，请检查组件版本、账号与模型权限。" };
                if (id === 1) {
                    send({ method: "initialized" });
                    rpc(2, "account/login/start", { type: "chatgptAuthTokens", accessToken: account.accessToken, chatgptAccountId: account.chatgptAccountId });
                } else if (id === 2) {
                    if (!chat) rpc(3, "model/list", {});
                    else rpc(4, "thread/start", { ephemeral: true, cwd: home, model: chat.model, sandbox: "read-only", approvalPolicy: "never",
                        config: { "features.shell_tool": false, web_search: "disabled" }, developerInstructions: "仅文字对话，回答最后一条用户消息。禁止使用工具或访问任何文件。" });
                } else if (id === 3) {
                    for (const item of result.data) if (item.model) models.add(item.model);
                    if (result.nextCursor) rpc(3, "model/list", { cursor: result.nextCursor });
                    else return models.size ? { models: [...models] } : { error: "未读取到可用模型。" };
                } else if (id === 4 && chat) {
                    rpc(5, "turn/start", { threadId: result.thread.id, input: [{ type: "text", text: JSON.stringify(chat.messages) }] });
                } else if (method === "item/completed" && params.item.type === "agentMessage") reply = params.item.text;
                else if (method === "turn/completed") {
                    return params.turn.status === "completed" && reply ? { reply } : { error: "对话失败，请检查授权有效期、模型权限和网络。" };
                }
            }
            return { error: "本机 Codex 组件不可用，请更新画布后重试。" };
        } finally {
            signal.removeEventListener("abort", stop);
            stop();
            await closed;
        }
    } finally {
        await rm(home, { recursive: true, force: true });
    }
}

export function relayAccountBridge(): Plugin {
    return { name: "relay-account", configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
            if (req.url !== "/local-relay/account") return next();
            const host = req.headers.host || "";
            if (req.method !== "POST" || !/^(localhost|127\.0\.0\.1):\d+$/.test(host) ||
                req.headers.origin !== "http://" + host || req.headers["x-canvas-local"] !== "1" ||
                req.headers["content-type"] !== "application/json" || req.headers["sec-fetch-site"] === "cross-site") {
                res.writeHead(403).end();
                return;
            }
            const controller = new AbortController();
            res.on("close", () => controller.abort());
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("Content-Type", "application/json");
            try {
                let raw = "";
                req.setEncoding("utf8");
                for await (const chunk of req) raw += chunk;
                const { account, chat } = JSON.parse(raw);
                if (typeof account?.accessToken !== "string" || typeof account.chatgptAccountId !== "string") throw new Error();
                const result = await runAccount(account, controller.signal, chat);
                res.writeHead(result.error ? 400 : 200).end(JSON.stringify(result));
            } catch {
                res.writeHead(500).end(JSON.stringify({ error: "本机账号处理失败，请检查文件与 Codex 组件。" }));
            }
        });
    } };
}
