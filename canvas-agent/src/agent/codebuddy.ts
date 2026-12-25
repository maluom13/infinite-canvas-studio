import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";

import { AGENT_PROMPT } from "../config.js";
import { createAgentLogWriter } from "../utils/agent-runtime.js";
import { logger } from "../utils/logger.js";
import { errorMessage } from "../utils/value.js";
import type { AgentEmit } from "./types.js";
import { createWorkbuddyLogin } from "./codebuddy-login.js";
import { WorkbuddyInput, workbuddyFiles, shotContinuation, type WorkbuddyScope, type Delivery } from "./workbuddy-input.js";
import { AUTH_FAILED_MESSAGE, PROBE_FAILED_MESSAGE, isLoginError, isLoginReply, parseLoginProbe, resultLoginFailed } from "./codebuddy-result.js";
import { removeAgentAttachments, writeAgentAttachments } from "./attachment-files.js";
import type { AgentAttachment } from "./types.js";
export { resultLoginFailed, AUTH_FAILED_MESSAGE } from "./codebuddy-result.js";

/** WorkBuddy 内置 CodeBuddy CLI 的运行位置。 */
export type CodebuddyRuntime = { nodePath: string; cliPath: string };

/** WorkBuddy 账号与 CLI 的可用状态。 */
export type CodebuddyStatus = { installed: boolean; loggedIn: boolean; verified: boolean; cliPath: string; version: string; account: string; error: string };

/** 一次 WorkBuddy 对话执行的参数。 */
export type CodebuddyRunOptions = WorkbuddyScope & { cwd?: string; messageId?: string; resumeSessionId?: string; getResumeSessionId?: () => string | undefined; attachments?: AgentAttachment[]; onStart?: () => void; onFinish?: () => void; onSession?: (sessionId: string) => void; onAnswer?: (text: string) => void };

/** WorkBuddy 可选模型：CLI 的模型 ID 与中文展示名。 */
export type CodebuddyModel = { model: string; displayName: string };

const DEFAULT_THREAD_ID = "workbuddy:main";
const FALLBACK_MODEL = "deepseek-v4.1-flash";
const NODE_MIN_VERSION = "18.20.8";
const SERVE_PORT_BASE = 18620;
const CREDENTIAL_FILES = [".credentials.json", "credentials.json", "auth.json", "session.json"];

let cachedRuntime: CodebuddyRuntime | null | undefined;
let cachedVersion: string | null = null;
let modelLoad: Promise<CodebuddyModel[]> | null = null;
let queue: Promise<unknown> = Promise.resolve();
let currentChild: ChildProcess | null = null;
let activeInput: WorkbuddyInput | undefined;
type WorkbuddyRequest = { threadId: string; messageId: string };
const pendingTurns = new Set<WorkbuddyRequest>();
let activeRequest: (WorkbuddyRequest & { turnId: string; accepted: string[] }) | undefined;

/** 刷新后按消息编号恢复执行位置，不把提示词、附件或 CLI 会话凭据放进连接信息。 */
export function workbuddyProgress() {
    return { running: activeRequest, queue: [...pendingTurns] };
}
const login = createWorkbuddyLogin(sessionStamp, path.join(cliHomeDir(), "login-status.json"));

const execFileAsync = promisify(execFile);

/** 解析 WorkBuddy 内置 CodeBuddy CLI，找不到时返回 null。未找到时不缓存 null，便于用户安装或启动 WorkBuddy 后无需重启即可检测到。 */
export function resolveCodebuddyRuntime(force = false): CodebuddyRuntime | null {
    if (!force && cachedRuntime) return cachedRuntime;
    cachedRuntime = detectRuntime();
    if (cachedRuntime) logger.info("CodeBuddy CLI detected", { cliPath: cachedRuntime.cliPath, nodePath: cachedRuntime.nodePath });
    else logger.warn("CodeBuddy CLI not found; WorkBuddy engine unavailable");
    return cachedRuntime;
}

/** 读取 WorkBuddy 引擎的安装、登录与账号状态。 */
export async function readCodebuddyStatus(probe = false): Promise<CodebuddyStatus> {
    const runtime = resolveCodebuddyRuntime();
    if (!runtime) return { installed: false, loggedIn: false, verified: false, cliPath: "", version: "", account: "", error: "" };
    const state = probe ? await login.verify(() => probeLogin(runtime)) : login.status();
    return { installed: true, cliPath: runtime.cliPath, version: runtimeVersion(runtime), account: "", ...state };
}

/** CLI 里模型 ID 对应的中文名，取自 WorkBuddy 模型设置页。 */
const MODEL_LABELS: Record<string, string> = {
    "fast-model": "快速",
    "balanced-model": "均衡",
    "deep-model": "极致",
    hy4std: "Hy4",
    "hy4flash-free": "Hy4 flash（免费）",
    hy4flash: "Hy4 flash",
    "deepseek-v4.1-flash": "DeepSeek-V4.1-Flash",
    "glm-5.3": "GLM-5.3",
    "glm-5.3-flash": "GLM-5.3-Flash",
    "glm-5.2": "GLM-5.2",
    "space-bunny": "Space-Bunny",
    "minimax-m3.1-flash": "MiniMax-M3.1-Flash",
    "kimi-k3.1-pro": "Kimi-K3.1-Pro",
    "kimi-k3-1": "Kimi-K3",
    "kimi-k2.8-preview": "Kimi-K2.8-Preview",
    "deepseek-v4-pro": "DeepSeek-V4-Pro",
    "step-5-preview": "Step-5-Preview",
    "mimo-v2.6-pro": "Xiaomi MiMo-V2.6-Pro",
};

let cachedModels: CodebuddyModel[] | null = null;

/** 读取 CLI 自带产品配置里的模型目录（id → 展示名），用于给 supported 清单补中文名。 */
function productModelNames(runtime: CodebuddyRuntime) {
    const file = path.join(path.dirname(runtime.cliPath), "..", "product.json");
    try {
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as { models?: Array<{ id?: string; name?: string; supportsToolCall?: boolean }> };
        const names = new Map<string, string>();
        for (const item of data.models || []) {
            const id = String(item.id || "").trim();
            if (!id) continue;
            // 只保留能调工具的对话模型，排除补全/图片/视频等专用模型
            if (item.supportsToolCall === false) continue;
            names.set(id, String(item.name || "").trim() || id);
        }
        return names;
    } catch (error) {
        logger.debug("Failed to read CodeBuddy product models", { error: errorMessage(error) });
        return new Map<string, string>();
    }
}

