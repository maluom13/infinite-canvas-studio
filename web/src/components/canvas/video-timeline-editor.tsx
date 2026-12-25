import { Input, Modal, Select, Slider, Switch } from "antd";
import { Copy, Pause, Play, RotateCcw, Scissors, Trash2, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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

const fmt = (seconds: number) => {
    const value = Math.max(0, seconds);
    return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}.${String(Math.floor((value % 1) * 10))}`;
};

export function VideoTimelineEditor({
    open,
    clips,
    ratio,
    musicOptions = [],
    exporting,
    onRatioChange,
    onClose,
    onExport,
}: {
    open: boolean;
    clips: TimelineClip[];
    ratio: TimelineRatio;
    exporting: boolean;
    musicOptions?: Array<{ id: string; title: string; url: string; storageKey?: string }>;
    onRatioChange: (value: TimelineRatio) => void;
    onClose: () => void;
    onExport: (clips: TimelineClip[], options: TimelineExportOptions) => void;
}) {
    const [items, setItems] = useState<TimelineClip[]>(() => clips.map((clip) => ({ ...clip, speed: clip.speed ?? 1, volume: clip.volume ?? 1, filter: clip.filter ?? "none" })));
    const [active, setActive] = useState(0);
    const [playing, setPlaying] = useState(false);
    /** 连续预览：播到某段末尾就跳下一段，所以要知道"该从哪开始" */
    const [pendingFrom, setPendingFrom] = useState<number | null>(null);
    const [globalTime, setGlobalTime] = useState(0);
    const [transition, setTransition] = useState(0.3);
    const [transitionStyle, setTransitionStyle] = useState("fade");
    const [burnSubtitles, setBurnSubtitles] = useState(true);
    const [subtitleStyle, setSubtitleStyle] = useState("outline");
    const [musicId, setMusicId] = useState("none");
    const [musicFile, setMusicFile] = useState<File | null>(null);
    const [musicLoop, setMusicLoop] = useState(true);
    const [musicVolume, setMusicVolume] = useState(35);
    const [originalVolume, setOriginalVolume] = useState(100);
    const [duck, setDuck] = useState(true);
    const [duckDepth, setDuckDepth] = useState(12);
    const [introTitle, setIntroTitle] = useState("");
    const [outroFade, setOutroFade] = useState(true);
    const [letterbox, setLetterbox] = useState(false);
    const [dragIndex, setDragIndex] = useState<number | null>(null);
    const videoRef = useRef<HTMLVideoElement | null>(null);

    useEffect(() => {
        setItems(clips.map((clip) => ({ ...clip, speed: clip.speed ?? 1, volume: clip.volume ?? 1, filter: clip.filter ?? "none" })));
        setActive(0);
        setPlaying(false);
        setGlobalTime(0);
    }, [clips]);

    const lengths = useMemo(() => items.map((clip) => Math.max(0.2, (clip.end - clip.start) / Math.max(0.5, clip.speed ?? 1))), [items]);
    const total = useMemo(() => lengths.reduce((sum, value) => sum + value, 0), [lengths]);
    const offsets = useMemo(() => lengths.map((_, index) => lengths.slice(0, index).reduce((sum, value) => sum + value, 0)), [lengths]);
    const current = items[Math.min(active, Math.max(0, items.length - 1))];

    const patch = (id: string, change: Partial<TimelineClip>) => setItems((prev) => prev.map((clip) => (clip.id === id ? { ...clip, ...change } : clip)));
    const move = (index: number, delta: number) => {
        const next = [...items];
        const target = index + delta;
        if (target < 0 || target >= next.length) return;
        [next[index], next[target]] = [next[target], next[index]];
        setItems(next);
        setActive(target);
    };
    const remove = (index: number) => {
        setItems((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
        setActive((prev) => Math.max(0, Math.min(prev, items.length - 2)));
    };
    const duplicate = (index: number) => {
        const source = items[index];
        if (!source) return;
        const clone: TimelineClip = { ...source, id: `${source.id}-copy-${Date.now()}`, title: `${source.title} · 副本` };
        setItems((prev) => [...prev.slice(0, index + 1), clone, ...prev.slice(index + 1)]);
        setActive(index + 1);
        setPendingFrom(clone.start);
    };
    const splitCurrent = () => {
        if (!current) return;
        const playhead = videoRef.current?.currentTime ?? (current.start + current.end) / 2;
        if (playhead <= current.start + 0.2 || playhead >= current.end - 0.2) return;
        const stamp = Date.now();
        const left: TimelineClip = { ...current, id: `${current.id}-a-${stamp}`, title: `${current.title} · 前`, end: playhead };
        const right: TimelineClip = { ...current, id: `${current.id}-b-${stamp}`, title: `${current.title} · 后`, start: playhead };
        setItems((prev) => {
            const index = prev.findIndex((clip) => clip.id === current.id);
            if (index < 0) return prev;
            return [...prev.slice(0, index), left, right, ...prev.slice(index + 1)];
        });
        setActive((index) => index + 1);
        setPendingFrom(playhead);
    };
    const moveTo = (from: number, to: number) => {
        if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return;
        const next = [...items];
        const [picked] = next.splice(from, 1);
        next.splice(to, 0, picked);
        setItems(next);
        setActive(to);
    };
    const seekGlobal = (fraction: number) => {
        if (!items.length || !total) return;
        const target = Math.max(0, Math.min(total, fraction * total));
        let index = lengths.findIndex((length, itemIndex) => target < (offsets[itemIndex] || 0) + length || itemIndex === lengths.length - 1);
        if (index < 0) index = items.length - 1;
        const local = Math.max(0, Math.min(lengths[index], target - (offsets[index] || 0)));
        setPlaying(false);
        videoRef.current?.pause();
        setActive(index);
        setPendingFrom(items[index].start + local * Math.max(0.5, items[index].speed ?? 1));
        setGlobalTime(target);
    };

    /** 跳到第 index 段并从它的入点开始；playing 为真就接着播 */
    const goTo = useCallback(
        (index: number) => {
            if (index < 0 || index >= items.length) {
                setPlaying(false);
                return;
            }
            setActive(index);
            setPendingFrom(items[index].start);
        },
        [items],
    );

    // 段切换后：把播放头拉到入点，需要的话自动开播
    useEffect(() => {
        const video = videoRef.current;
        if (!video || pendingFrom === null) return;
        try {
            video.currentTime = pendingFrom;
        } catch {
            // 元数据还没到，交给 loadedmetadata
        }
        if (playing) void video.play().catch(() => undefined);
        setPendingFrom(null);
    }, [active, pendingFrom, playing]);

    const handleTime = () => {
        const video = videoRef.current;
        if (!video || !current) return;
        const local = Math.max(0, (video.currentTime - current.start) / Math.max(0.5, current.speed ?? 1));
        setGlobalTime((offsets[active] || 0) + Math.min(local, lengths[active]));
        if (video.currentTime >= current.end - 0.05) {
            if (active + 1 < items.length) goTo(active + 1);
            else {
                setPlaying(false);
                video.pause();
            }
        }
    };

    const togglePlay = () => {
        const video = videoRef.current;
        if (!video) return;
        if (playing) {
            video.pause();
            setPlaying(false);
            return;
        }
        const atEnd = globalTime >= total - 0.1;
        setPlaying(true);
        if (atEnd) {
            setGlobalTime(0);
            goTo(0);
            return;
        }
        if (video.currentTime < current.start || video.currentTime > current.end) {
            goTo(active);
            return;
        }
        void video.play().catch(() => undefined);
    };

    const progress = total ? Math.min(1, globalTime / total) : 0;

    return (
        <Modal
            open={open}
            onCancel={() => {
                setPlaying(false);
                onClose();
            }}
            footer={null}
            centered
            width={1100}
            destroyOnHidden
            title={
                <div className="flex items-center gap-2">
                    <Scissors className="size-4" />
                    时间线剪辑
                    <span className="text-xs font-normal text-stone-500">
                        {items.length} 段 · 总时长 {fmt(total)}
                    </span>
                </div>
            }
        >
            <div className="relative mb-2 overflow-hidden rounded-xl bg-black">
                {current ? (
                    <video
                        key={current.id}
                        ref={videoRef}
                        src={current.url}
                        poster={current.thumb}
                        playsInline
                        preload="metadata"
                        className="mx-auto max-h-[300px] w-auto"
                        onClick={togglePlay}
                        onTimeUpdate={handleTime}
                        onLoadedMetadata={(event) => {
                            event.currentTarget.playbackRate = Math.max(0.5, Math.min(2, current.speed ?? 1));
                            event.currentTarget.volume = Math.max(0, Math.min(1, current.volume ?? 1));
                            event.currentTarget.currentTime = current.start;
                        }}
                        onEnded={() => {
                            if (active + 1 < items.length) goTo(active + 1);
                            else setPlaying(false);
                        }}
                    />
                ) : (
                    <div className="grid h-40 place-items-center text-xs text-stone-400">没有片段了</div>
                )}
                {current ? <span className="pointer-events-none absolute bottom-3 left-3 rounded-md bg-black/60 px-2 py-1 text-[11px] text-white">片段 {Math.min(active, items.length - 1) + 1} · {fmt(current.end - current.start)}</span> : null}
            </div>

            {/* 连续播放控制 + 整条进度 */}
            <div className="mb-3 flex items-center gap-3">
                <button type="button" onClick={togglePlay} className="grid size-9 place-items-center rounded-full bg-sky-600 text-white transition hover:bg-sky-700" title={playing ? "暂停" : "从头连续播放"}>
                    {playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
                </button>
                <button
                    type="button"
                    onClick={() => {
                        setPlaying(false);
                        videoRef.current?.pause();
                        setGlobalTime(0);
                        goTo(0);
                    }}
                    className="grid size-9 place-items-center rounded-full border border-black/10 text-stone-600 transition hover:bg-black/5 dark:border-white/15 dark:text-stone-300"
                    title="回到开头"
                >
                    <RotateCcw className="size-4" />
                </button>
                <div
                    role="slider"
                    tabIndex={0}
                    aria-label="成片播放进度"
                    aria-valuemin={0}
                    aria-valuemax={total}
                    aria-valuenow={globalTime}
                    onClick={(event) => seekGlobal(event.nativeEvent.offsetX / Math.max(1, event.currentTarget.clientWidth))}
                    onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        const step = Math.max(0.5, total / 100);
                        seekGlobal((globalTime + (event.key === "ArrowRight" ? step : -step)) / Math.max(1, total));
                    }}
                    className="relative h-2 flex-1 cursor-pointer overflow-hidden rounded-full bg-black/10 outline-none ring-sky-500/30 focus-visible:ring-2 dark:bg-white/10"
                >
                    <div className="absolute inset-y-0 left-0 bg-sky-500" style={{ width: `${progress * 100}%` }} />
                    <span className="absolute top-1/2 size-3 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `calc(${progress * 100}% - 6px)` }} />
                    {offsets.slice(1).map((offset) => (
                        <span key={offset} className="absolute inset-y-0 w-px bg-white/60" style={{ left: `${(offset / (total || 1)) * 100}%` }} />
                    ))}
                </div>
                <span className="w-24 shrink-0 text-right text-[11px] tabular-nums text-stone-500">
                    {fmt(globalTime)} / {fmt(total)}
                </span>
            </div>

            <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
                <span>片段</span>
                <span>拖动卡片可排序 · 点击片段切换预览</span>
            </div>
            <div className="mb-3 flex items-center gap-2 overflow-x-auto pb-2">
                {items.map((clip, index) => {
                    const isActive = index === Math.min(active, items.length - 1);
                    return (
                        <button
                            key={clip.id}
                            type="button"
                            draggable
                            onDragStart={() => setDragIndex(index)}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => {
                                event.preventDefault();
                                if (dragIndex !== null) moveTo(dragIndex, index);
                                setDragIndex(null);
                            }}
                            onClick={() => {
                                setPlaying(false);
                                videoRef.current?.pause();
                                goTo(index);
                            }}
                            className={`group relative w-32 shrink-0 rounded-lg border p-1 text-left transition ${isActive ? "border-sky-500 bg-sky-50/60 dark:bg-sky-500/10" : "border-black/10 hover:border-black/25 dark:border-white/15"}`}
                        >
                            <div className="relative mb-1 h-16 overflow-hidden rounded bg-black">
                                {clip.thumb ? <img src={clip.thumb} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-[10px] text-stone-400">无封面</span>}
                                <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">{index + 1}</span>
                                <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[10px] text-white">{fmt(lengths[index])}</span>
                                {isActive && playing ? <span className="absolute inset-0 bg-sky-500/10" /> : null}
                            </div>
                            <div className="truncate text-[11px]" title={clip.title}>
                                {clip.title}
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[10px] text-stone-500">
                                <span onClick={(event) => { event.stopPropagation(); move(index, -1); }} className="cursor-pointer rounded px-1 hover:bg-black/5">◀</span>
                                <span onClick={(event) => { event.stopPropagation(); duplicate(index); }} className="cursor-pointer rounded px-1 hover:bg-black/5" title="复制片段">
                                    <Copy className="size-3" />
                                </span>
                                <span onClick={(event) => { event.stopPropagation(); remove(index); }} className="cursor-pointer rounded px-1 text-red-500 hover:bg-red-50">
                                    <Trash2 className="size-3" />
                                </span>
                                <span onClick={(event) => { event.stopPropagation(); move(index, 1); }} className="cursor-pointer rounded px-1 hover:bg-black/5">▶</span>
                            </div>
                        </button>
                    );
                })}
            </div>

            <div className="mb-1 flex items-center justify-between text-[11px] text-stone-500">
                <span>视频轨道</span>
                <span>轨道宽度按片段时长显示</span>
            </div>
            <div className="mb-3 flex h-14 min-w-0 gap-1 overflow-hidden rounded-lg border border-black/10 bg-black/[.03] p-1 dark:border-white/10 dark:bg-white/[.03]" aria-label="视频时间线">
                {items.map((clip, index) => (
                    <button
                        key={`track-${clip.id}`}
                        type="button"
                        onClick={() => goTo(index)}
                        className={`min-w-0 overflow-hidden rounded px-2 text-left text-[10px] transition ${index === active ? "bg-sky-500 text-white" : "bg-stone-300/60 text-stone-700 hover:bg-stone-300 dark:bg-white/10 dark:text-stone-300 dark:hover:bg-white/15"}`}
                        style={{ flex: `${Math.max(0.2, clip.end - clip.start)} 1 0%` }}
                        title={`${index + 1}. ${clip.title}`}
                    >
                        <span className="block truncate font-medium">片段 {index + 1}</span>
                        <span className="block truncate opacity-75">{fmt(lengths[index])}{clip.speed && clip.speed !== 1 ? ` · ${clip.speed}x` : ""}</span>
                    </button>
                ))}
            </div>

            {current ? (
                <div className="mb-3 rounded-xl border border-black/10 p-3 dark:border-white/10">
                    <div className="mb-2 flex items-center justify-between text-xs text-stone-500">
                        <span className="min-w-0 truncate pr-3">第 {Math.min(active, items.length - 1) + 1} 段 · {current.title}</span>
                        <span>
                            入 {current.start.toFixed(2)}s · 出 {current.end.toFixed(2)}s · 成片 {lengths[active]?.toFixed(2)}s
                        </span>
                    </div>
                    <Slider
                        range
                        min={0}
                        max={Math.max(0.5, current.duration)}
                        step={0.05}
                        value={[current.start, current.end]}
                        onChange={(value) => {
                            const [start, end] = value as number[];
                            patch(current.id, { start: Math.min(start, end - 0.2), end: Math.max(end, start + 0.2) });
                        }}
                        tooltip={{ formatter: (value) => `${value?.toFixed(2)}s` }}
                    />
                    <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-stone-500">
                        <span>拖动两端裁切，拖动上方片段可重新排序</span>
                        <button
                            type="button"
                            onClick={splitCurrent}
                            disabled={!videoRef.current || videoRef.current.currentTime <= current.start + 0.2 || videoRef.current.currentTime >= current.end - 0.2}
                            className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 px-2 py-1 text-sky-600 transition hover:bg-sky-500/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-sky-300"
                        >
                            <Scissors className="size-3" />从播放头分割
                        </button>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-black/10 pt-3 text-[11px] text-stone-500 sm:grid-cols-3 dark:border-white/10">
                        <label className="flex items-center gap-2">
                            速度
                            <Select
                                size="small"
                                className="flex-1"
                                value={current.speed ?? 1}
                                onChange={(value) => {
                                    const speed = Number(value);
                                    patch(current.id, { speed });
                                    if (videoRef.current) videoRef.current.playbackRate = speed;
                                }}
                                options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({ value, label: `${value}x` }))}
                            />
                        </label>
                        <label className="flex items-center gap-2">
                            音量
                            <Slider
                                className="flex-1"
                                min={0}
                                max={100}
                                value={Math.round((current.volume ?? 1) * 100)}
                                onChange={(value) => {
                                    const volume = Number(value) / 100;
                                    patch(current.id, { volume });
                                    if (videoRef.current) videoRef.current.volume = volume;
                                }}
                                tooltip={{ formatter: (value) => `${value}%` }}
                            />
                            {(current.volume ?? 1) === 0 ? <VolumeX className="size-3.5 shrink-0" /> : <Volume2 className="size-3.5 shrink-0" />}
                        </label>
                        <label className="flex items-center gap-2">
                            画面风格
                            <Select
                                size="small"
                                className="flex-1"
                                value={current.filter ?? "none"}
                                onChange={(value) => patch(current.id, { filter: value as TimelineClip["filter"] })}
                                options={[
                                    { value: "none", label: "原片" },
                                    { value: "cinematic", label: "电影质感" },
                                    { value: "warm", label: "暖色" },
                                    { value: "cool", label: "冷色" },
                                    { value: "mono", label: "黑白" },
                                ]}
                            />
                        </label>
                    </div>
                </div>
            ) : null}

            <div className="mb-3 space-y-2 rounded-xl border border-black/10 p-3 dark:border-white/10">
                <div className="flex flex-wrap items-center gap-3 text-xs text-stone-500">
                    <span className="flex items-center gap-2">
                        背景音乐
                        <Select
                            size="small"
                            value={musicId}
                            style={{ width: 180 }}
                            onChange={(value) => {
                                setMusicId(value);
                                if (value !== "local") setMusicFile(null);
                            }}
                            options={[
                                { value: "none", label: "不加音乐" },
                                ...musicOptions.map((item) => ({ value: item.id, label: item.title })),
                                { value: "local", label: "选本地文件…" },
                            ]}
                        />
                    </span>
                    {musicId === "local" ? (
                        <input
                            type="file"
                            accept="audio/*"
                            className="text-[11px]"
                            onChange={(event) => {
                                const file = event.target.files?.[0] || null;
                                setMusicFile(file);
                            }}
                        />
                    ) : null}
                    <span className="flex items-center gap-2">
                        循环
                        <Switch size="small" checked={musicLoop} onChange={setMusicLoop} />
                    </span>
                    {musicId !== "none" ? <span className="text-[11px] text-stone-400">整条铺满后自动淡出</span> : null}
                </div>
                {musicId !== "none" ? (
                    <div className="grid grid-cols-2 gap-4">
                        <label className="text-[11px] text-stone-500">
                            原声音量 {originalVolume}%
                            <Slider min={0} max={100} value={originalVolume} onChange={setOriginalVolume} tooltip={{ formatter: (value) => `${value}%` }} />
                        </label>
                        <label className="text-[11px] text-stone-500">
                            音乐音量 {musicVolume}%
                            <Slider min={0} max={100} value={musicVolume} onChange={setMusicVolume} tooltip={{ formatter: (value) => `${value}%` }} />
                        </label>
                    </div>
                ) : null}
                {musicId !== "none" ? (
                    <div className="flex items-center gap-3 text-[11px] text-stone-500">
                        <span className="flex items-center gap-2">
                            自动压低原声
                            <Switch size="small" checked={duck} onChange={setDuck} />
                        </span>
                        {duck ? (
                            <label className="flex flex-1 items-center gap-2">
                                压深 {duckDepth} dB
                                <Slider className="flex-1" min={4} max={24} value={duckDepth} onChange={setDuckDepth} tooltip={{ formatter: (value) => `${value} dB` }} />
                            </label>
                        ) : (
                            <span className="text-stone-400">关掉后音乐与人声等音量叠加，可能出现人声被盖住</span>
                        )}
                    </div>
                ) : null}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-black/10 p-3 text-xs text-stone-500 dark:border-white/10">
                <label className="flex min-w-[220px] flex-1 items-center gap-2">
                    片头标题
                    <Input
                        size="small"
                        value={introTitle}
                        onChange={(event) => setIntroTitle(event.target.value)}
                        placeholder="可选，片头黑幕渐显标题"
                        maxLength={40}
                    />
                </label>
                <span className="flex items-center gap-2">
                    片尾渐隐
                    <Switch size="small" checked={outroFade} onChange={setOutroFade} />
                </span>
                <span className="flex items-center gap-2">
                    电影黑边
                    <Switch size="small" checked={letterbox} onChange={setLetterbox} />
                </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/10 pt-3 dark:border-white/10">
                <div className="flex items-center gap-4 text-xs text-stone-500">
                    <span className="flex items-center gap-2">
                        画幅
                        <Select
                            size="small"
                            value={ratio}
                            style={{ width: 132 }}
                            onChange={(value) => onRatioChange(value as TimelineRatio)}
                            options={[
                                { value: "keep", label: "保持原比例" },
                                { value: "9:16", label: "竖屏 9:16" },
                                { value: "1:1", label: "方形 1:1" },
                                { value: "16:9", label: "横屏 16:9" },
                            ]}
                        />
                    </span>
                    <span className="flex items-center gap-2">
                        转场
                        <Switch size="small" checked={transition > 0} onChange={(checked) => setTransition(checked ? 0.3 : 0)} />
                        <Select
                            size="small"
                            value={transitionStyle}
                            disabled={!transition}
                            style={{ width: 108 }}
                            onChange={setTransitionStyle}
                            options={[
                                { value: "fade", label: "淡化" },
                                { value: "fadeblack", label: "黑场过渡" },
                                { value: "fadewhite", label: "闪白" },
                                { value: "slideleft", label: "左滑" },
                                { value: "slideup", label: "上推" },
                                { value: "circleopen", label: "圆形展开" },
                                { value: "dissolve", label: "溶解" },
                                { value: "wipeleft", label: "擦除" },
                                { value: "pixelize", label: "像素化" },
                                { value: "smoothleft", label: "平滑左移" },
                            ]}
                        />
                        <Select
                            size="small"
                            value={transition ? String(transition) : "0"}
                            disabled={!transition}
                            style={{ width: 74 }}
                            onChange={(value) => setTransition(Number(value))}
                            options={[
                                { value: "0", label: "无" },
                                { value: "0.3", label: "0.3s" },
                                { value: "0.5", label: "0.5s" },
                                { value: "0.8", label: "0.8s" },
                            ]}
                        />
                    </span>
                    <span className="flex items-center gap-2">
                        同时烧字幕
                        <Switch size="small" checked={burnSubtitles} onChange={setBurnSubtitles} />
                        <Select
                            size="small"
                            value={subtitleStyle}
                            disabled={!burnSubtitles}
                            style={{ width: 96 }}
                            onChange={setSubtitleStyle}
                            options={[
                                { value: "outline", label: "描边" },
                                { value: "bar", label: "底条" },
                                { value: "punch", label: "大字" },
                                { value: "yellow", label: "黄字" },
                                { value: "minimal", label: "细字" },
                            ]}
                        />
                    </span>
                </div>
                <div className="flex items-center gap-2">
                    <span className="text-xs text-stone-500">合计 {fmt(total)}</span>
                    <button
                        type="button"
                        disabled={exporting || !items.length}
                        onClick={() => {
                            const picked = musicOptions.find((item) => item.id === musicId);
                            const music = musicId === "none"
                                ? null
                                : musicId === "local"
                                  ? musicFile
                                      ? { file: musicFile, name: musicFile.name, loop: musicLoop, musicVolume: musicVolume / 100, originalVolume: originalVolume / 100, duck, duckDepth }
                                      : null
                                  : picked
                                    ? { url: picked.url, storageKey: picked.storageKey, name: picked.title, loop: musicLoop, musicVolume: musicVolume / 100, originalVolume: originalVolume / 100, duck, duckDepth }
                                    : null;
                            onExport(items.filter((clip) => clip.end - clip.start > 0.15), { ratio, transition, transitionStyle, music, burnSubtitles, subtitleStyle, introTitle, outroFade, letterbox });
                        }}
                        className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white transition disabled:opacity-50"
                    >
                        {exporting ? "正在合成…" : "导出成片"}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
