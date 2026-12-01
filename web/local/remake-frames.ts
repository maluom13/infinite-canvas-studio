/**
 * 抽帧验片：把「参考原片这一段的帧」和「生成结果的帧」摆在一起看。
 *
 * 抽帧不放 worker 里做，原因是老任务、失败重试、以及换机器打开旧任务都需要补帧；
 * 放到接口里按需生成，第一次点慢一点，之后走磁盘缓存。
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { FFMPEG, FFPROBE } from "./runtime-paths";
import { runCommand } from "./remake-worker";

/** 取开头、中间、结尾三处；避开 0 和 1，防止黑场或转场帧。 */
export const FRAME_RATIOS = [0.1, 0.5, 0.9] as const;
export const FRAME_LABELS = ["开头", "中间", "结尾"] as const;

/** 按总时长换算成秒，保留两位，方便排查。 */
export function frameTimes(duration: number) {
    if (!Number.isFinite(duration) || duration <= 0) return [];
    return FRAME_RATIOS.map((ratio) => Math.max(0, Math.min(duration - 0.05, duration * ratio)));
}

export async function probeDuration(file: string) {
    const json = JSON.parse(await runCommand(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "json", file]));
    const value = Number(json.format?.duration);
    if (!Number.isFinite(value) || value <= 0) throw new Error("读不到视频时长，可能文件损坏。");
    return value;
}

/**
 * 缓存判断：帧文件比源文件新才算有效。
 * 重试会覆盖 result-N.mp4，mtime 变化后自动重抽。
 */
async function isFresh(frame: string, source: string) {
    try {
        const [frameInfo, sourceInfo] = await Promise.all([stat(frame), stat(source)]);
        // 太小基本是上次写入失败留下的半截文件，重抽一次更稳。
        return frameInfo.size > 200 && frameInfo.mtimeMs >= sourceInfo.mtimeMs;
    } catch { return false; }
}

/** 抽一帧。横图按宽 560、竖图按高 560，够看清构图和人物，又不至于把弹窗撑爆。 */
async function extract(video: string, output: string, seconds: number) {
    await runCommand(FFMPEG, ["-y", "-loglevel", "error", "-ss", seconds.toFixed(2), "-i", video, "-frames:v", "1", "-vf", "scale='if(gt(iw,ih),560,-2)':'if(gt(iw,ih),-2,560)'", "-q:v", "5", output]);
    if (!existsSync(output)) throw new Error("抽帧没有生成文件，请检查本机 FFmpeg。");
}

/**
 * 同一张帧同时只抽一次。
 * 两个页面（或连点两次）同时请求同一段时，两个 ffmpeg 会抢同一个输出文件，
 * Windows 上直接报 error -13 Permission denied——这不是 FFmpeg 坏了，是写入打架。
 */
const inflight = new Map<string, Promise<void>>();

async function ensureFrame(source: string, frame: string, seconds: number) {
    if (await isFresh(frame, source)) return;
    const running = inflight.get(frame);
    if (running) { await running; return; }
    const task = (async () => {
        // 先写唯一临时文件再改名，避免半截文件被当成有效缓存。
        // 临时文件也必须以 .jpg 结尾：ffmpeg 靠扩展名推断输出格式，否则直接报 Invalid argument。
        const temp = `${frame}.tmp-${process.pid}-${Date.now()}.jpg`;
        try {
            await extract(source, temp, seconds);
            await rename(temp, frame);
        } catch (error) {
            await unlink(temp).catch(() => { });
            throw error;
        }
    })();
    inflight.set(frame, task);
    try { await task; } finally { inflight.delete(frame); }
}

export type FrameSet = { duration: number; frames: string[] };

/**
 * 给某一段生成两套帧：参考原片、生成结果。
 * 参考段还没切出来或结果还没生成时，对应字段返回 null，由界面给出说明。
 */
export async function buildFrames(dir: string, index: number): Promise<{
    index: number;
    labels: readonly string[];
    reference: FrameSet | null;
    output: FrameSet | null;
}> {
    const reference = path.join(dir, `scene-${String(index).padStart(5, "0")}.mp4`);
    const output = path.join(dir, `result-${index}.mp4`);
    const cache = path.join(dir, "frames");
    const collect = async (source: string, prefix: string): Promise<FrameSet | null> => {
        if (!existsSync(source)) return null;
        const duration = await probeDuration(source);
        const times = frameTimes(duration);
        if (!times.length) return null;
        await mkdir(cache, { recursive: true });
        const files: string[] = [];
        for (let slot = 0; slot < times.length; slot++) {
            // -v2：抽帧尺寸规则改过一次，换文件名让旧缓存自动失效。
            const frame = path.join(cache, `${prefix}-${index}-${slot}-v2.jpg`);
            try {
                await ensureFrame(source, frame, times[slot]);
            } catch (error) {
                console.warn("[抽帧失败]", frame, error instanceof Error ? error.message : error);
                throw new Error("抽帧失败：本机 FFmpeg 没有成功写出图片，请检查安装或磁盘空间。");
            }
            files.push(frame);
        }
        return { duration, frames: await Promise.all(files.map(async (file) => `data:image/jpeg;base64,${(await readFile(file)).toString("base64")}`)) };
    };
    return { index, labels: FRAME_LABELS, reference: await collect(reference, "ref"), output: await collect(output, "out") };
}
