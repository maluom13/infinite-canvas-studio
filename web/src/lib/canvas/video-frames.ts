/**
 * 视频反推用的"时间序列抽样帧"。
 *
 * 文本模型看不了视频本身，只能看图，所以按时间顺序抽 6 帧拼成一张，
 * 并在每帧角上标出时间点（0.3s / 1.2s …），让模型能判断动作先后与节奏，
 * 而不是把六帧当成六张互不相关的图片。
 *
 * 抽帧完全在浏览器里做，不依赖本地 ffmpeg（老视频节点只有 blob URL），
 * 也不落任何画布节点 —— 调用方拿到 dataUrl 后直接当作一次带图问答发出去。
 */
export type VideoGrid = { dataUrl: string; width: number; height: number; frameCount: number; duration: number; timestamps: number[] };

// 6 帧覆盖整条时间轴：开头两帧看起势，中间看变化，结尾看落点
const DEFAULT_POINTS = [0.05, 0.22, 0.4, 0.58, 0.76, 0.94];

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

    // 3 列 2 行：6 帧时总宽 1020、高约 1200，比 2×3 的长条更容易被视觉模型完整读入
    const cols = points.length > 4 ? 3 : 2;
    const rows = Math.ceil(points.length / cols);
    const frameWidth = 340;
    const frameHeight = Math.round((video.videoHeight || 9) / (video.videoWidth || 16) * frameWidth);
    const canvas = document.createElement("canvas");
    canvas.width = frameWidth * cols;
    canvas.height = frameHeight * rows;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    let drawn = 0;
    const timestamps: number[] = [];
    for (let index = 0; index < points.length; index += 1) {
        const at = video.duration * points[index];
        await seek(at);
        const x = (index % cols) * frameWidth;
        const y = Math.floor(index / cols) * frameHeight;
        try {
            ctx.drawImage(video, x, y, frameWidth, frameHeight);
            // 每帧标时间点：模型据此判断先后与节奏
            const label = `${at.toFixed(1)}s`;
            ctx.font = "600 22px sans-serif";
            const labelWidth = ctx.measureText(label).width;
            ctx.fillStyle = "rgba(0,0,0,0.55)";
            ctx.fillRect(x + 8, y + 8, labelWidth + 16, 32);
            ctx.fillStyle = "#fff";
            ctx.fillText(label, x + 16, y + 31);
            drawn += 1;
            timestamps.push(Number(at.toFixed(1)));
        } catch {
            // 单帧失败不影响其它帧
        }
    }
    if (!drawn) return null;
    return { dataUrl: canvas.toDataURL("image/jpeg", 0.85), width: canvas.width, height: canvas.height, frameCount: drawn, duration: Number(video.duration.toFixed(1)), timestamps };
}

/**
 * 把视频（blob URL / http URL）读成 data URL，供支持视频输入的渠道（Muse / Gemini）直接看原片。
 * 超过 ~40MB 的视频大概率会被渠道拒绝，调用方要准备好退回抽帧。
 */
export async function fetchAsDataUrl(src: string): Promise<string | null> {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
    });
}

/**
 * 取视频首帧当封面（成片节点生成后不设 poster 会先显示黑块）。
 * 用 <video> 解码一帧画到 canvas，转 JPEG；失败返回 null，不阻断主流程。
 */
export async function captureVideoCover(blob: Blob): Promise<Blob | null> {
    const url = URL.createObjectURL(blob);
    try {
        const video = document.createElement("video");
        video.src = url;
        video.muted = true;
        video.preload = "auto";
        await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve();
            video.onerror = () => reject(new Error("视频首帧解码失败"));
        });
        if (!video.videoWidth) return null;
        try {
            video.currentTime = Math.min(0.15, (video.duration || 1) / 2);
            await new Promise<void>((resolve) => {
                const done = () => resolve();
                video.onseeked = done;
                setTimeout(done, 600);
            });
        } catch {
            // 不支持 seek 就画第一帧
        }
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
        return await new Promise<Blob | null>((resolve) => canvas.toBlob((value) => resolve(value), "image/jpeg", 0.82));
    } catch {
        return null;
    } finally {
        URL.revokeObjectURL(url);
    }
}