/** 读取 CLI 支持的模型列表：解析 --help 里的 supported 清单，进程内缓存。 */
export function listCodebuddyModels(): Promise<CodebuddyModel[]> {
    if (cachedModels) return Promise.resolve(cachedModels);
    if (!modelLoad) modelLoad = loadModels().finally(() => { modelLoad = null; });
    return modelLoad;
}

async function loadModels(): Promise<CodebuddyModel[]> {
    const runtime = resolveCodebuddyRuntime();
    if (!runtime) return (cachedModels = []);
    try {
        const { stdout } = await execFileAsync(runtime.nodePath, [runtime.cliPath, "--help"], { timeout: 60000, windowsHide: true, maxBuffer: 8 * 1024 * 1024, env: buildEnv() });
        const supported = /Currently supported:\s*\(([^)]*)\)/.exec(stdout)?.[1] || "";
        const names = productModelNames(runtime);
        cachedModels = supported
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
            .map((model) => ({ model, displayName: MODEL_LABELS[model] || names.get(model) || model }));
        logger.info("CodeBuddy models loaded", { count: cachedModels.length });
    } catch (error) {
        logger.debug("Failed to read CodeBuddy model list", { error: errorMessage(error) });
        cachedModels = [];
    }
    return cachedModels;
}

/** 过滤掉 CLI 不认识的模型，避免整轮对话因 --model 无效直接失败。 */
function resolveModel(model?: string) {
    const value = String(model || "").trim();
    if (!value) return "";
    // 模型清单是异步加载的；未就绪时直接透传，让 CLI 自行判断
    if (!cachedModels?.length) return value;
    return cachedModels.some((item) => item.model === value) ? value : "";
}

/** 未指定模型时的兜底：CLI 的 default 可能指向已欠额的自定义模型，导致整轮 429。 */
function defaultModel() {
    if (!cachedModels?.length) return FALLBACK_MODEL;
    return cachedModels.some((item) => item.model === FALLBACK_MODEL) ? FALLBACK_MODEL : "";
}

/** 同一网页、画布、会话和模型的补充直接进入本轮。未被接收时才使用串行续接。 */
export function submitCodebuddyTurn(prompt: string, emit: AgentEmit, options: CodebuddyRunOptions) {
    const { threadId, messageId, clientId } = options;
    if (!options.attachments?.length) prompt = shotContinuation(prompt);
    const queueTurn = () => {
        void runCodebuddyTurn(prompt, emit, options).catch((error) => {
            logger.error("WorkBuddy turn failed", { error });
            emit("agent_event", { agent: "workbuddy", type: "turn.completed", status: "failed", thread_id: threadId, messageId, error: { message: "WorkBuddy 启动失败，请检查附件和本机服务。" } });
        });
    };
    if (activeInput?.matches(options)) {
        activeInput.add(prompt, (status: Delivery) => {
            if (status === "accepted" && messageId && activeRequest) activeRequest.accepted.push(messageId);
            emit("agent_event", { agent: "workbuddy", type: "turn.steer", thread_id: threadId, turn_id: activeRequest?.turnId, messageId, sourceClientId: clientId, status });
            if (status === "queued") queueTurn();
        }, options.attachments);
        return "steering";
    }
    const queued = isCodebuddyTurnBusy();
    if (queued) emit("agent_event", { agent: "workbuddy", type: "turn.queued", thread_id: threadId, messageId });
    queueTurn();
    return queued ? "queued" : "started";
}

/** 不同任务仍然串行执行，避免同一 CLI 会话被并发复用。 */
async function runCodebuddyTurn(prompt: string, emit: AgentEmit, options: CodebuddyRunOptions) {
    const request = { threadId: options.threadId || DEFAULT_THREAD_ID, messageId: options.messageId || "" };
    pendingTurns.add(request);
    const task = queue.catch(() => undefined).then(async () => {
        const input = new WorkbuddyInput(options);
        activeInput = input;
        try {
            return await runTurnNow(prompt, (type, payload) => {
                const event = payload as { type?: string; turn_id?: string };
                if (event.type === "turn.started" && event.turn_id) {
                    pendingTurns.delete(request);
                    activeRequest = { ...request, turnId: event.turn_id, accepted: [] };
                }
                if (event.type === "turn.completed" || type === "agent_error") activeRequest = undefined;
                emit(type, payload);
            }, options, input);
        } finally {
            pendingTurns.delete(request);
            activeRequest = undefined;
            input.finish(false);
            activeInput = undefined;
            // 先释放当前任务的网页绑定，再让队列中的下一条引导启动。
            // 避免上一条请求的 finally 把下一条刚绑定的网页解绑。
            options.onFinish?.();
        }
    });
    queue = task;
    await task;
}

/** 是否有 WorkBuddy 任务正在执行或排队。用于把后续输入明确标记为引导。 */
export function isCodebuddyTurnBusy() {
    return pendingTurns.size > 0 || Boolean(activeInput);
}

