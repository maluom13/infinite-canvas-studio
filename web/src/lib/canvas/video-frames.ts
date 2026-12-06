/**
 * 视频反推用的"关键帧拼图"。
 *
 * 文本模型只能看图、看不了视频，所以先把视频抽成 2×2 四帧拼成一张，
 * 一次请求就能覆盖开头/中段/结尾的构图变化。抽帧在浏览器里做，
 * 不依赖本地 ffmpeg（旧版本的视频节点没有服务端副本，只有 blob URL）。
 */
export type VideoGrid = { dataUrl: string; width: number; height: number; frameCount: number };

const DEFAULT_POINTS = [0.12, 0.38, 0.64, 0.9];

export async function captureVideoGrid(src: string, points: number[] = DEFAULT_POINTS): Promise<VideoGrid | null> {
    const video = document.createElement("video");
    video.src = src;
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.crossOrigin = "anonymous";

    await new Promise<void>((resolve, reject) => {
        const done = () => resolve();
        video.addEventListener("loadeddata", done, { once: true });
        video.addEventListener("error", () => reject(new Error("视频读取失败")), { once: true });
        // 有些 blob 只有元数据就先 resolve，靠 seek 时的 waiting 再等
        video.addEventListener("loadedmetadata", done, { once: true });
        window.setTimeout(() => resolve(), 8000);
    });
    if (!Number.isFinite(video.duration) || video.duration <= 0) return null;

    const seek = (time: number) => new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => { if (!settled) { settled = true; video.removeEventListener("seeked", finish); resolve(); } };
        video.addEventListener("seeked", finish, { once: true });
        video.currentTime = Math.min(Math.max(time, 0), Math.max(0, video.duration - 0.05));
        window.setTimeout(finish, 2500);
    });

    const cols = 2;
    const rows = Math.ceil(points.length / cols);
    // 单帧窄一点，控制请求体积（总宽约 960）
    const frameWidth = 480;
    const frameHeight = Math.round((video.videoHeight || 9) / (video.videoWidth || 16) * frameWidth);
    const canvas = document.createElement("canvas");
    canvas.width = frameWidth * cols;
    canvas.height = frameHeight * rows;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let drawn = 0;
    for (let index = 0; index < points.length; index += 1) {
        await seek(video.duration * points[index]);
        const x = (index % cols) * frameWidth;
        const y = Math.floor(index / cols) * frameHeight;
        try {
            ctx.drawImage(video, x, y, frameWidth, frameHeight);
            drawn += 1;
        } catch {
            // 单帧失败不影响其它帧
        }
    }
    if (!drawn) return null;
    return { dataUrl: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height, frameCount: drawn };
}
