import { spawn } from "node:child_process";
import { createWriteStream, existsSync, openSync, closeSync, writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { clampVideoSeconds } from "../src/lib/media-size";
import { FFMPEG } from "./runtime-paths";
import { REMAKE_POLL_MS, type RemakeJob } from "./remake-types";
import { analyzeRemakeFaces } from "./remake-face-analysis";
import { buildRemakePrompt, type FaceAnalysis } from "./remake-face-prompt";
import { dataPath, FFPROBE, PROJECT_ROOT, PYTHON } from "./runtime-paths";
import { toChineseErrorMessage } from "../src/services/api/api-error";

export const jobRoot = dataPath("remake-jobs");
export const validId = (id: string) => /^[a-zA-Z0-9_-]+$/.test(id);
export async function saveJob(dir: string, job: RemakeJob) {
    await writeFile(path.join(dir, "job.json.tmp"), JSON.stringify(job));
    await rename(path.join(dir, "job.json.tmp"), path.join(dir, "job.json"));
}
export function isWorkerAlive(dir: string) {
    try { const pid = Number(readFileSync(path.join(dir, "worker.lock"), "utf8")); if (!Number.isSafeInteger(pid) || pid < 1) return true; process.kill(pid, 0); return true; }
    catch (error) { return (error as NodeJS.ErrnoException).code !== "ENOENT" && (error as NodeJS.ErrnoException).code !== "ESRCH"; }
}
export function runCommand(exe: string, args: string[]) {
    return new Promise<string>((resolve, reject) => {
        const child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        let stdout = "", stderr = "";
        child.stdout.on("data", (data) => stdout += data); child.stderr.on("data", (data) => stderr += data);
        child.once("error", reject); child.once("close", (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr || "本地视频处理失败")));
    });
}
export type WorkerDependencies = {
    analyze: (job: RemakeJob, index: number, dir: string) => Promise<FaceAnalysis>;
    split: (dir: string) => Promise<Array<{ start: number; end: number }>>;
    submit: (job: RemakeJob, index: number, dir: string) => Promise<string>;
    poll: (id: string, dir: string, index: number) => Promise<{ state: "pending" | "failed" | "completed"; width?: number; height?: number }>;
    delay: () => Promise<void>;
};
// Only this worker writes job.json after upload. Commands are separate marker files.
export async function runJob(dir: string, deps: WorkerDependencies) {
    const job: RemakeJob = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
    try {
        if (job.state === "completed" || job.state === "uploading") return;
        if (job.segments.some((segment) => segment.state === "submitting" && !segment.taskId)) {
            throw new Error("上次提交结果未知，已暂停以避免重复扣费。请先在 Muse 核对该段任务，不能直接重提。");
        }
        job.error = undefined;
        if (existsSync(path.join(dir, "retry"))) {
            for (const segment of job.segments) if (segment.state === "failed") { segment.state = "pending"; delete segment.taskId; }
            await saveJob(dir, job);
            unlinkSync(path.join(dir, "retry"));
        }
        if (!job.segments.length) {
            job.state = "splitting"; await saveJob(dir, job);
            job.segments = (await deps.split(dir)).map(({ start, end }) => ({ start, end, state: "pending" }));
            if (!job.segments.length) throw new Error("未切出有效视频片段");
            await saveJob(dir, job);
        }
        for (let index = 0; index < job.segments.length; index++) {
            const segment = job.segments[index];
            if (segment.state === "completed") continue;
            if (existsSync(path.join(dir, "pause"))) { job.state = "paused"; await saveJob(dir, job); return; }
            job.state = "running";
            if (!segment.taskId) {
                await saveJob(dir, job);
                if (!segment.faceAnalysis) {
                    segment.faceAnalysis = await deps.analyze(job, index, dir);
                    // 首段的观察作为全片「基准外观」，后续段逐字复用，减少跨段换脸。
                    segment.generationPrompt = buildRemakePrompt(job.prompt, segment.faceAnalysis, {
                        index, total: job.segments.length, start: segment.start, end: segment.end,
                        lookSummary: job.segments[0].faceAnalysis?.summary,
                    });
                    await saveJob(dir, job);
                }
                if (existsSync(path.join(dir, "pause"))) { job.state = "paused"; await saveJob(dir, job); return; }
                segment.state = "submitting"; await saveJob(dir, job);
                segment.taskId = await deps.submit(job, index, dir);
                segment.state = "polling"; await saveJob(dir, job);
            }
            // Muse 视频单条最长等 10 分钟（MUSE2API_VIDEO_TIMEOUT 默认 600s）。
            // 以前只轮询 5 分钟，生成稍慢就「查询等待已结束」，要人工点继续。
            for (let attempt = 0; attempt < 260; attempt++) {
                const result = await deps.poll(segment.taskId, dir, index);
                if (result.state === "failed") { segment.state = "failed"; throw new Error(`第 ${index + 1} 段生成失败。Muse 已返回失败状态，已暂停后续提交。`); }
                if (result.state === "completed") { Object.assign(segment, { state: "completed", width: result.width, height: result.height }); await saveJob(dir, job); break; }
                if (attempt === 259) throw new Error("查询等待已结束（约 10 分钟），任务编号已保存；点击继续只查询原任务，不会重复提交。");
                await deps.delay();
            }
        }
        job.state = "completed"; await saveJob(dir, job);
    } catch (error) {
        job.state = "paused";
        job.error = summarizeFailure(error);
        await saveJob(dir, job);
    }
}