/** 一次性文本生成（标题/标签这类短任务）：不挂画布 MCP，直接把 CLI 的标准输出返回。 */
export function runCodebuddyText(prompt: string, timeoutMs = 120000): Promise<string> {
    const runtime = resolveCodebuddyRuntime();
    if (!runtime) return Promise.reject(new Error("未找到 WorkBuddy 内置的 CodeBuddy CLI"));
    // defaultModel() 返回空串表示账号里没有兜底模型，此时交给 CLI 用自身默认模型。
    const model = defaultModel();
    const recordLogin = login.beginRequest();
    const args = [runtime.cliPath, "-p", "--output-format", "text", "--max-turns", "1", ...(model ? ["--model", model] : []), prompt];
    return new Promise<string>((resolve, reject) => {
        const child = spawn(runtime.nodePath, args, { env: buildEnv(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        let err = "";
        // 中文跨 chunk 会被 toString 截断成乱码，导致文案 / JSON 解析失败。
        const stdoutDecoder = new StringDecoder("utf8");
        const stderrDecoder = new StringDecoder("utf8");
        const timer = setTimeout(() => {
            killQuietly(child);
            reject(new Error("文案生成超时，请稍后重试"));
        }, timeoutMs);
        child.stdout?.on("data", (chunk: Buffer) => {
            out += stdoutDecoder.write(chunk);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
            err = (err + stderrDecoder.write(chunk)).slice(-4000);
        });
        child.once("error", (error) => {
            clearTimeout(timer);
            reject(error);
        });
        child.once("close", (code) => {
            clearTimeout(timer);
            const text = out.trim();
            if (isLoginReply(text) || isLoginError(err)) {
                recordLogin(false);
                return reject(new Error(AUTH_FAILED_MESSAGE));
            }
            if (code === 0 && text) {
                recordLogin(true);
                return resolve(text);
            }
            if (quotaExhausted(err)) return reject(new Error(QUOTA_EXCEEDED_MESSAGE));
            reject(new Error(failureDetail(err) || `CodeBuddy CLI 退出码 ${code}`));
        });
    }).finally(() => recordLogin());
}

/** 中断正在执行的 WorkBuddy 对话。 */
export function interruptCodebuddyTurn() {
    if (!currentChild) return false;
    const child = currentChild;
    activeInput?.finish(false);
    currentChild = null;
    try {
        child.kill();
    } catch (error) {
        logger.warn("Failed to interrupt CodeBuddy turn", { error });
        return false;
    }
    return true;
}

/** 用系统默认浏览器打开链接；失败返回 false，不抛错。 */
function openExternalBrowser(url: string) {
    try {
        const child = process.platform === "win32"
            ? spawn("cmd.exe", ["/c", "start", "", url], { windowsHide: true, detached: true, stdio: "ignore" })
            : spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { detached: true, stdio: "ignore" });
        child.on("error", () => undefined);
        child.unref();
        return true;
    } catch (error) {
        logger.warn("Failed to open WorkBuddy login page", { error: errorMessage(error) });
        return false;
    }
}

export type WorkbuddyLoginResult = { url?: string; openedLocally?: boolean; hint?: string };

/** 账号登录接口从 2.176 起才有；更旧的 CLI 只能退到它自带的本地页面登录。 */
const ACCOUNT_LOGIN_MIN_VERSION = "2.176.0";

function compareVersion(left: string, right: string) {
    const parse = (value: string) => value.split(/[.\-+]/).map((part) => Number.parseInt(part, 10)).filter((part) => Number.isFinite(part));
    const a = parse(left), b = parse(right);
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const diff = (a[index] || 0) - (b[index] || 0);
        if (diff) return diff > 0 ? 1 : -1;
    }
    return 0;
}

/**
 * 打开 WorkBuddy 官方登录页（浏览器扫码）。
 *
 * 只认 `/api/v1/auth/account/login`：这是「账号登录」，会返回 authUrl。
 * `/api/v1/auth/login` 是本地服务的「访问密码」登录（body 必须是 password），
 * 拿它当账号登录永远返回 400 login.error.required —— 新设备上就是这么误报的，
 * 还会把真正的失败原因盖掉。所以不再碰它。
 */
export async function openCodebuddyLogin(): Promise<WorkbuddyLoginResult> {
    const runtime = resolveCodebuddyRuntime();
    if (!runtime) throw new Error("未找到 WorkBuddy 内置的 CodeBuddy CLI，请确认 WorkBuddy 已安装并至少启动过一次。");
    const bridge = await ensureServeBridge(runtime);
    if (!bridge.cookie) {
        throw new Error("无法打开登录页，请先在 WorkBuddy 客户端登录，再回到画布刷新状态。");
    }

    const method = (process.env.CANVAS_WORKBUDDY_LOGIN_METHOD || "internal").trim();
    const problems: string[] = [];
    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            // 第一次带 method（新版接口要求），第二次传空 body（更旧的版本只认 {}）。
            // 新设备第一次调用时 authManager 可能还在初始化，getLoginUrl 返回空；隔一会儿再要一次通常就有。
            const { status, payload } = await bridgeJsonRaw(bridge, "/api/v1/auth/account/login", {
                method: "POST",
                body: attempt === 1 ? JSON.stringify({ method }) : "{}",
                signal: AbortSignal.timeout(20000),
            });
            const data = (payload?.data || {}) as Record<string, unknown>;
            const url = String(data.authUrl || data.auth_url || data.url || data.loginUrl || payload?.authUrl || payload?.url || "").trim();
            if (url) {
                // 由前端打开唯一一个标签页，避免服务端和前端各弹一个浏览器窗口
                login.startLogin();
                logger.info("Generated WorkBuddy login URL", { attempt });
                return { url };
            }
            const rawError = payload?.error;
            const loginError = String(
                data.loginError
                || (rawError && typeof rawError === "object" ? (rawError as { message?: string }).message || "" : rawError)
                || "",
            ).trim();
            problems.push(`${attempt} 次 → HTTP ${status}${loginError ? `，${loginError}` : ""}`);
            // 404 说明这个版本的 CLI 根本没有账号登录接口，重试也是 404，直接走兜底。
            if (status === 404) break;
        } catch (error) {
            problems.push(`${attempt} 次请求失败：${errorMessage(error)}`);
        }
        if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 800));
    }

    // 接口给不出地址时的兜底：打开 CodeBuddy 自带的本地页面，那里有它自己的登录入口。
    // 访问密码只在服务端使用，不返回给浏览器页面。
    const localUrl = `http://127.0.0.1:${bridge.port}/?password=${encodeURIComponent(bridge.password)}`;
    if (openExternalBrowser(localUrl)) {
        login.startLogin();
        const version = runtimeVersion(runtime);
        const outdated = Boolean(version) && compareVersion(version, ACCOUNT_LOGIN_MIN_VERSION) < 0;
        logger.info("Opened CodeBuddy local login page as fallback", { port: bridge.port, version, outdated });
        return {
            openedLocally: true,
            hint: outdated
                ? `已打开 WorkBuddy 本地登录页。当前 CodeBuddy CLI 是 ${version}，比支持扫码登录的版本（${ACCOUNT_LOGIN_MIN_VERSION}+）旧，建议先在 WorkBuddy 客户端里检查更新，再点「登录 WorkBuddy」。`
                : "已打开 WorkBuddy 本地登录页，完成登录后返回画布即可。",
        };
    }
    throw new Error(`没能拿到 WorkBuddy 登录地址（${problems.join("；")}）。请在 WorkBuddy 客户端登录，再回到画布刷新状态。`);
}

