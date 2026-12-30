import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { extractMultipartImage } from "./multipart-image";
import { dataPath, FFMPEG, FFPROBE } from "./runtime-paths";
import { doubaoVoicePrompt } from "../src/lib/doubao-voice";

/** 豆包是独立账号与独立生成通道：登录态、浏览器、任务、作品都在自己的目录，不碰 Muse。 */
const defaultHome = process.env.DOUBAO_HOME || dataPath("doubao");
const loginScript = fileURLToPath(new URL("./doubao-login.py", import.meta.url));
const generateScript = fileURLToPath(new URL("./doubao-generate.py", import.meta.url));
const pythonPath = process.env.DOUBAO_PYTHON || dataPath("publisher", "venv", "Scripts", "python.exe");
/** 别人的机器上可能只有 Edge：按 配置 → Chrome → Edge 找第一个真实存在的，别写死 Chrome 路径。 */
const chromePath = (() => {
    const configured = process.env.DOUBAO_CHROME || process.env.CANVAS_CHROME;
    if (configured) return configured;
    const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter((root): root is string => Boolean(root));
    const candidates = roots.flatMap((root) => [
        path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
    ]);
    return candidates.find((candidate) => existsSync(candidate)) ?? "chrome";
})();
const cdpPort = Number(process.env.DOUBAO_CDP_PORT || 19402);
const chatUrl = "https://www.doubao.com/chat/";
const waitingTtlMs = 20 * 60 * 1000;

type LoginState = { state: string; message: string; at?: number };
type Job = { id: string; kind: "image" | "video" | "audio"; status: string; message?: string; file?: string; createdAt?: number; updatedAt?: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function doubaoHome() {
    return process.env.DOUBAO_HOME || defaultHome;
}

async function readSession(home: string) {
    try {
        const raw = await readFile(path.join(home, "session.json"), "utf8");
        const data = JSON.parse(raw) as { cookies?: Array<{ name?: string; domain?: string; expires?: number }> };
        const now = Date.now() / 1000;
        const alive = (data.cookies || []).some((cookie) => cookie.name === "sessionid" && String(cookie.domain || "").includes("doubao.com") && (!cookie.expires || cookie.expires < 0 || cookie.expires > now));
        return { loggedIn: alive, cookieCount: (data.cookies || []).length };
    } catch {
        return { loggedIn: false, cookieCount: 0 };
    }
}

async function readLoginState(home: string): Promise<LoginState> {
    try {
        const raw = await readFile(path.join(home, "status.json"), "utf8");
        const data = JSON.parse(raw) as LoginState;
        const at = Number(data.at || 0) * 1000;
        // 脚本被关掉时状态可能停在 waiting，超过 20 分钟就当作没有在登录
        if (data.state === "waiting" && at && Date.now() - at > waitingTtlMs) return { state: "idle", message: "上次登录没有完成，请重新登录。", at };
        return { state: String(data.state || "idle"), message: String(data.message || ""), at };
    } catch {
        return { state: "idle", message: "", at: 0 };
    }
}

async function cdpAlive() {
    try {
        const response = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, { signal: AbortSignal.timeout(1500) });
        return response.ok;
    } catch {
        return false;
    }
}

/** 豆包浏览器默认后台最小化常驻（不弹窗、不抢焦点，且保留真实 Chrome 指纹与 Cookie，避免 headless 被豆包踢出登录）。 */
async function ensureBrowser(home: string) {
    if (await cdpAlive()) return;
    await mkdir(home, { recursive: true });
    const showWindow = process.env.DOUBAO_SHOW_BROWSER === "1";
    const args = [
        ...(showWindow ? [] : ["--start-minimized", "--window-position=-32000,-32000"]),
        `--user-data-dir=${path.join(home, "profile")}`,
        `--remote-debugging-port=${cdpPort}`,
        "--remote-allow-origins=*",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1280,900",
        chatUrl,
    ];
    const child = spawn(chromePath, args, { detached: true, stdio: "ignore", windowsHide: !showWindow });
    child.unref();
    if (child.pid) await writeFile(path.join(home, "browser.pid"), String(child.pid), "utf8").catch(() => undefined);
    for (let attempt = 0; attempt < 40; attempt += 1) {
        await sleep(500);
        if (await cdpAlive()) return;
    }
    throw new Error("豆包浏览器启动失败，请检查 Chrome 是否安装。");
}

