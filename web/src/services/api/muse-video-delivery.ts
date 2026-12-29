// 本机通道的地址也可能只有回环地址和端口，不能只根据网址判断。
export function museVideoPollAttempts(model: string, seconds: unknown) {
    if (/muse/i.test(model) && Number(seconds) >= 20) return 780;
    if (/(?:^|::)muse-video$/i.test(model)) return 360;
}

export type MuseVideoResult = {
    kind?: string;
    bytes?: number;
    actual_seconds?: number;
    width?: number;
    height?: number;
};

// 成片字节数吻合时复用服务实测时长，避免后台页面一直等隐藏播放器的元数据事件。
export function museVideoMeta(result: MuseVideoResult | undefined, blob?: Blob) {
    if (!blob?.size || result?.kind !== "video" || result.bytes !== blob.size) return;
    const { actual_seconds: seconds, width, height } = result;
    if (!seconds || seconds <= 0 || !Number.isFinite(seconds)) return;
    const durationMs = Math.round(seconds * 1000);
    if (width && height && width > 0 && height > 0 && Number.isInteger(width) && Number.isInteger(height)) {
        return { durationMs, width, height };
    }
    // 老任务没有像素尺寸，沿用节点画幅，不把封面尺寸写成视频分辨率。
    return { durationMs };
}
