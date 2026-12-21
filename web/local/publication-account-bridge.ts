import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { StringDecoder } from "node:string_decoder";
import { pipeline } from "node:stream/promises";
import { mkdir, readFile, rm, stat, writeFile, rename } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import path from "node:path";
import type { Plugin } from "vite";

import { dataPath, projectPath } from "./runtime-paths";

const root = process.env.PUBLISHER_HOME || dataPath("publisher");
const sauRoot = path.join(root, "social-auto-upload-main");
const sauExe = path.join(root, "venv", "Scripts", "sau.exe");
const logDir = path.join(root, "logs");
const platforms = ["tencent", "kuaishou", "douyin"] as const;
type Platform = (typeof platforms)[number];
const account = "default";
const MAX_VIDEO_BYTES = 300 * 1024 * 1024;
/** 单次发布上限：给大视频留出上传和平台处理时间。 */
const PUBLISH_TIMEOUT = 20 * 60 * 1000;
const progress = new Map<Platform, { start: number; stage: string }>();
const reviewing = new Set<Platform>();

function openConsole(platform: Platform) {
    return new Promise<void>((resolve, reject) => {
        const child = spawn(path.join(root, "venv", "Scripts", "python.exe"),
            ["-u", projectPath("web", "local", "publication-review.py"), platform],
            { cwd: sauRoot, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
        reviewing.add(platform);
        const finish = () => {
            reviewing.delete(platform);
            reject(new Error("未能打开创作者后台，请检查 Edge、网络和登录状态"));
        };
        child.once("error", finish);
        child.once("close", finish);
        let output = "";
        child.stdout.on("data", chunk => {
            output += String(chunk);
            if (output.trim() === "READY") resolve();
        });
    });
}

function ksStage(output: string) {
    return output.match(/(?:^|\n)KS_STAGE [^\r\n]+/g)?.at(-1)?.trim().slice(9,65);
}

export function publicationStage(output: string) {
    if (output.includes("快手上传检查停止：")) return "快手上传异常，停止发布";
    if (/视频发布成功|发表成功/.test(output)) return "平台已返回成功，正在保存结果";
    if (/验证码|安全验证/.test(output)) return "平台要求验证，请检查创作者后台";
    if (/已点击发表|冲刺发布视频|正在发布中/.test(output)) return "已进入发表环节，等待平台确认";
    if (/视频已经传完|视频上传完毕|上传完成啦/.test(output)) return "上传完成，正在核对发布设置";
    if (/检测到上传失败|马上重新上传/.test(output)) return "上传失败，正在重新上传";
    const ks = ksStage(output);
    if (ks) return "快手 · " + ks;
    if (/努力上传视频|正在上传视频|搬运视频|添加.*话题/.test(output)) return "正在上传视频，等待平台处理";
    return "正在检查登录和视频文件";
}
/** 只有「快速失败」才值得自动重试，避免超时后再等一轮。 */
const RETRY_WINDOW = 120 * 1000;
/** 平台定时发布最早/最晚范围，超出范围直接拦下，省得跑到一半才报错。 */
const MIN_LEAD_MS = 30 * 60 * 1000;
const MAX_LEAD_MS = 14 * 24 * 60 * 60 * 1000;

const platformNames: Record<Platform, string> = { tencent: "视频号", kuaishou: "快手", douyin: "抖音" };

/** SAU 把账号 Cookie 存在仓库 cookies 目录，文件名是 <platform>_<account>.json。 */
function cookieFile(platform: Platform) {
    return path.join(sauRoot, "cookies", `${platform}_${account}.json`);
}

function statusFile(platform: Platform) {
    return path.join(root, "accounts", platform, "status.json");
}

type PublishRecord = {
    id: string;
    platform: Platform;
    title: string;
    status: "success" | "scheduled" | "failed";
    message?: string;
    hint?: string;
    projectTitle?: string;
    at: number;
    attempts?: number;
    durationMs?: number;
    logId?: string;
    scheduledAt?: number;
};

const historyFile = path.join(root, "history.json");

/** 发布记录只保留最近 100 条，够页面展示又不至于越滚越大。 */
let historyWrite: Promise<void> = Promise.resolve();
function appendHistory(record: PublishRecord) {
    const write = historyWrite.then(() => persistHistory(record));
    historyWrite = write.catch(() => {});
    return write;
}

async function persistHistory(record: PublishRecord) {
    let list: PublishRecord[] = [];
    try {
        const data = JSON.parse(await readFile(historyFile, "utf8")) as PublishRecord[];
        if (!Array.isArray(data)) throw new Error("发布记录格式异常");
        list = data;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    list.unshift(record);
    await mkdir(root, { recursive: true });
    await writeFile(`${historyFile}.tmp`, JSON.stringify(list.slice(0, 100)), "utf8");
    await rename(`${historyFile}.tmp`, historyFile);
}

async function readHistory(): Promise<PublishRecord[]> {
    try {
        const data = JSON.parse(await readFile(historyFile, "utf8")) as PublishRecord[];
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

async function writeStatus(platform: Platform, state: string, message: string) {
    const file = statusFile(platform);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify({ state, message, updatedAt: Date.now() }), "utf8");
}

/** 读取账号状态：登录失效优先于「有 Cookie」，否则用户永远看不到过期提示。 */
async function readStatus(platform: Platform) {
    if (reviewing.has(platform)) return { platform, connected:true, publishingReady:false, expired:false,
        state:"reviewing", message:"正在 Edge 中核对，关闭独立窗口后可继续提交" };
    const active = progress.get(platform);
    if (active) return { platform, connected:true, publishingReady:false, expired:false, state:"publishing",
        message: active.stage + " · 已用 " + Math.floor((Date.now()-active.start)/1000) + " 秒" };
    let login: { state?: string; message?: string } = {};
    try {
        login = JSON.parse(await readFile(statusFile(platform), "utf8")) as { state?: string; message?: string };
    } catch {
        login = {};
    }
    return accountStatus(platform, login, await hasSession(platform));
}

function hasSession(platform: Platform) {
    return readFile(cookieFile(platform), "utf8")
        .then((text) => {
            try {
                const data = JSON.parse(text) as unknown;
                // SAU 的 cookie 文件是数组；空数组说明还没登录成功
                const entries = Array.isArray(data) ? data : (data as { cookies?: unknown } | null)?.cookies;
                return Array.isArray(entries) && entries.some((item) => typeof item?.name === "string" && Boolean(item.value));
            } catch {
                return false;
            }
        })
        .catch(() => false);
}

export function accountStatus(platform: Platform, login: { state?: string; message?: string }, cookies: boolean) {
    if (login.state === "expired") {
        return { platform, state: "expired", message: login.message || "登录已失效，请重新扫码", connected: false, publishingReady: false, expired: true };
    }
    if (login.state === "waiting" || login.state === "error") return { platform, state: login.state, message: login.message || "请在登录窗口中扫码", connected: false, publishingReady: false, expired: false };
    if (cookies) return { platform, state: "connected", message: `${platformNames[platform]}账号已连接`, connected: true, publishingReady: true, expired: false };
    return { platform, state: "unconnected", message: "尚未登录", connected: false, publishingReady: false, expired: false };
}

type Attempt = { code: number; output: string; timedOut: boolean; durationMs: number };
type Failure = { kind: "expired" | "timeout" | "transient" | "unknown"; hint: string };

/**
 * 平台投稿默认打开可见浏览器，方便看到真实上传状态，也避开部分平台对无界面
 * 浏览器的上传限制。需要无人值守时设置 CANVAS_PUBLISH_HEADLESS=1。
 */
export function publishBrowserArgs(args: string[]) {
    return process.env.CANVAS_PUBLISH_HEADLESS === "1" ? [...args, "--headless"] : [...args, "--headed"];
}

/** 跑一次 sau 命令，收集输出；超时会杀掉进程。 */
function runSau(args: string[], timeoutMs: number, ai: string) {
    return new Promise<{ code: number; output: string; timedOut: boolean }>((resolve) => {
        const exe = path.join(root,"venv","Scripts","python.exe");
        const command = ["-u", projectPath("web","local","publication-declaration.py"), ai, ...publishBrowserArgs(args)];
        const active = progress.get(args[0] as Platform);
        const child = spawn(exe, command, { cwd: sauRoot, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
        let output = "";
        let settled = false;
        let timedOut = false;
        const finish = (code: number) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ code, output: output.slice(-8000), timedOut });
        };
        const timer = setTimeout(() => {
            timedOut = true;
            output += "\n[执行超时]";
            if (process.platform === "win32" && child.pid) {
                const stop = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {windowsHide:true,stdio:"ignore"});
                stop.once("error", () => child.kill());
                stop.once("exit", code => { if (code && !settled) child.kill(); });
            } else child.kill();
        }, timeoutMs);
        const decoder = new StringDecoder("utf8");
        const collect = (chunk: Buffer) => {
            output = (output + decoder.write(chunk)).slice(-20000);
            if (active) active.stage = publicationStage(output);
        };
        child.stdout?.on("data", collect);
        child.stderr?.on("data", collect);
        child.once("error", (error) => { output += `\n${error.message}`; finish(-1); });
        child.once("close", (code) => finish(code ?? -1));
    });
}

const expiredPatterns = [/cookie[^\n]{0,40}(missing|expired|invalid|失效|过期)/i, /请(先)?登录/, /登录(已)?(失效|过期)/, /未登录/, /not\s*log(ged)?\s*in/i, /login\s*required/i, /扫码登录/];

/** 把 SAU 的输出翻译成人能看懂的原因和处理建议。 */
export function classifyFailure(code: number, output: string, timedOut: boolean): Failure {
    const stopped = output.match(/快手上传检查停止：([^\r\n]{1,30})/);
    if (stopped) return {kind:"unknown",hint:"快手提示：" + stopped[1] + "。未点击发布。"};
    const ks = ksStage(output);
    if (ks && (timedOut || /上传完成超时/.test(output)) && !/视频已经传完|冲刺发布视频/.test(output))
        return {kind:"timeout",hint:"快手等待超时，最后状态：" + ks + "。未点击发布，请先检查创作者后台。"};
    if (/AI 声明未能设置|自主声明.*设置失败/.test(output)) return {kind:"unknown", hint:"平台 AI 标注设置失败，请到创作者后台检查，勿重复提交。"};
    if (/发表结果待核对|发表后 10s 页面未变化|已点击发表|未确认发表按钮|发布未在预期时间内完成|视频号页面提示/.test(output)) {
        const detail = output.match(/(?:视频号页面提示|发表后出现|未确认发表按钮)[^\n]{1,110}/)?.[0];
        return {kind:"timeout",hint:detail || "已进入发表环节，平台未明确确认。请先核对作品列表，避免重复投稿。"};
    }
    if (timedOut && /检测到上传失败|马上重新上传/.test(output)) return {kind:"timeout",hint:"平台报告视频上传失败。请检查网络和文件格式，核对作品列表后再试。"};
    if ((timedOut || /上传完成超时/.test(output)) && publicationStage(output).startsWith("正在上传")) return {kind:"timeout",hint:"未收到上传完成信号，请检查网络和文件大小，并到创作者后台核对。"};
    if (timedOut) {
        return { kind: "timeout", hint: "发布超时，平台可能仍在处理。先到创作者后台确认是否已发出，避免重复发布。" };
    }
    if (expiredPatterns.some((pattern) => pattern.test(output))) {
        return { kind: "expired", hint: "登录已失效，点「扫码登录」重新扫一次再发。" };
    }
    if (/timeout|timed out|连接超时|网络|ECONNRESET|ETIMEDOUT/i.test(output)) {
        return { kind: "transient", hint: "网络中断，发布结果未知，请先到创作者后台核对作品。" };
    }
    const lastLine = output.split("\n").map((line) => line.trim()).filter(Boolean).pop();
    return { kind: "unknown", hint: lastLine ? lastLine.slice(0, 160) : `发布进程异常退出（退出码 ${code}）` };
}

/** 视频流写入临时文件；中途失败要顺手清理，避免残留大文件。 */
export async function saveUpload(req: IncomingMessage, file: string) {
    const length = Number(req.headers["x-cover-bytes"] ?? 0);
    if (!Number.isSafeInteger(length) || length < 0 || length > 3*1024*1024) throw new Error("封面大小无效");
    const cover = Buffer.alloc(length);
    let offset = 0;
    let size = 0;
    async function* chunks() {
        for await (let chunk of req) {
            if (offset < length) {
                const n = Math.min(length-offset, chunk.length);
                chunk.copy(cover,offset,0,n);
                offset += n;
                chunk = chunk.subarray(n);
                if (!chunk.length) continue;
            }
            size += chunk.length;
            if (size > MAX_VIDEO_BYTES) throw new RangeError("视频超过 300MB，暂不支持发布");
            yield chunk;
        }
    }
    await pipeline(chunks(), createWriteStream(file));
    if (length) {
        if (offset !== length || cover.readUInt16BE(0)!==0xffd8 || cover.readUInt16BE(length-2)!==0xffd9) throw new Error("封面 JPEG 不完整");
        await writeFile(file+".jpg",cover);
    }
    return size;
}

/** 每次发布留一份完整日志，失败时用户能自己核对，不用只看一句退出码。 */
async function writePublishLog(id: string, header: string[], attempts: Attempt[]) {
    await mkdir(logDir, { recursive: true });
    const body = [
        ...header,
        "",
        ...attempts.flatMap((attempt, index) => [
            `--- 第 ${index + 1} 次尝试｜退出码 ${attempt.code}${attempt.timedOut ? "｜超时" : ""}｜${Math.round(attempt.durationMs / 1000)}s ---`,
            attempt.output || "(无输出)",
            "",
        ]),
    ].join("\n");
    await writeFile(path.join(logDir, `${id}.log`), body, "utf8");
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** SAU 只认本地时间 "%Y-%m-%d %H:%M"，由平台自己到点发布。 */
function formatSchedule(date: Date) {
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

type PublishInput = { cover?: string; ai: string; id: string; platform: Platform; title: string; desc: string; tags: string[]; projectTitle?: string; file: string; schedule?: Date };

type PublishOutcome =
    | { ok: true; attempts: number; durationMs: number; logId: string; scheduled: boolean }
    | { ok: false; failure: Failure; attempts: number; durationMs: number; logId: string };

/** 立即发布和定时发布共用一条执行路径：重试、分类、日志、账号状态、发布记录都在这里。 */
async function executePublish(input: PublishInput): Promise<PublishOutcome> {
    const startedAt = Date.now();
    const scheduleText = input.schedule ? formatSchedule(input.schedule) : "";
    await writeStatus(input.platform, "publishing", scheduleText ? `正在预约${scheduleText}发布…` : `正在发布到${platformNames[input.platform]}…`);
    const args = [input.platform, "upload-video", "--account", account, "--file", input.file, "--title", input.title, "--desc", input.desc, "--tags", input.tags.join(",")];
    if (input.cover) args.push(input.platform==="kuaishou" ? "--thumbnail" : input.cover==="wide" ? "--thumbnail-landscape" : "--thumbnail-portrait", input.file+".jpg");
    if (scheduleText) args.push("--schedule", scheduleText);
    const attempts: Attempt[] = [];

    const active = progress.get(input.platform);
    if (active) active.stage = "正在启动浏览器";
    const first = await runSau(args, PUBLISH_TIMEOUT, input.ai);
    attempts.push({ ...first, durationMs: Date.now() - startedAt });
    let failure: Failure | null = first.code === 0 ? null : classifyFailure(first.code, first.output, first.timedOut);

    // 快速失败才自动再试一次：超时和登录失效重试只会让人多等
    if (failure && first.code === -1 && /spawn .* (ENOENT|EAGAIN)\b/i.test(first.output) && Date.now() - startedAt < RETRY_WINDOW) {
        await writeStatus(input.platform, "publishing", "第一次发布失败，5 秒后自动重试…");
        await sleep(5000);
        const retryStartedAt = Date.now();
        const retry = await runSau(args, PUBLISH_TIMEOUT, input.ai);
        attempts.push({ ...retry, durationMs: Date.now() - retryStartedAt });
        failure = retry.code === 0 ? null : classifyFailure(retry.code, retry.output, retry.timedOut);
    }

    const durationMs = Date.now() - startedAt;
    await writePublishLog(input.id, [
        `时间：${new Date(startedAt).toLocaleString("zh-CN", { hour12: false })}`,
        `发布方式：${scheduleText ? `定时（${scheduleText}）` : "立即"}`,
        `平台：${platformNames[input.platform]}｜账号：${account}`,
        `标题：${input.title}`,
        `简介：${input.desc.slice(0, 200)}`,
        `标签：${input.tags.join(",")}`,
    ], attempts);

    if (!failure) {
        const scheduled = Boolean(scheduleText);
        await writeStatus(input.platform, "connected", `${platformNames[input.platform]}账号已连接`);
        await appendHistory({ id: input.id, platform: input.platform, title: input.title, status: scheduled ? "scheduled" : "success", projectTitle: input.projectTitle, at: Date.now(), attempts: attempts.length, durationMs, logId: input.id, scheduledAt: input.schedule?.getTime() });
        return { ok: true, attempts: attempts.length, durationMs, logId: input.id, scheduled };
    }

    if (failure.kind === "expired") await writeStatus(input.platform, "expired", `${platformNames[input.platform]}登录已失效，请重新扫码`);
    else await writeStatus(input.platform, "failed", failure.hint);
    await appendHistory({ id: input.id, platform: input.platform, title: input.title, status: "failed", message: failure.hint, hint: failure.hint, projectTitle: input.projectTitle, at: Date.now(), attempts: attempts.length, durationMs, logId: input.id, scheduledAt: input.schedule?.getTime() });
    return { ok: false, failure, attempts: attempts.length, durationMs, logId: input.id };
}

export function publicationAccountBridge(): Plugin {
    const running = new Set<string>();
    const publishing = new Set<Platform>();
    return {
        name: "publication-accounts",
        configureServer(server) {
            // 发布可能持续数分钟，Node 默认 5 分钟会掐断请求，这里放开
            if (server.httpServer) (server.httpServer as unknown as { requestTimeout: number }).requestTimeout = 0;
            server.middlewares.use(async (req, res, next) => {
                const url = new URL(req.url || "/", "http://127.0.0.1");
                const pathname = url.pathname;
                const loginRoute = /^\/local-publication\/accounts\/(tencent|kuaishou|douyin)\/(login|review)$/.exec(pathname);
                const logRoute = /^\/local-publication\/logs\/([\w-]+)$/.exec(pathname);
                const simpleRoute = /^\/local-publication\/(accounts|publish|history)$/.exec(pathname);
                if (!loginRoute && !logRoute && !simpleRoute) return next();
                const host = req.headers.host || "";
                const json = (code: number, value: unknown) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); };
                if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host) || req.headers["sec-fetch-site"] === "cross-site" || (req.headers.origin && req.headers.origin !== `http://${host}`) || (req.method !== "GET" && (req.headers.origin !== `http://${host}` || req.headers["x-canvas-local"] !== "1"))) return json(403, { error: "仅允许本机画布访问" });

                try {
                    if (simpleRoute?.[1] === "history" && req.method === "GET") {
                        return json(200, { data: await readHistory() });
                    }
                    if (simpleRoute?.[1] === "accounts" && req.method === "GET") {
                        return json(200, { accounts: await Promise.all(platforms.map(readStatus)) });
                    }
                    if (logRoute && req.method === "GET") {
                        const id = logRoute[1];
                        try {
                            const text = await readFile(path.join(logDir, `${id}.log`), "utf8");
                            return json(200, { id, text });
                        } catch {
                            return json(404, { error: "日志不存在或已被清理" });
                        }
                    }
                    if (loginRoute && req.method === "POST") {
                        const platform = loginRoute[1] as Platform;
                        if (loginRoute[2] === "review") {
                            const status = await readStatus(platform);
                            if (!status.connected) return json(409, {error: "请先扫码登录后再核对"});
                        }
                        if (publishing.has(platform)) return json(409,{error:"正在发布，请等待结果后再操作"});
                        if (reviewing.has(platform)) return json(409, {error:"请先关闭当前核对窗口"});
                        if (running.has(platform)) return json(409, { error: "该平台登录窗口已打开，请先完成登录。" });
                        if (loginRoute[2] === "review") {
                            await openConsole(platform);
                            return json(200, { opened: true });
                        }
                        running.add(platform);
                        const cookie = cookieFile(platform);
                        const backup = `${cookie}.bak`;
                        const previousMtime = await stat(cookie).then((info) => info.mtimeMs).catch(() => null);
                        // 点「扫码登录 / 重新登录」就是要求重新扫码：先把旧 cookie 挪到备份。
                        // 否则 sau 看旧 cookie 还有效会直接打印完成并退出 0，浏览器都不弹，
                        // 这里又因为 cookie 没刷新判成「登录未完成」（2026-12-15 抖音就是这样）。
                        const backedUp = previousMtime !== null && await rename(cookie, backup).then(() => true).catch(() => false);
                        const restoreCookie = async () => {
                            if (backedUp) await rename(backup, cookie).catch(() => undefined);
                        };
                        await writeStatus(platform, "waiting", "请在打开的浏览器窗口扫码登录，完成后点「刷新账号状态」。");
                        const child = spawn(sauExe, [platform, "login", "--account", account, "--headed"], { cwd: sauRoot, windowsHide: false, detached: true, stdio: "ignore", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
                        child.once("error", () => {
                            running.delete(platform);
                            void restoreCookie();
                            void writeStatus(platform, "error", "无法启动登录窗口，请确认发布环境已安装。");
                        });
                        child.once("exit", async (code) => {
                            running.delete(platform);
                            // 只有 Cookie 在这次登录期间被刷新过，才算真的登录成功；
                            // 否则用户中途关窗时，旧 Cookie 会把「已失效」又改回「已连接」。
                            const refreshed = await stat(cookie).then((info) => info.mtimeMs !== previousMtime).catch(() => false);
                            if (code === 0 && refreshed && await hasSession(platform)) {
                                await rm(backup, { force: true }).catch(() => undefined);
                                await writeStatus(platform, "connected", `${platformNames[platform]}账号已连接`);
                                return;
                            }
                            // 没登成：把旧 cookie 放回去，别让一次没完成的重新登录把原本可用的会话弄丢
                            await restoreCookie();
                            if (code !== 0) await writeStatus(platform, "error", "登录窗口已关闭，未检测到新登录，请重试。");
                            else await writeStatus(platform, "error", `${platformNames[platform]}登录未完成，请重新扫码。`);
                        });
                        child.unref();
                        return json(202, { ok: true });
                    }
                    if (simpleRoute?.[1] === "publish" && req.method === "POST") {
                        const platform = String(url.searchParams.get("platform") || "") as Platform;
                        const ai = url.searchParams.get("ai") || "";
                        if (!["generated","partial","none"].includes(ai)) return json(400,{error:"请确认 AI 声明后再发布"});
                        const title = String(url.searchParams.get("title") || "").trim();
                        if (!platforms.includes(platform)) return json(400, { error: "不支持的平台" });
                        if (!title) return json(400, { error: "标题不能为空" });
                        const status = await readStatus(platform);
                        if (!status.connected) return json(409, { error: status.expired ? `${platformNames[platform]}登录已失效，请重新扫码` : `请先登录${platformNames[platform]}账号`, expired: status.expired });

                        let schedule: Date | undefined;
                        const rawAt = url.searchParams.get("at");
                        if (rawAt) {
                            const at = Number(rawAt);
                            if (!Number.isFinite(at)) return json(400, { error: "定时时间无效" });
                            if (at < Date.now() + MIN_LEAD_MS) return json(400, { error: `定时发布至少要提前 ${Math.round(MIN_LEAD_MS / 60000)} 分钟` });
                            if (at > Date.now() + MAX_LEAD_MS) return json(400, { error: "定时发布最多只能预约 14 天内" });
                            schedule = new Date(at);
                        }
                        // 同一平台串行：SAU 共用一份 cookie 和一个浏览器实例，并发会互相踢掉
                        if (reviewing.has(platform) || running.has(platform)) return json(409, {error:"请先关闭核对窗口或完成登录后再发布"});
                        if (publishing.has(platform)) return json(409, { error: `${platformNames[platform]}正在发布另一个作品，等这次完成再发` });

                        const jobDir = path.join(root, "jobs");
                        const file = path.join(jobDir, `${platform}-${Date.now()}.mp4`);
                        publishing.add(platform);
                        progress.set(platform,{start:Date.now(),stage:"正在接收本机视频"});
                        try {
                            await mkdir(jobDir, { recursive: true });
                            let size: number;
                            try { size = await saveUpload(req, file); }
                            catch (error) { return json(error instanceof RangeError ? 413 : 500, { error: error instanceof Error ? error.message : "视频写入失败" }); }
                            if (!size) return json(400, { error: "没有收到视频内容" });

                            const desc = String(url.searchParams.get("desc") || "").trim();
                            const tags = String(url.searchParams.get("tags") || "").split(",").map((tag) => tag.replace(/^#+/, "").trim()).filter(Boolean).slice(0, 8);
                            const projectTitle = String(url.searchParams.get("projectTitle") || "").slice(0, 60);
                            const id = `${Date.now()}-${platform}`;
                            const outcome = await executePublish({ cover: Number(req.headers["x-cover-bytes"]) ? String(req.headers["x-cover-shape"]) : undefined, ai, id, platform, title, desc, tags, projectTitle, file, schedule });
                            if (outcome.ok) return json(200, { ok: true, platform, attempts: outcome.attempts, durationMs: outcome.durationMs, logId: outcome.logId, scheduled: outcome.scheduled, scheduledAt: schedule?.getTime() });
                            return json(502, {
                                ok: false,
                                platform,
                                error: `${platformNames[platform]}发布失败：${outcome.failure.hint}`,
                                hint: outcome.failure.hint,
                                kind: outcome.failure.kind,
                                expired: outcome.failure.kind === "expired",
                                attempts: outcome.attempts,
                                logId: outcome.logId,
                            });
                        } finally {
                            try { await Promise.all([file,file+".jpg"].map(name=>rm(name,{force:true}))); }
                            finally { progress.delete(platform); publishing.delete(platform); }
                        }
                    }
                    json(405, { error: "不支持此操作" });
                } catch (error) {
                    json(500, { error: error instanceof Error ? error.message : "发布服务不可用" });
                }
            });
        },
    };
}