async function stopBrowser(home: string) {
    try {
        const pid = (await readFile(path.join(home, "browser.pid"), "utf8")).trim();
        if (pid) spawn("taskkill", ["/PID", pid, "/F", "/T"], { stdio: "ignore", windowsHide: true });
    } catch {
        // 没有 pid 文件就交给用户手动关闭
    }
    await rm(path.join(home, "browser.pid"), { force: true }).catch(() => undefined);
    for (let attempt = 0; attempt < 20; attempt += 1) {
        if (!(await cdpAlive())) return;
        await sleep(300);
    }
}

async function readJob(home: string, id: string): Promise<Job | null> {
    try {
        return JSON.parse(await readFile(path.join(home, "jobs", `${id}.json`), "utf8")) as Job;
    } catch {
        return null;
    }
}

/**
 * 扫 jobs 目录算出这台机器上的实际使用情况。
 * 面板以前只显示「登录时间」，用户不知道自己到底跑过多少、失败多少、最近一次什么样。
 * 目录里是一堆小 json，量级几十到几百，直接读没问题。
 */
async function readJobStats(home: string) {
    const stats = {
        total: 0,
        image: 0,
        video: 0,
        audio: 0,
        done: 0,
        failed: 0,
        running: 0,
        lastAt: 0 as number,
        lastKind: "" as string,
        lastStatus: "" as string,
        lastMessage: "" as string,
    };
    let names: string[] = [];
    try {
        names = await readdir(path.join(home, "jobs"));
    } catch {
        return stats;
    }
    for (const name of names) {
        if (!name.endsWith(".json")) continue;
        let job: Job;
        try {
            job = JSON.parse(await readFile(path.join(home, "jobs", name), "utf8")) as Job;
        } catch {
            continue;
        }
        const status = jobStatus(job);
        stats.total += 1;
        if (job.kind === "audio") stats.audio += 1;
        else if (job.kind === "video") stats.video += 1;
        else stats.image += 1;
        if (status === "completed") stats.done += 1;
        else if (status === "failed") stats.failed += 1;
        else stats.running += 1;
        const at = Number(job.updatedAt || job.createdAt || 0);
        if (at > stats.lastAt) {
            stats.lastAt = at;
            stats.lastKind = job.kind || "";
            stats.lastStatus = status;
            stats.lastMessage = String(job.message || "").slice(0, 120);
        }
    }
    return stats;
}

async function writeJob(home: string, job: Job) {
    await mkdir(path.join(home, "jobs"), { recursive: true });
    await writeFile(path.join(home, "jobs", `${job.id}.json`), JSON.stringify(job), "utf8");
}

const queue: Array<{ id: string; kind: Job["kind"]; prompt: string; image?: string; finish?: () => void; cancelled?: () => boolean }> = [];
let draining = false;

async function runGenerate(home: string, jobId: string, kind: Job["kind"], prompt: string, image?: string) {
    if (!existsSync(pythonPath)) {
        await writeJob(home, {
            id: jobId,
            kind,
            status: "failed",
            message: "豆包通道未就绪：未找到 Python 虚拟环境（请重新运行 install.ps1 -InstallPython，或在模型里改选 Muse）。",
            updatedAt: Date.now(),
        });
        return;
    }
    const pyArgs = [generateScript, "--job", jobId, "--kind", kind, "--prompt", kind === "audio" ? "-" : prompt, "--timeout", kind === "video" ? "900" : "300"];
    if (image) pyArgs.push("--image", image);
    let stderrText = "";
    const exitCode = await new Promise<number>((resolve) => {
        const child = spawn(pythonPath, pyArgs, {
            cwd: path.dirname(generateScript),
            env: { ...process.env, DOUBAO_HOME: home, DOUBAO_CDP: `http://127.0.0.1:${cdpPort}`, PYTHONIOENCODING: "utf-8", CANVAS_FFMPEG: FFMPEG, CANVAS_FFPROBE: FFPROBE },
            stdio: [kind === "audio" ? "pipe" : "ignore", "ignore", "pipe"],
            windowsHide: true,
        });
        if (kind === "audio") {
            child.stdin?.on("error", () => { /* 子进程提前退出，由 close 分支报告错误 */ });
            child.stdin?.end(prompt);
        }
        child.stderr?.on("data", (chunk: Buffer) => {
            stderrText = (stderrText + chunk.toString("utf8")).slice(-2000);
        });
        child.once("close", (code) => resolve(code ?? 1));
        child.once("error", (err) => {
            stderrText = err.message;
            resolve(1);
        });
    });
    const current = await readJob(home, jobId);
    if (!current || (current.status !== "done" && current.status !== "failed")) {
        const tail = stderrText.trim().split(/\r?\n/).slice(-2).join(" | ");
        await writeJob(home, {
            id: jobId,
            kind,
            status: "failed",
            message: kind === "audio" ? "豆包配音未完成，请检查登录和音频工具。" : tail ? `豆包执行异常：${tail}` : `豆包进程异常退出（code ${exitCode}）`,
            updatedAt: Date.now(),
        });
    }
}