/** 执行一次对话并把 CLI 的 stream-json 输出转换为画布事件。 */
async function runTurnNow(prompt: string, emit: AgentEmit, options: CodebuddyRunOptions, input: WorkbuddyInput) {
    const written = await writeAgentAttachments(options.attachments || []);
    const fullPrompt = `${prompt.trim()}${workbuddyFiles(written)}`;
    if (!fullPrompt) {
        await removeAgentAttachments(written);
        return;
    }
    const runtime = resolveCodebuddyRuntime();
    if (!runtime) {
        await removeAgentAttachments(written);
        emit("agent_error", { agent: "workbuddy", thread_id: options.threadId, messageId: options.messageId, message: "未找到 WorkBuddy 内置的 CodeBuddy CLI，请确认 WorkBuddy 已安装并至少启动过一次。" });
        return;
    }
    const threadId = options.threadId || DEFAULT_THREAD_ID;
    const turnId = `workbuddy-${Date.now()}`;
    // 后续引导可能在上一轮仍运行时提交。到真正启动 CLI 的时刻再读取会话号，
    // 避免排队请求拿到旧的空 session，导致上下文丢失。
    const effectiveOptions = {
        ...options,
        resumeSessionId: options.getResumeSessionId?.() || options.resumeSessionId,
    };
    const args = buildArgs(runtime, effectiveOptions);
    const ctx: TurnContext = { input, textIndex: 0, recordLogin: login.beginRequest(), emit, threadId, turnId, streamed: new Map(), completed: new Set(), toolNames: new Map(), started: false, onSession: options.onSession, onAnswer: options.onAnswer };
    logger.info("CodeBuddy turn started", { threadId, turnId, model: options.model || "default", promptLength: fullPrompt.length, cwd: options.cwd || process.cwd() });
    let child: ChildProcess;
    try {
        const env = buildEnv();
        // 画布工具固定，直接提供接口，避免每次先搜索工具再委托执行。
        env.CODEBUDDY_DEFER_TOOL_LOADING ??= "false";
        child = spawn(runtime.nodePath, args, { cwd: options.cwd || process.cwd(), env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    } catch (error) {
        ctx.recordLogin();
        await removeAgentAttachments(written);
        emit("agent_error", { agent: "workbuddy", thread_id: threadId, messageId: options.messageId, message: errorMessage(error) });
        return;
    }
    currentChild = child;
    options.onStart?.();
    emit("agent_event", { agent: "workbuddy", type: "turn.started", thread_id: threadId, turn_id: turnId, messageId: options.messageId });
    ctx.started = true;
    try {
    await new Promise<void>((resolve) => {
        let buffer = "";
        let stderrTail = "";
        const raw = createAgentLogWriter((text) => {
            if (isLoginError(text)) markAuthFailed(ctx);
            logger.debug("CodeBuddy stderr", { text: text.trim() });
        });
        // 中文等 UTF-8 多字节字符可能跨 chunk，用 decoder 保证不出现乱码。
        const stdoutDecoder = new StringDecoder("utf8");
        const stderrDecoder = new StringDecoder("utf8");
        child.stdout?.on("data", (chunk: Buffer) => {
            buffer += stdoutDecoder.write(chunk);
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || "";
            for (const line of lines) handleStreamLine(line, ctx);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
            const text = stderrDecoder.write(chunk);
            // 分块到达时 "Authentication required" 可能被截断，留一段尾部合并判断
            stderrTail = (stderrTail + text).slice(-4000);
            // 额度耗尽时 CLI 会按 retry-after 睡一小时，直接掐掉并给出可操作提示
            if (quotaExhausted(text)) {
                ctx.quotaExceeded = true;
                killQuietly(child);
            }
            raw.write(text);
        });
        child.on("error", (error) => {
            raw.flush();
            emit("agent_error", { agent: "workbuddy", thread_id: threadId, turn_id: turnId, messageId: options.messageId, message: error.message });
        });
        child.on("close", (code) => {
            raw.flush();
            if (buffer.trim()) handleStreamLine(buffer, ctx);
            if (!ctx.finished) {
                if (isLoginError(stderrTail)) markAuthFailed(ctx);
                if (quotaExhausted(stderrTail)) ctx.quotaExceeded = true;
                const failed = code !== 0 || ctx.authFailed || ctx.quotaExceeded;
                const detail = ctx.authFailed || ctx.quotaExceeded ? "" : failureDetail(stderrTail);
                const message = ctx.authFailed ? AUTH_FAILED_MESSAGE : ctx.quotaExceeded ? QUOTA_EXCEEDED_MESSAGE : detail ? `WorkBuddy 执行失败（退出码 ${code}）：${detail}` : `CodeBuddy CLI 退出码 ${code}`;
                emit("agent_event", { agent: "workbuddy", type: "turn.completed", status: failed ? "failed" : "completed", error: failed ? { message } : undefined, thread_id: threadId, turn_id: turnId });
                emit("agent_done", { agent: "workbuddy", status: failed ? "failed" : "completed", code, thread_id: threadId, turn_id: turnId });
            }
            if (currentChild === child) currentChild = null;
            logger.info("CodeBuddy turn finished", { threadId, turnId, code });
            resolve();
        });
        input.start(child.stdin!, fullPrompt);
    });
    } finally {
        ctx.recordLogin();
        await removeAgentAttachments(written);
    }
}

/** 从 stderr 里挑一行最能说明问题的内容，避免把整段堆栈糊到聊天里。 */
function failureDetail(text: string) {
    const lines = text
        .replace(/\u001b\[[0-9;]*m/g, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line && !/accessToken|refreshToken|Bearer\s/i.test(line));
    const hit = lines.find((line) => /error|failed|invalid|denied|unauthorized|expired|not found|cannot|无法|失败|未登录|超时/i.test(line));
    return (hit || lines[lines.length - 1] || "").slice(0, 300);
}

type TurnContext = { input: WorkbuddyInput; textIndex: number; lastAnswer?: string; recordLogin: (success?: boolean) => void; emit: AgentEmit; threadId: string; turnId: string; streamed: Map<number, string>; completed: Set<string>; toolNames: Map<string, string>; started: boolean; finished?: boolean; authFailed?: boolean; quotaExceeded?: boolean; sessionId?: string; onSession?: (sessionId: string) => void; onAnswer?: (text: string) => void };

/** 模型额度耗尽时的提示：CLI 会按 retry-after 长时间重试，直接换模型更快。 */
const QUOTA_EXCEEDED_MESSAGE = "所选模型额度已用尽（429），请在输入框上方换一个模型再试，例如 DeepSeek-V4.1-Flash。";

/** 判断错误输出是否属于额度耗尽/长间隔限流。 */
function quotaExhausted(text: string) {
    if (/quota_balance_exhausted|insufficient.?quota|额度.{0,8}(不足|用尽|耗尽)/i.test(text)) return true;
    // retry-after 大于 5 分钟说明不是瞬时抖动，等下去没有意义
    return /status=429[\s\S]{0,400}?retry-after=(\d{6,})ms/i.test(text);
}

/** 只提示一次未登录，避免同一轮刷屏。 */
function markAuthFailed(ctx: TurnContext) {
    if (ctx.authFailed) return;
    ctx.authFailed = true;
    ctx.recordLogin(false);
    // 由 turn.completed 通知对应会话，避免向其他引擎重复广播。
}

type StreamEvent = Record<string, unknown>;
type ContentBlock = { type?: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };

/** 解析单行 stream-json 并广播为画布可识别的事件。 */
function handleStreamLine(line: string, ctx: TurnContext) {
    const text = line.trim();
    if (!text) return;
    let event: StreamEvent;
    try {
        event = JSON.parse(text) as StreamEvent;
    } catch {
        if (isLoginError(text)) return markAuthFailed(ctx);
        ctx.emit("agent_event", { agent: "workbuddy", type: "raw", text });
        return;
    }
    const type = String(event.type || "");
    if (type === "control_response") {
        ctx.input.acknowledge(event.response);
        return;
    }
    if (type === "stream_event") {
        handlePartial(event.event as StreamEvent | undefined, ctx);
        return;
    }
    if (type === "assistant") {
        handleAssistant(event, ctx);
        return;
    }
    if (type === "user") {
        if (event.isReplay) ctx.input.ready(String(event.session_id || ctx.sessionId || ""));
        handleToolResult(event, ctx);
        return;
    }
    if (type === "result") {
        handleResult(event, ctx);
        return;
    }
    if (type === "system" && String(event.subtype || "") === "init") {
        const sessionId = String(event.session_id || "");
        if (sessionId && ctx.sessionId !== sessionId) {
            ctx.sessionId = sessionId;
            ctx.onSession?.(sessionId);
        }
        logger.debug("CodeBuddy session initialized", { sessionId });
    }
}

/** 处理流式增量文本，避免与完整 assistant 消息重复渲染。 */
function handlePartial(event: StreamEvent | undefined, ctx: TurnContext) {
    if (event?.type === "message_start") {
        ctx.input.ready(ctx.sessionId || "");
        ctx.streamed.clear();
        ctx.textIndex++;
        return;
    }
    if (!event || event.type !== "content_block_delta") return;
    const delta = event.delta as StreamEvent | undefined;
    if (!delta || delta.type !== "text_delta") return;
    const value = String(delta.text || "");
    if (!value) return;
    const index = Number(event.index || 0);
    ctx.streamed.set(index, (ctx.streamed.get(index) || "") + value);
    ctx.emit("agent_event", { agent: "workbuddy", type: "item.updated", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id: `${ctx.turnId}:text:${ctx.textIndex}`, type: "agent_message", delta: value, text: [...ctx.streamed.values()].join("\n\n") } });
}

/** 处理完整 assistant 消息中的文本与工具调用块。 */
function handleAssistant(event: StreamEvent, ctx: TurnContext) {
    const message = event.message as StreamEvent | undefined;
    const blocks = Array.isArray(message?.content) ? (message?.content as ContentBlock[]) : [];
    blocks.forEach((block, index) => {
        if (block.type === "text") {
            const value = String(block.text || "");
            if (!value) return;
            // CLI 未登录时会把提示当普通文本吐出来，转成统一提示，别原样渲染
            if (isLoginReply(value)) {
                markAuthFailed(ctx);
                return;
            }
            ctx.lastAnswer = [...ctx.streamed.values()].join("\n\n") || value;
            ctx.emit("agent_event", { agent: "workbuddy", type: "item.completed", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id: `${ctx.turnId}:text:${ctx.textIndex}`, type: "agent_message", text: ctx.lastAnswer } });
            return;
        }
        if (block.type === "tool_use") {
            const id = String(block.id || `${ctx.turnId}:tool:${index}`);
            const name = String(block.name || "tool");
            ctx.toolNames.set(id, name);
            ctx.emit("agent_event", { agent: "workbuddy", type: "item.started", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id, type: "dynamic_tool_call", server: toolServer(name), tool: toolLabel(name), status: "in_progress", arguments: block.input } });
            return;
        }
        if (block.type === "thinking") {
            ctx.emit("agent_event", { agent: "workbuddy", type: "item.completed", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id: `${ctx.turnId}:thinking:${index}`, type: "reasoning", text: String(block.text || "") } });
        }
    });
}