/**
 * ffmpeg 的原始报错是几十行 encoder 信息，直接丢到面板上像乱码。
 * 面板只显示一句人话，完整内容仍留在 job.json 里供排查。
 */
function summarizeFailure(error: unknown) {
    const text = error instanceof Error ? error.message : String(error ?? "后台任务失败");
    if (/malloc of size|Error while opening encoder|Error sending frames to consumers/i.test(text)) {
        return "视频转码失败：源视频分辨率过高、内存不够。现在会自动降到 1080p 再试；如果仍然失败，请换 1080p 以内的源视频。";
    }
    if (/No such filter|Invalid argument|Error initializing/i.test(text)) {
        return `视频处理参数不被支持：${text.split(/\r?\n/)[0].slice(0, 160)}`;
    }
    const first = text.split(/\r?\n/).filter((line) => line.trim())[0] || "后台任务失败";
    const translated = toChineseErrorMessage(first, "后台任务失败");
    return translated.length > 300 ? `${translated.slice(0, 300)}…` : translated;
}

/**
 * 拆段复刻走画布自己的 Muse 通道（随包 Muse2API），不再读 MuseCanvas 的 install.json。
 * 旧协议的 18611 已经不再启动，继续读它只会「提交失败」。
 */
function readMuseChannel(): { base: string; origin: string; key: string } {
    const files = [
        dataPath("muse2api", ".env"),
        path.join(PROJECT_ROOT, "muse2api", ".env"),
        "D:\\CodexOutputs\\muse2api\\.env",
        "D:\\muse2api\\.env",
    ];
    for (const file of files) {
        try {
            const text = readFileSync(file, "utf8");
            const map: Record<string, string> = {};
            for (const line of text.split(/\r?\n/)) {
                const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
                if (match) map[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
            }
            if (map.MUSE2API_KEY) {
                const origin = `http://127.0.0.1:${Number(map.MUSE2API_PORT) || 18610}`;
                return { origin, base: `${origin}/v1`, key: map.MUSE2API_KEY };
            }
        } catch {
            // 换下一个位置
        }
    }
    throw new Error("Muse 通道还没配置好：先到画布「配置 → Muse」登录或启动服务，再重试拆段复刻。");
}

async function museRequest(endpoint: string, init?: RequestInit) {
    const { base, key } = readMuseChannel();
    return fetch(`${base}${endpoint}`, { ...init, headers: { Authorization: `Bearer ${key}` } });
}
async function payload(response: Response) {
    if (!response.ok) throw new Error(`Muse 请求失败（HTTP ${response.status}），请检查账号及原任务状态。`);
    const json = await response.json();
    if (json.code !== undefined && json.code !== 0 && json.code !== "0") throw new Error("Muse 返回失败状态，请检查原任务。");
    return json.data || json;
}
export const productionDependencies: WorkerDependencies = {
    analyze: (job, index, dir) => analyzeRemakeFaces(job, index, dir, runCommand),
    async split(dir) {
        await runCommand(PYTHON, [path.join(path.dirname(fileURLToPath(import.meta.url)), "split_scenes.py"), path.join(dir, "source.video"), path.join(dir, "scenes.json"), dir, "segments", "files"]);
        return JSON.parse(await readFile(path.join(dir, "scenes.json"), "utf8")).scenes;
    },
    async submit(job, index, dir) {
        const form = new FormData();
        for (const [key, value] of Object.entries({ model: job.model, prompt: job.segments[index].generationPrompt!, seconds: clampVideoSeconds(String(job.segments[index].end - job.segments[index].start)), size: job.size, ratio: job.ratio, resolution_name: job.resolution, generate_audio: String(job.generateAudio), watermark: String(job.watermark), mode: "reference" })) form.append(key, value);
        form.append("video[]", new Blob([await readFile(path.join(dir, `scene-${String(index).padStart(5, "0")}.mp4`))], { type: "video/mp4" }), "reference.mp4");
        // 服装/人物以图为准：模型对「参考图」的还原度明显高于只靠文字或整段视频。
        // 首帧就是这一段的服装基准，单独作为 image 参考一起提交。
        const frame = path.join(dir, `scene-${String(index).padStart(5, "0")}.jpg`);
        if (existsSync(frame)) form.append("image[]", new Blob([await readFile(frame)], { type: "image/jpeg" }), "first-frame.jpg");
        // 段间衔接（snapshot chaining）：把上一段的最后一帧作为额外参考，
        // 让人物/服装/光线在切点处接得上，避免每段都"重新起范"。
        if (index > 0) {
            const previous = path.join(dir, `scene-${String(index - 1).padStart(5, "0")}.mp4`);
            const bridge = path.join(dir, `bridge-${String(index).padStart(5, "0")}.jpg`);
            if (!existsSync(bridge) && existsSync(previous)) {
                await runCommand(FFMPEG, ["-y", "-loglevel", "error", "-sseof", "-0.2", "-i", previous, "-frames:v", "1", "-q:v", "3", bridge]).catch(() => {});
            }
            if (existsSync(bridge)) form.append("image[]", new Blob([await readFile(bridge)], { type: "image/jpeg" }), "previous-last-frame.jpg");
        }
        const result = await payload(await museRequest("/videos", { method: "POST", body: form }));
        const id = result.id || result.task_id;
        if (typeof id !== "string" || !id) throw new Error("Muse 未返回任务编号，提交状态未知，请核对后处理。");
        return id;
    },
    async poll(id, dir, index) {
        const result = await payload(await museRequest(`/videos/${encodeURIComponent(id)}`));
        if (["failed", "cancelled"].includes(result.status)) return { state: "failed" };
        const rawUrl = String(result.url || result.video_url || result.result_url || result.content?.video_url || result.video?.url || "");
        if (result.status !== "completed" && !rawUrl) return { state: "pending" };
        if (!rawUrl) throw new Error("任务显示完成，但没有返回视频地址。任务编号已保存。");
        // 媒体地址可能是相对路径；Muse2API 的 /v1/media 不需要鉴权，直接下载。
        const downloadUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `${readMuseChannel().origin}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
        const response = await fetch(downloadUrl);
        if (!response.ok || !response.body) throw new Error("结果下载失败，已保留任务编号，继续时重新获取原结果。");
        const temp = path.join(dir, `result-${index}.part`), output = path.join(dir, `result-${index}.mp4`);
        await pipeline(Readable.fromWeb(response.body as never), createWriteStream(temp));
        const info = JSON.parse(await runCommand(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", temp]));
        if (!info.streams?.[0]?.width) throw new Error("下载结果不是可播放的视频，已保留原任务编号。");
        await rename(temp, output);
        return { state: "completed", width: info.streams[0].width, height: info.streams[0].height };
    },
    delay: () => new Promise((resolve) => setTimeout(resolve, REMAKE_POLL_MS)),
};

async function main(id: string) {
    if (!validId(id)) throw new Error("Invalid job ID");
    const dir = path.join(jobRoot, id), lock = path.join(dir, "worker.lock");
    if (existsSync(lock)) { if (isWorkerAlive(dir)) return; unlinkSync(lock); }
    let fd: number;
    try { fd = openSync(lock, "wx"); } catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return; throw error; }
    try { writeFileSync(fd, String(process.pid)); closeSync(fd); await runJob(dir, productionDependencies); }
    finally { unlinkSync(lock); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv[2]).catch(() => { process.exitCode = 1; });
}