async function drain() {
    if (draining) return;
    draining = true;
    try {
        while (queue.length) {
            const task = queue.shift()!;
            const home = await doubaoHome();
            try {
                if (task.cancelled?.()) {
                    await writeJob(home, { id: task.id, kind: task.kind, status: "failed", message: "配音已取消，未提交到豆包。", updatedAt: Date.now() });
                    continue;
                }
                await ensureBrowser(home);
                await mkdir(path.join(home, "logs"), { recursive: true });
                let refImage = task.image;
                // 豆包网页版视频生成要求先传参考图：纯文生视频时自动接力「文生首帧图 → 图生视频」
                if (task.kind === "video" && !refImage) {
                    const frameJobId = `${task.id}_f0`;
                    await writeJob(home, { id: task.id, kind: "video", status: "running", message: "未连参考图，正在用豆包自动生成首帧图…", updatedAt: Date.now() });
                    await writeJob(home, { id: frameJobId, kind: "image", status: "queued", message: "生成首帧图", createdAt: Date.now(), updatedAt: Date.now() });
                    await runGenerate(home, frameJobId, "image", task.prompt);
                    const frameJob = await readJob(home, frameJobId);
                    if (!frameJob || frameJob.status !== "done" || !frameJob.file) {
                        await writeJob(home, {
                            id: task.id,
                            kind: "video",
                            status: "failed",
                            message: frameJob?.message ? `自动生成首帧图失败：${frameJob.message}` : "自动生成首帧图失败，可先手动生成一张图再连到视频节点",
                            updatedAt: Date.now(),
                        });
                        continue;
                    }
                    refImage = path.join(home, "media", path.basename(frameJob.file));
                    await writeJob(home, { id: task.id, kind: "video", status: "running", message: "首帧图已就绪，正在用豆包生成视频…", updatedAt: Date.now() });
                }
                await runGenerate(home, task.id, task.kind, task.prompt, refImage);
            } catch (error) {
                await writeJob(home, { id: task.id, kind: task.kind, status: "failed", message: error instanceof Error ? error.message : "豆包生成失败", updatedAt: Date.now() });
            } finally {
                task.finish?.();
            }
        }
    } finally {
        draining = false;
    }
}