/** 把工具结果回填到对应工具调用项。 */
function handleToolResult(event: StreamEvent, ctx: TurnContext) {
    const message = event.message as StreamEvent | undefined;
    const blocks = Array.isArray(message?.content) ? (message?.content as ContentBlock[]) : [];
    blocks.forEach((block) => {
        if (block.type !== "tool_result") return;
        const id = String(block.tool_use_id || "");
        if (!id) return;
        const failed = Boolean(block.is_error);
        ctx.completed.add(id);
        ctx.emit("agent_event", { agent: "workbuddy", type: "item.completed", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id, type: "dynamic_tool_call", server: toolServer(ctx.toolNames.get(id) || ""), tool: toolLabel(ctx.toolNames.get(id) || ""), status: failed ? "failed" : "completed", result: summarizeToolContent(block.content) } });
    });
}

/** 处理本次对话的最终结果事件。 */
function handleResult(event: StreamEvent, ctx: TurnContext) {
    ctx.finished = true;
    if (resultLoginFailed(event)) markAuthFailed(ctx);
    const usage = event.usage as StreamEvent | undefined;
    const resultText = String(event.result || "");
    const errorText = `${resultText} ${String(event.error || "")}`;
    const sessionId = String(event.session_id || "");
    if (sessionId && ctx.sessionId !== sessionId) {
        ctx.sessionId = sessionId;
        ctx.onSession?.(sessionId);
    }
    if (quotaExhausted(errorText)) ctx.quotaExceeded = true;
    const failed = event.subtype !== "success" || Boolean(event.is_error || ctx.authFailed || ctx.quotaExceeded);
    ctx.input.finish(!failed);
    if (resultText && resultText.trim() !== ctx.lastAnswer?.trim() && !failed) {
        ctx.emit("agent_event", { agent: "workbuddy", type: "item.completed", thread_id: ctx.threadId, turn_id: ctx.turnId, item: { id: `${ctx.turnId}:text:${ctx.textIndex}`, type: "agent_message", text: resultText } });
    }
    // 记录本轮回答，供历史会话回看
    if (!failed) {
        ctx.recordLogin(true);
        const answer = resultText.trim() || ctx.lastAnswer?.trim() || [...ctx.streamed.values()].join("\n\n").trim();
        if (answer) ctx.onAnswer?.(answer);
    }
    const failureMessage = ctx.authFailed ? AUTH_FAILED_MESSAGE : ctx.quotaExceeded ? QUOTA_EXCEEDED_MESSAGE
        : failureDetail(String(event.error || "")) || "WorkBuddy 执行失败，请检查所选模型和网络后重试。";
    ctx.emit("agent_event", { agent: "workbuddy", type: "turn.completed", status: failed ? "failed" : "completed", ...(failed ? { error: { message: failureMessage } } : {}), ...(usage ? { usage } : {}), thread_id: ctx.threadId, turn_id: ctx.turnId });
    ctx.emit("agent_done", { agent: "workbuddy", status: failed ? "failed" : "completed", ...(usage ? { usage } : {}), thread_id: ctx.threadId, turn_id: ctx.turnId });
}

