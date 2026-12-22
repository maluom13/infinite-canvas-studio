import { spawn } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { CONFIG_DIR } from "../config.js";

const missing = "未找到 Google Antigravity CLI（agy）。请安装命令行后刷新，桌面版不能代替 CLI。";
const signIn = "请先登录 Google Antigravity，再刷新登录状态。";
const failed = "Antigravity 没有返回有效回复，请检查所选模型、网络或 CLI 版本。";

export function resolveAntigravity() {
    const name = process.platform === "win32" ? "agy.exe" : "agy";
    const dirs = [
        path.join(CONFIG_DIR, "bin"),
        ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, "agy", "bin")] : []),
        path.join(os.homedir(), ".local", "bin"),
        ...(process.env.PATH || "").split(path.delimiter).filter((dir) => path.isAbsolute(dir)),
    ];
    return dirs.map((dir) => path.join(dir, name)).find((file) => existsSync(file) && statSync(file, { throwIfNoEntry: false })?.isFile());
}

export const chatRequest = z.object({
    messages: z.array(z.object({ role: z.enum(["system", "user", "assistant"]), content: z.string().trim().min(1) })).nonempty(),
    model: z.string().trim().optional(),
    stream: z.literal(false).optional(),
}).refine(({ messages }) => messages.at(-1)?.role === "user");

export function agyChatInput({ messages, model }: z.infer<typeof chatRequest>) {
    // 使用官方单轮输入格式，换行或斜杠都只能是本轮文字。严格模式下不自动批准任何工具。
    const args = ["--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands",
        "--mode", "plan", "--settings", JSON.stringify({ toolPermission: "strict", allowNonWorkspaceAccess: false })];
    if (model) args.push("--model=" + model);
    const content = "你是画布文字助手。仅根据消息正文直接回复文字，不调用工具、不读取文件、不执行命令。写提示词或拆分镜时只给文案，不实际生成媒体。缺少素材时请用一句话询问用户。\n"
        + (messages.length === 1 ? "用户消息：\n" + messages[0].content
            : "以下为对话记录，请回答最后一条用户消息。\n" + JSON.stringify(messages));
    return { args, stdin: JSON.stringify({ event: "user", message: { content } }) + "\n" };
}

export function diagnostic(text: string) {
    if (/unauthenticated|authenticat(?:ion required|e first)|not (?:logged|signed) in|agy login|401 Unauthorized/i.test(text)) return signIn;
    if (/quota|rate limit|resource.exhausted|\b429\b/i.test(text)) return "Antigravity 额度不足或请求过于频繁，请检查 Google 账号额度。";
    if (/unknown flag|unknown command|unrecognized option/i.test(text)) return "Antigravity CLI 版本不支持此操作，请更新 agy。";
    if (/tool[_ -]?(?:call|use|permission)?[_ -]?(?:denied|required|rejected)|permission denied for tool/i.test(text)) return "Antigravity 尝试调用工具，文字模式已拦截。请直接粘贴素材文字。";
    if (/permission[ _-](denied|required)|\b403\b|access denied/i.test(text)) return "Antigravity 拒绝访问，请刷新 Google 登录状态并检查模型权限。";
    return failed;
}

export function agyReply(line: string) {
    let data;
    try { data = JSON.parse(line); } catch { return; }
    if (data?.event !== "result") return;
    const result = data.result;
    if (result?.status === "SUCCESS" && typeof result.response === "string" && result.response.trim()) return { text: result.response.trim() };
    return { error: diagnostic(String(result?.error || "")) };
}

/** 只使用 CLI 的官方登录和状态命令，不读取或向浏览器传递 Google 登录凭据。 */
export async function runAntigravity(action: "status" | "login" | "chat" | "models", input: unknown, signal: AbortSignal) {
    const file = resolveAntigravity();
    if (!file) {
        if (action === "status") return { installed: false, loggedIn: false, error: missing };
        throw new Error(missing);
    }
    const request = action === "chat" ? chatRequest.safeParse(input) : null;
    if (request && !request.success) throw Object.assign(new Error("请提交以用户消息结束的文字对话。"), { status: 400 });
    const { args, stdin } = request ? agyChatInput(request.data) : { args: action === "status" ? ["login", "--status"] : [action], stdin: "" };
    const cwd = path.join(CONFIG_DIR, "antigravity");
    mkdirSync(cwd, { recursive: true });
    return new Promise<{ installed: boolean; loggedIn: boolean; error?: string; text?: string; models?: string[] }>((resolve, reject) => {
        const models = new Set<string>();
        const child = spawn(file, args, { cwd, signal, windowsHide: true, stdio: "pipe" });
        let reply: ReturnType<typeof agyReply>;
        let error = failed;
        const inspect = (line: string) => {
            const hint = diagnostic(line);
            if (hint !== failed) error = hint;
        };
        createInterface({ input: child.stdout }).on("line", (line) => {
            if (action === "chat") reply = agyReply(line) || reply;
            else if (action === "models" && line.includes("\t")) {
                const id = line.split("\t")[0].trim();
                if (/^[\w./:-]+$/.test(id)) models.add(id);
            }
            else inspect(line);
        });
        createInterface({ input: child.stderr }).on("line", inspect);
        child.on("error", () => reject(new Error(signal.aborted ? "已停止。" : "无法启动 agy，请检查安装和运行权限。")));
        child.stdin.on("error", () => { /* 登录失效时 CLI 可能在读取输入前退出，以退出结果为准。 */ });
        child.stdin.end(stdin);
        child.once("close", (code) => {
            if (action === "status" && (code === 0 || code === 1 && error === failed)) {
                return resolve({ installed: true, loggedIn: code === 0, error: code === 0 ? "" : signIn });
            }
            if (code !== 0 || (action === "chat" && !reply?.text)) {
                const reason = reply?.error && reply.error !== failed ? reply.error : error;
                if (action === "status") return resolve({ installed: true, loggedIn: false, error: reason });
                return reject(new Error(reason));
            }
            resolve({ installed: true, loggedIn: true, text: reply?.text, models: action === "models" ? [...models] : undefined });
        });
    });
}