async function enqueue(home: string, kind: Job["kind"], prompt: string, image?: string, cancelled?: () => boolean) {
    const id = `db_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await writeJob(home, { id, kind, status: "queued", message: "排队中", createdAt: Date.now(), updatedAt: Date.now() });
    // 图片与视频异步返回任务号，语音沿用画布的音频接口，在同一队列等待原任务的文件。
    const done = new Promise<void>(finish => queue.push({ id, kind, prompt, image, finish, cancelled }));
    void drain();
    if (kind === "audio") await done;
    return id;
}

/** 从 multipart 请求体里抠出第一张图片，写到豆包目录，返回绝对路径给 Python。 */
async function extractReferenceImage(home: string, raw: Buffer): Promise<string | undefined> {
    const image = extractMultipartImage(raw);
    if (!image) return undefined;
    const dir = path.join(home, "refs");
    await mkdir(dir, { recursive: true });
    const file = path.join(dir, `ref_${Date.now()}.${image.ext}`);
    await writeFile(file, image.bytes);
    return file;
}

const mediaTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", mp3: "audio/mpeg" };

/** 豆包网页默认按提示词自己定比例，这里把画布选的尺寸翻译成一句构图要求。 */
function ratioHint(size: unknown) {
    const match = /^(\d+)x(\d+)$/i.exec(String(size || "").trim());
    if (!match) return "";
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!width || !height) return "";
    const ratio = width / height;
    if (Math.abs(ratio - 1) < 0.05) return "，画面比例 1:1 正方形构图";
    if (Math.abs(ratio - 16 / 9) < 0.08) return "，画面比例 16:9 横屏构图";
    if (Math.abs(ratio - 9 / 16) < 0.08) return "，画面比例 9:16 竖屏构图";
    return ratio > 1 ? "，横向构图" : "，竖向构图";
}

function jobStatus(job: Job | null) {
    if (!job) return "processing";
    if (job.status === "done") return "completed";
    if (job.status === "failed") return "failed";
    return "processing";
}

export function doubaoBridge(): Plugin {
    let running = false;
    return {
        name: "doubao-standalone",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || "/", "http://localhost");
                if (!url.pathname.startsWith("/doubao/")) return next();
                const host = req.headers.host || "";
                const sameOrigin = /^(127\.0\.0\.1|localhost):\d+$/.test(host) && (!req.headers.origin || req.headers.origin === `http://${host}`) && req.headers["sec-fetch-site"] !== "cross-site";
                const json = (status: number, value: unknown) => {
                    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
                    res.end(JSON.stringify(value));
                };
                if (!sameOrigin) return json(403, { error: "豆包通道只允许本机画布访问。" });

                const readBody = async () => {
                    const chunks: Buffer[] = [];
                    for await (const chunk of req) chunks.push(Buffer.from(chunk));
                    return Buffer.concat(chunks);
                };

                void (async () => {
                    try {
                        const home = await doubaoHome();
                        if (url.pathname === "/doubao/status" && req.method === "GET") {
                            const [session, login, jobs] = await Promise.all([readSession(home), readLoginState(home), readJobStats(home)]);
                            return json(200, {
                                loggedIn: session.loggedIn && !running && !["waiting", "expired", "closed", "timeout", "error"].includes(login.state),
                                state: running ? "waiting" : login.state,
                                message: login.message,
                                loginAt: login.state === "done" ? Math.floor((login.at || 0) / 1000) : 0,
                                home,
                                browserOpen: await cdpAlive(),
                                cookieCount: session.cookieCount,
                                jobs,
                            });
                        }
                        if (url.pathname === "/doubao/login" && req.method === "POST") {
                            if (draining) return json(409, { error: "还有豆包任务在运行，请等任务结束后再登录。" });
                            if (running) return json(409, { error: "登录窗口已经打开了，请先在窗口里完成登录。" });
                            running = true;
                            // 先停掉可能存在的后台无头实例，避免占用 profile 导致可见登录窗口打不开
                            await stopBrowser(home);
                            const child = spawn(pythonPath, [loginScript], {
                                cwd: path.dirname(loginScript),
                                env: { ...process.env, DOUBAO_HOME: home, DOUBAO_CDP: `http://127.0.0.1:${cdpPort}`, PYTHONIOENCODING: "utf-8" },
                                stdio: "ignore",
                                windowsHide: true,
                                detached: true,
                            });
                            child.once("exit", () => { running = false; });
                            child.once("error", () => { running = false; });
                            child.unref();
                            return json(200, { ok: true, message: "已打开豆包登录窗口，登录成功后会自动保存。" });
                        }
                        if (url.pathname === "/doubao/logout" && req.method === "POST") {
                            await stopBrowser(home);
                            await rm(path.join(home, "session.json"), { force: true });
                            await rm(path.join(home, "status.json"), { force: true });
                            await rm(path.join(home, "profile"), { recursive: true, force: true });
                            return json(200, { ok: true, message: "已退出豆包登录，并清除本机登录态。" });
                        }
                        if (url.pathname === "/doubao/v1/models" && req.method === "GET") {
                            return json(200, {
                                object: "list",
                                data: [
                                    { id: "doubao-image", object: "model", owned_by: "doubao", description: "豆包图片生成（网页额度）" },
                                    { id: "doubao-video", object: "model", owned_by: "doubao", description: "豆包视频生成（网页额度）" },
                                    { id: "doubao-voice", object: "model", owned_by: "doubao", description: "豆包网页配音" },
                                ],
                            });
                        }
                        if (url.pathname === "/doubao/v1/audio/speech" && req.method === "POST") {
                            const body = JSON.parse((await readBody()).toString("utf8") || "{}");
                            if (body?.model !== "doubao-voice" || typeof body.input !== "string" || !body.input.trim())
                                return json(400, { error: { message: "请选择豆包配音并填写台词。" } });
                            const login = await readLoginState(home);
                            if (running || login.state === "waiting") return json(409, { error: { message: "请先在豆包窗口完成登录。" } });
                            if (!(await readSession(home)).loggedIn || ["expired", "closed", "timeout", "error"].includes(login.state))
                                return json(401, { error: { message: "请在画布的豆包设置中重新登录。" } });
                            const id = await enqueue(home, "audio", doubaoVoicePrompt(body), undefined, () => res.destroyed);
                            if (res.destroyed) return;
                            const job = await readJob(home, id);
                            if (job?.status !== "done" || job.file !== id + ".mp3") return json(422, { error: { message: job?.message || "豆包未返回可用配音。" } });
                            return serveMedia(home, job.file, res, json);
                        }
                        if (url.pathname === "/doubao/v1/images/generations" && req.method === "POST") {
                            const body = JSON.parse((await readBody()).toString("utf8") || "{}") as { prompt?: string; model?: string; size?: string };
                            const prompt = String(body.prompt || "").trim();
                            if (!prompt) return json(400, { error: { message: "提示词不能为空" } });
                            const session = await readSession(home);
                            if (!session.loggedIn) return json(401, { error: { message: "豆包还没有登录，请先在设置的「豆包」里登录。" } });
                            const id = await enqueue(home, "image", `${prompt}${ratioHint(body.size)}`);
                            return json(200, { object: "image.task", task_id: id, id, status: "queued" });
                        }
                        const imageTask = /^\/doubao\/v1\/images\/tasks\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
                        if (imageTask && req.method === "GET") {
                            const job = await readJob(home, imageTask[1]);
                            if (!job) return json(404, { error: { message: "任务不存在" } });
                            const status = jobStatus(job);
                            if (status === "failed") return json(200, { object: "image.task", task_id: job.id, status: "failed", error: { message: job.message || "豆包生成失败" } });
                            if (status === "completed" && job.file) return json(200, { object: "image.task", task_id: job.id, status: "completed", data: [{ url: `/doubao/v1/media/${job.file}` }] });
                            return json(200, { object: "image.task", task_id: job.id, status: "processing", message: job.message || "生成中" });
                        }
                        if (url.pathname === "/doubao/v1/videos" && req.method === "POST") {
                            const raw = await readBody();
                            const text = raw.toString("utf8");
                            const prompt = /name="prompt"\r\n\r\n([\s\S]*?)\r\n--/.exec(text)?.[1] || /name="prompt"\r\n\r\n([\s\S]*)$/.exec(text)?.[1] || "";
                            const size = /name="size"\r\n\r\n([\s\S]*?)\r\n--/.exec(text)?.[1] || "";
                            if (!prompt.trim()) return json(400, { error: { message: "提示词不能为空" } });
                            const session = await readSession(home);
                            if (!session.loggedIn) return json(401, { error: { message: "豆包还没有登录，请先在设置的「豆包」里登录。" } });
                            // 未传参考图时支持纯文生视频：drain() 会自动先用豆包画一张首帧图，再自动图生视频
                            const image = await extractReferenceImage(home, raw);
                            const id = await enqueue(home, "video", `${prompt.trim()}${ratioHint(size)}`, image);
                            return json(200, { id, status: "queued", object: "video" });
                        }
                        const videoTask = /^\/doubao\/v1\/videos\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
                        if (videoTask && req.method === "GET") {
                            const job = await readJob(home, videoTask[1]);
                            if (!job) return json(404, { error: { message: "任务不存在" } });
                            const status = jobStatus(job);
                            if (status === "failed") return json(200, { id: job.id, status: "failed", error: { message: job.message || "豆包生成失败" } });
                            if (status === "completed" && job.file) return json(200, { id: job.id, status: "completed", video_url: `/doubao/v1/media/${job.file}` });
                            return json(200, { id: job.id, status: "processing", progress: 0 });
                        }
                        const videoContent = /^\/doubao\/v1\/videos\/([A-Za-z0-9_-]+)\/content$/.exec(url.pathname);
                        if (videoContent && req.method === "GET") {
                            const job = await readJob(home, videoContent[1]);
                            if (!job?.file) return json(404, { error: { message: "视频还没有生成完成" } });
                            return serveMedia(home, job.file, res, json);
                        }
                        const media = /^\/doubao\/v1\/media\/([A-Za-z0-9_.-]+)$/.exec(url.pathname);
                        if (media && req.method === "GET") {
                            return serveMedia(home, media[1], res, json);
                        }
                        return json(404, { error: "豆包接口不存在。" });
                    } catch (error) {
                        return json(500, { error: error instanceof Error ? error.message : "豆包操作失败" });
                    }
                })();
            });
        },
    };
}

async function serveMedia(home: string, name: string, res: import("node:http").ServerResponse, json: (status: number, value: unknown) => void) {
    const file = path.join(home, "media", path.basename(name));
    try {
        const info = await stat(file);
        if (!info.isFile()) return json(404, { error: "文件不存在" });
        const ext = path.extname(file).slice(1).toLowerCase();
        res.writeHead(200, { "Content-Type": mediaTypes[ext] || "application/octet-stream", "Content-Length": info.size, "Cache-Control": "no-store" });
        createReadStream(file).pipe(res);
    } catch {
        return json(404, { error: "文件不存在" });
    }
}