/** 生成 CodeBuddy CLI 的启动参数。 */
function buildArgs(runtime: CodebuddyRuntime, options: CodebuddyRunOptions) {
    const args = [
        runtime.cliPath,
        "-p",
        "--input-format",
        "stream-json",
        "--replay-user-messages",
        "--append-system-prompt",
        AGENT_PROMPT,
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--allowedTools",
        "mcp__infinite-canvas__*",
        "--mcp-config",
        JSON.stringify(mcpConfig()),
        "--strict-mcp-config",
        "--permission-mode",
        permissionMode(options.permissionMode),
    ];
    const model = resolveModel(options.model) || defaultModel();
    if (model) args.push("--model", model);
    // 继续历史会话：CLI 会带上之前的上下文
    const resume = String(options.resumeSessionId || "").trim();
    if (resume) args.push("--resume", resume);
    return args;
}

/** 指向本地 canvas-agent 的 MCP 配置，复用同一套画布工具。 */
function mcpConfig() {
    const home = process.env.CANVAS_AGENT_HOME;
    const server: Record<string, unknown> = { command: process.execPath, args: [canvasAgentEntry(), "mcp"] };
    server.env = { ...(home && { CANVAS_AGENT_HOME: home }), CANVAS_WORKBUDDY_MCP: "1" };
    return { mcpServers: { "infinite-canvas": server } };
}

/** 计算 MCP 入口脚本路径，兼容编译产物目录。 */
function canvasAgentEntry() {
    return fileURLToPath(new URL("../index.js", import.meta.url));
}

/** 将网页的权限模式映射为 CLI 参数。非交互模式没有弹窗授权通道，统一放行；真正可用的工具仍由 --allowedTools 限定为画布 MCP。 */
function permissionMode(_mode?: string) {
    return "bypassPermissions";
}

/** 组装子进程环境：清掉代理变量，避免 CLI 拉配置失败后误判为「未登录」。 */
export function buildEnv() {
    const env: NodeJS.ProcessEnv = { ...process.env };
    // 这个安装只带 lite-wb 产物；父进程没带开关时会走 headless 分支并报
    // "Cannot find module '../dist/codebuddy'"，所以这里显式指定
    const runtime = resolveCodebuddyRuntime();
    const liteBundle = runtime ? path.join(path.dirname(runtime.cliPath), "..", "dist", "codebuddy-lite-wb.mjs") : "";
    if (!env.CODEBUDDY_FORCE_LITE_WB_BUNDLE && liteBundle && isFile(liteBundle)) env.CODEBUDDY_FORCE_LITE_WB_BUNDLE = "1";
    // 登录、验证和对话共用同一 CLI 目录。由 WorkBuddy 管理登录记录。
    const cliHome = cliHomeDir();
    fs.mkdirSync(path.join(cliHome, "AppData", "Roaming"), { recursive: true });
    env.USERPROFILE = cliHome;
    env.HOME = cliHome;
    env.LOCALAPPDATA = path.join(cliHome, "AppData", "Local");
    env.APPDATA = path.join(cliHome, "AppData", "Roaming");
    // 会话、模型缓存等仍用真实配置目录，避免脱离用户已有设置
    env.CODEBUDDY_CONFIG_DIR = env.CODEBUDDY_CONFIG_DIR || path.join(os.homedir(), ".codebuddy");
    if (process.env.CANVAS_CODEBUDDY_KEEP_PROXY === "1") return env;
    for (const key of Object.keys(env)) {
        if (/^(https?|all|socks|socks5|no)_proxy$/i.test(key)) delete env[key];
    }
    env.NO_PROXY = "*";
    env.no_proxy = "*";
    return env;
}

type ServeBridge = { port: number; cookie: string; password: string; child: ChildProcess };
let serveBridge: Promise<ServeBridge> | null = null;

/** 懒启动 CodeBuddy 的本地 HTTP 服务：官方登录页由它下发。 */
function ensureServeBridge(runtime: CodebuddyRuntime) {
    if (!serveBridge) {
        serveBridge = startServeBridge(runtime).catch((error) => {
            serveBridge = null;
            throw error;
        });
    }
    return serveBridge;
}

