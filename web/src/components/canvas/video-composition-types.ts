/** 时间线里的一段：只存"从哪到哪"，真正裁切交给本地 ffmpeg */
export type TimelineClip = {
    id: string;
    title: string;
    url: string;
    storageKey?: string;
    thumb?: string;
    /** 原始时长（秒） */
    duration: number;
    /** 入点 / 出点（秒） */
    start: number;
    end: number;
    /** 未能探测到真实时长时保持原片完整长度，不按兜底时长截断 */
    keepFull?: boolean;
    /** 片段播放速度，导出时同步处理画面与声音 */
    speed?: number;
    /** 片段音量，0 为静音，1 为原音量 */
    volume?: number;
    /** 片段画面风格预设 */
    filter?: "none" | "cinematic" | "warm" | "cool" | "mono";
};

export type TimelineRatio = "keep" | "9:16" | "1:1" | "16:9";

export type TimelineVoice = {
    url?: string;
    storageKey?: string;
    file?: File;
    name: string;
    voiceVolume: number;
    originalVolume: number;
    /** AI 配音使用电影级人声处理，包含去低频、压缩和响度统一 */
    enhance?: boolean;
};

export type TimelineExportOptions = {
    ratio: TimelineRatio;
    transition: number;
    transitionStyle: string;
    voice?: TimelineVoice | null;
    music?: TimelineMusic | null;
    /** 导出时一并烧字幕，省掉第二遍编码 */
    burnSubtitles: boolean;
    subtitleStyle: string;
    /** 若由 AI 配音等提供了精准时间轴，则跳过 ASR 零错字直烧 */
    subtitleCues?: Array<{ start: number; end: number; text: string }>;
    /** 电影片头黑幕渐显片名（留空不加） */
    introTitle?: string;
    /** 片尾 1 秒黑场渐隐（视频与音频同步淡出） */
    outroFade?: boolean;
    /** 2.39:1 电影宽银幕上下黑边 */
    letterbox?: boolean;
};

/** 背景音乐：可以来自画布上的音频节点，也可以临时选一个本地文件 */
export type TimelineMusic = {
    /** 画布音频节点的 url（和 file 二选一） */
    url?: string;
    storageKey?: string;
    file?: File;
    name: string;
    loop: boolean;
    musicVolume: number;
    originalVolume: number;
    /** 说话时自动把音乐压下去 */
    duck: boolean;
    duckDepth: number;
    /** 音乐起播偏移（秒，供听歌成片截取高潮段对齐原曲） */
    offsetSec?: number;
};
