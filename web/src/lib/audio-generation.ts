export const audioVoiceOptions = [
    { value: "alloy", label: "温柔女声" },
    { value: "ash", label: "自然男声" },
    { value: "ballad", label: "沉稳男声" },
    { value: "coral", label: "灵动女声" },
    { value: "echo", label: "低沉男声" },
    { value: "fable", label: "叙事男声" },
    { value: "nova", label: "明亮女声" },
    { value: "onyx", label: "磁性男声" },
    { value: "sage", label: "清晰女声" },
    { value: "shimmer", label: "轻柔女声" },
    { value: "verse", label: "故事男声" },
    { value: "marin", label: "自然女声" },
    { value: "cedar", label: "厚实男声" },
];

/** 本机 voice-refs 的默认显示名。用户导入的音色由本地服务返回实际标签。 */
export const localAudioVoiceLabels: Record<string, string> = {
    xiaoni: "晓妮 · 温柔女声",
    "ref-05": "参考音色 05 · 自然声线",
    "ref-11": "参考音色 11 · 沉稳声线",
    "ref-12": "参考音色 12 · 灵动声线",
};

/** 常用的本地表现预设，避免每次只填几个形容词而仍然像播音。 */
export const audioPerformancePresets = [
    { value: "cinematic", label: "电影旁白", instructions: "沉稳克制，句间留出呼吸，重要词轻重分明，句尾自然收住，不要广告播音腔" },
    { value: "dialogue", label: "自然对白", instructions: "像真人当面说话，有轻微呼吸和停顿，语气随句意变化，不要播音腔" },
    { value: "emotional", label: "情绪表达", instructions: "根据内容表达真实情绪，重点词有轻微重音，避免夸张和机械地逐字念" },
    { value: "suspense", label: "悬疑低语", instructions: "压低音量，语速稍慢，停顿明显，关键字轻微加重，保持克制" },
    { value: "documentary", label: "纪录片", instructions: "清晰自然，语速稳定，信息准确，少夸张，句尾干净" },
] as const;

export const audioFormatOptions = [
    { value: "mp3", label: "MP3" },
    { value: "wav", label: "WAV" },
    { value: "opus", label: "Opus" },
    { value: "aac", label: "AAC" },
    { value: "flac", label: "FLAC" },
    { value: "pcm", label: "PCM" },
];

export function normalizeAudioVoiceValue(value: string) {
    const normalized = String(value || "").trim();
    // 允许 voice-refs 中的本地音色 ID 和导入音色 ID，不能把它们归一化回 alloy。
    return audioVoiceOptions.some((item) => item.value === normalized) || /^[\w.-]{1,100}$/.test(normalized) ? normalized : "alloy";
}

export function normalizeAudioFormatValue(value: string) {
    return audioFormatOptions.some((item) => item.value === value) ? value : "mp3";
}

export function normalizeAudioSpeedValue(value: string) {
    const speed = Number(value);
    if (!Number.isFinite(speed)) return "1";
    return String(Math.max(0.25, Math.min(4, Number(speed.toFixed(2)))));
}

export function audioVoiceLabel(value: string) {
    const voice = normalizeAudioVoiceValue(value);
    return audioVoiceOptions.find((item) => item.value === voice)?.label || localAudioVoiceLabels[voice] || (voice.startsWith("local-") ? "已导入本地音色" : voice);
}

export function audioFormatLabel(value: string) {
    const format = normalizeAudioFormatValue(value);
    return audioFormatOptions.find((item) => item.value === format)?.label || format;
}

export function audioSpeedLabel(value: string) {
    return `${normalizeAudioSpeedValue(value)}x`;
}

export function audioMimeType(format: string) {
    if (format === "wav") return "audio/wav";
    if (format === "opus") return "audio/opus";
    if (format === "aac") return "audio/aac";
    if (format === "flac") return "audio/flac";
    if (format === "pcm") return "audio/pcm";
    return "audio/mpeg";
}