async function startServeBridge(runtime: CodebuddyRuntime): Promise<ServeBridge> {
    for (let port = SERVE_PORT_BASE; port < SERVE_PORT_BASE + 5; port += 1) {
        if (await isPortBusy(port)) continue;
        const child = spawn(runtime.nodePath, [runtime.cliPath, "--serve", "--port", String(port), "--host", "127.0.0.1"], { env: buildEnv(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        const password = await waitForServePassword(child);
        if (!password) {
            killQuietly(child);
            continue;
        }
        const cookie = await fetchSessionCookie(port, password);
        if (!cookie) {
            killQuietly(child);
            continue;
        }
        child.on("exit", () => {
            serveBridge = null;
        });
        process.once("exit", () => killQuietly(child));
        logger.info("CodeBuddy serve bridge ready", { port });
        return { port, cookie, password, child };
    }
    throw new Error("无法启动 CodeBuddy 本地服务，请稍后重试。");
}

/** 从服务启动输出里抓访问密码；拿到后继续消费输出，避免子进程写满管道阻塞。 */
function waitForServePassword(child: ChildProcess) {
    return new Promise<string>((resolve) => {
        let buffer = "";
        let settled = false;
        const timer = setTimeout(() => finish(""), 45000);
        const finish = (value: string) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const stdoutDecoder = new StringDecoder("utf8");
        const stderrDecoder = new StringDecoder("utf8");
        const inspect = (text: string) => {
            if (settled) return;
            buffer += text;
            if (buffer.length > 65536) buffer = buffer.slice(-8192);
            const match = /Password\s+([A-Za-z0-9_-]{8,})/.exec(buffer);
            if (match) finish(match[1]);
        };
        child.stdout?.on("data", (chunk: Buffer) => inspect(stdoutDecoder.write(chunk)));
        child.stderr?.on("data", (chunk: Buffer) => {
            const text = stderrDecoder.write(chunk);
            logger.debug("CodeBuddy serve stderr", { text: text.trim() });
            inspect(text);
        });
        child.on("error", () => finish(""));
    });
}

/** 用启动密码换一个本地会话 cookie，返回完整的 `name=value`。
 *  cookie 名在不同 CLI 版本里不一定是 gateway_session，所以按名字优先级挑，最后兜底取第一个像会话的。 */
async function fetchSessionCookie(port: number, password: string) {
    try {
        const response = await fetch(`http://127.0.0.1:${port}/?password=${encodeURIComponent(password)}`, { redirect: "manual" });
        const raw = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") || ""];
        let fallback = "";
        for (const line of raw) {
            const match = /^\s*([^=;\s]+)=([^;]+)/.exec(line || "");
            if (!match) continue;
            const pair = `${match[1]}=${match[2]}`;
            if (match[1] === "gateway_session") return pair;
            if (!fallback && /session|token|auth/i.test(match[1])) fallback = pair;
        }
        return fallback;
    } catch (error) {
        logger.debug("Failed to fetch CodeBuddy session cookie", { error: errorMessage(error) });
        return "";
    }
}

/** 带会话 cookie 调用 CodeBuddy 本地接口；新版 CLI 要求附带 x-codebuddy-request 防 CSRF 头。 */
async function bridgeJson(bridge: ServeBridge, path: string, init: RequestInit = {}) {
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, {
        ...init,
        headers: { "content-type": "application/json", "x-codebuddy-request": "1", cookie: bridge.cookie, ...(init.headers || {}) },
    });
    return (await response.json().catch(() => ({}))) as unknown;
}

/** 同 bridgeJson，但把状态码和原文一起带回来，登录失败时才能说清卡在哪一步。 */
async function bridgeJsonRaw(bridge: ServeBridge, path: string, init: RequestInit = {}) {
    const response = await fetch(`http://127.0.0.1:${bridge.port}${path}`, {
        ...init,
        headers: { "content-type": "application/json", "x-codebuddy-request": "1", cookie: bridge.cookie, ...(init.headers || {}) },
    });
    const text = await response.text().catch(() => "");
    let payload: Record<string, unknown> = {};
    try {
        payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
        payload = { raw: text.slice(0, 200) };
    }
    return { status: response.status, payload };
}

function isPortBusy(port: number) {
    return new Promise<boolean>((resolve) => {
        const socket = new net.Socket();
        const done = (busy: boolean) => {
            socket.destroy();
            resolve(busy);
        };
        socket.setTimeout(600);
        socket.once("connect", () => done(true));
        socket.once("timeout", () => done(false));
        socket.once("error", () => done(false));
        socket.connect(port, "127.0.0.1");
    });
}

function killQuietly(child: ChildProcess) {
    try {
        child.kill();
    } catch {
        // 忽略退出阶段的重复 kill
    }
}

/** 把 MCP 工具名转换为前端展示用的服务与工具标签。 */
function toolServer(name: string) {
    const match = /^mcp__([^_]+(?:_[^_]+)*?)__/.exec(name);
    return match ? match[1] : "";
}

function toolLabel(name: string) {
    return name.replace(/^mcp__.+?__/, "") || name;
}

/** 提取工具结果的简短文本，避免把大段内容塞进事件。 */
function summarizeToolContent(content: unknown) {
    if (typeof content === "string") return content.slice(0, 2000);
    if (Array.isArray(content)) {
        const text = content.map((item) => (item && typeof item === "object" ? String((item as ContentBlock).text || "") : "")).filter(Boolean).join("\n");
        return text.slice(0, 2000);
    }
    if (content && typeof content === "object") return JSON.stringify(content).slice(0, 2000);
    return "";
}

/** 探测 WorkBuddy 内置 CodeBuddy CLI 的实际路径。 */
function detectRuntime(): CodebuddyRuntime | null {
    const cliPath = envCandidates().find(isFile) || installCandidates().find(isFile) || runningCandidates().find(isFile);
    if (!cliPath) return null;
    return { nodePath: process.execPath, cliPath };
}

/** 支持通过环境变量显式指定 CLI 路径。 */
function envCandidates() {
    return [process.env.CANVAS_CODEBUDDY_CLI || ""];
}

/** 按常见安装目录枚举 CLI 路径。 */
function installCandidates() {
    const roots = new Set<string>();
    const localAppData = process.env.LOCALAPPDATA || "";
    const localPrograms = localAppData ? path.join(localAppData, "Programs") : "";
    for (const base of [localPrograms, localAppData, process.env.ProgramFiles || "", process.env["ProgramFiles(x86)"] || "", "D:\\", "D:\\Program Files", "E:\\"]) {
        if (base) roots.add(path.join(base, "WorkBuddy"));
    }
    return [...roots].map(cliUnderRoot).filter(Boolean);
}

/** 从正在运行的 WorkBuddy 进程、卸载注册表或桌面/开始菜单快捷方式推断安装目录。 */
function runningCandidates() {
    if (process.platform !== "win32") return [];
    const probe = powerShell([
        "$dirs = New-Object System.Collections.Generic.List[string]",
        "Get-Process WorkBuddy -ErrorAction SilentlyContinue | ForEach-Object { if ($_.Path) { $dirs.Add((Split-Path $_.Path -Parent)) } }",
        "Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like '*WorkBuddy*' } | ForEach-Object { if ($_.InstallLocation) { $dirs.Add($_.InstallLocation) }; if ($_.DisplayIcon) { $dirs.Add((Split-Path ($_.DisplayIcon -replace ',\\d+$','') -Parent)) } }",
        "$shell = New-Object -ComObject WScript.Shell",
        "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('Programs'))) { if ($dir -and (Test-Path $dir)) { Get-ChildItem -LiteralPath $dir -Filter '*WorkBuddy*.lnk' -Recurse -Depth 2 -ErrorAction SilentlyContinue | ForEach-Object { try { $t = $shell.CreateShortcut($_.FullName).TargetPath; if ($t) { $dirs.Add((Split-Path $t -Parent)) } } catch {} } } }",
        "$dirs | Where-Object { $_ } | Select-Object -Unique",
    ].join("; "));
    const dirs = probe.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const results: string[] = [];
    for (const dir of dirs) {
        const hit = cliUnderRoot(dir) || cliUnderRoot(path.dirname(dir));
        if (hit) results.push(hit);
    }
    return results;
}

/** 以 UTF-8 输出调用 PowerShell，避免中文安装路径乱码。 */
function powerShell(script: string) {
    try {
        return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], { encoding: "utf8", timeout: 8000, windowsHide: true }).trim();
    } catch (error) {
        logger.debug("PowerShell probe failed", { error: errorMessage(error) });
        return "";
    }
}

function cliUnderRoot(root: string) {
    if (!root) return "";
    const flat = path.join(root, "resources", "app.asar.unpacked", "cli", "bin", "codebuddy");
    if (isFile(flat)) return flat;
    // 新版 WorkBuddy 走带版本号的目录：<root>\versions\<x.y.z>\resources\app.asar.unpacked\cli\bin\codebuddy
    // 只认扁平路径的话，客户端一升级就"找不到 CodeBuddy CLI"，但资源其实还在。
    return versionedCli(root);
}

/** 在 versions 目录里取版本号最大的那份 CLI。 */
function versionedCli(root: string) {
    const versionsDir = path.join(root, "versions");
    let entries: string[] = [];
    try {
        entries = fs.readdirSync(versionsDir, { withFileTypes: true }).filter((item) => item.isDirectory()).map((item) => item.name);
    } catch {
        return "";
    }
    const sorted = entries
        .map((name) => ({ name, parts: name.split(".").map((piece) => Number.parseInt(piece, 10)) }))
        .filter((item) => item.parts.every((part) => Number.isFinite(part)))
        .sort((a, b) => {
            for (let index = 0; index < Math.max(a.parts.length, b.parts.length); index += 1) {
                const diff = (b.parts[index] || 0) - (a.parts[index] || 0);
                if (diff) return diff;
            }
            return 0;
        });
    for (const item of sorted) {
        const candidate = path.join(versionsDir, item.name, "resources", "app.asar.unpacked", "cli", "bin", "codebuddy");
        if (isFile(candidate)) return candidate;
    }
    return "";
}

function isFile(file: string) {
    try {
        return fs.statSync(file).isFile();
    } catch {
        return false;
    }
}

/** 读取 CLI 版本号，读取失败时返回空串。 */
function runtimeVersion(runtime: CodebuddyRuntime) {
    if (cachedVersion !== null) return cachedVersion;
    try {
        cachedVersion = execFileSync(runtime.nodePath, [runtime.cliPath, "--version"], { encoding: "utf8", timeout: 60000, windowsHide: true, env: buildEnv() }).trim().split(/\r?\n/).pop() || "";
    } catch (error) {
        logger.debug("Failed to read CodeBuddy version", { error: errorMessage(error) });
        cachedVersion = "";
    }
    return cachedVersion;
}

/** 画布中 WorkBuddy CLI 的工作目录。 */
function cliHomeDir() {
    const home = process.env.CANVAS_AGENT_HOME || path.join(os.tmpdir(), "canvas-agent");
    return path.join(home, "wb-cli-home");
}

/** CLI 实际读取的凭据文件（位于独立 home 内，路径与桌面版一致）。 */
function cliAuthFile() {
    return path.join(cliHomeDir(), "AppData", "Local", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info");
}

/** 仅检查文件元数据以识别会话变动，不读取、复制或回写账号凭据。 */
function sessionStamp() {
    const home = process.env.CODEBUDDY_CONFIG_DIR || process.env.CODEBUDDY_HOME || path.join(os.homedir(), ".codebuddy");
    const files = [cliAuthFile(), ...CREDENTIAL_FILES.map((name) => path.join(home, name))];
    return files.map((file, index) => {
        try {
            const stat = fs.statSync(file);
            return stat.isFile() && stat.size ? `${index}:${stat.mtimeMs}:${stat.size}` : "";
        } catch {
            return "";
        }
    }).filter(Boolean).join("|");
}

/** 用对话默认模型异步校验，避免验证期间阻塞画布连接。 */
async function probeLogin(runtime: CodebuddyRuntime) {
    try {
        const model = defaultModel();
        const { stdout, stderr } = await execFileAsync(runtime.nodePath,
            [runtime.cliPath, "-p", "--tools", "", "--output-format", "stream-json", "--verbose", "--max-turns", "1",
                ...(model ? ["--model", model] : []), "只回复 ok"],
            { encoding: "utf8", timeout: 120000, windowsHide: true, env: buildEnv() });
        return parseLoginProbe(stdout, stderr);
    } catch (error) {
        const { stdout, stderr } = error as { stdout?: string; stderr?: string };
        return isLoginError(String(stdout) + " " + String(stderr)) ? AUTH_FAILED_MESSAGE : PROBE_FAILED_MESSAGE;
    }
}
