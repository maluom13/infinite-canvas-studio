import { Modal, Select, Slider } from "antd";
import { Scissors, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

/** 时间线里的一段：只存"从哪到哪"，真正裁切交给本地 ffmpeg */
export type TimelineClip = {
    id: string;
    title: string;
    url: string;
    thumb?: string;
    /** 原始时长（秒） */
    duration: number;
    /** 入点 / 出点（秒） */
    start: number;
    end: number;
};

export type TimelineRatio = "keep" | "9:16" | "1:1" | "16:9";

const fmt = (seconds: number) => {
    const value = Math.max(0, seconds);
    return `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}.${String(Math.floor((value % 1) * 10))}`;
};

export function VideoTimelineEditor({
    open,
    clips,
    ratio,
    exporting,
    onRatioChange,
    onClose,
    onExport,
}: {
    open: boolean;
    clips: TimelineClip[];
    ratio: TimelineRatio;
    exporting: boolean;
    onRatioChange: (value: TimelineRatio) => void;
    onClose: () => void;
    onExport: (clips: TimelineClip[], ratio: TimelineRatio) => void;
}) {
    const [items, setItems] = useState<TimelineClip[]>(clips);
    const [active, setActive] = useState(0);

    useEffect(() => {
        setItems(clips);
        setActive(0);
    }, [clips]);

    const total = useMemo(() => items.reduce((sum, clip) => sum + Math.max(0.2, clip.end - clip.start), 0), [items]);
    const current = items[Math.min(active, items.length - 1)];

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

    return (
        <Modal
            open={open}
            onCancel={onClose}
            footer={null}
            centered
            width={980}
            destroyOnHidden
            title={
                <div className="flex items-center gap-2">
                    <Scissors className="size-4" />
                    时间线剪辑
                    <span className="text-xs font-normal text-stone-500">{items.length} 段 · 总时长 {fmt(total)}</span>
                </div>
            }
        >
            {/* 预览：只做定位预览，不用它当剪辑器 */}
            <div className="mb-3 overflow-hidden rounded-xl bg-black">
                {current ? (
                    <video
                        key={`${current.id}-${current.start}`}
                        src={current.url}
                        poster={current.thumb}
                        controls
                        playsInline
                        preload="metadata"
                        className="mx-auto max-h-[300px] w-auto"
                        onLoadedMetadata={(event) => {
                            event.currentTarget.currentTime = current.start;
                        }}
                    />
                ) : (
                    <div className="grid h-40 place-items-center text-xs text-stone-400">没有片段了</div>
                )}
            </div>

            <div className="mb-3 flex items-center gap-2 overflow-x-auto pb-2">
                {items.map((clip, index) => (
                    <button
                        key={clip.id}
                        type="button"
                        onClick={() => setActive(index)}
                        className={`group relative w-32 shrink-0 rounded-lg border p-1 text-left transition ${index === active ? "border-sky-500 bg-sky-50/60 dark:bg-sky-500/10" : "border-black/10 hover:border-black/25 dark:border-white/15"}`}
                    >
                        <div className="relative mb-1 h-16 overflow-hidden rounded bg-black">
                            {clip.thumb ? <img src={clip.thumb} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center text-[10px] text-stone-400">无封面</span>}
                            <span className="absolute left-1 top-1 rounded bg-black/60 px-1 text-[10px] text-white">{index + 1}</span>
                            <span className="absolute right-1 bottom-1 rounded bg-black/60 px-1 text-[10px] text-white">{fmt(clip.end - clip.start)}</span>
                        </div>
                        <div className="truncate text-[11px]" title={clip.title}>{clip.title}</div>
                        <div className="mt-1 flex items-center justify-between text-[10px] text-stone-500">
                            <span onClick={(event) => { event.stopPropagation(); move(index, -1); }} className="cursor-pointer rounded px-1 hover:bg-black/5">◀</span>
                            <span onClick={(event) => { event.stopPropagation(); remove(index); }} className="cursor-pointer rounded px-1 text-red-500 hover:bg-red-50"><Trash2 className="size-3" /></span>
                            <span onClick={(event) => { event.stopPropagation(); move(index, 1); }} className="cursor-pointer rounded px-1 hover:bg-black/5">▶</span>
                        </div>
                    </button>
                ))}
            </div>

            {current ? (
                <div className="mb-3 rounded-xl border border-black/10 p-3 dark:border-white/10">
                    <div className="mb-2 flex items-center justify-between text-xs text-stone-500">
                        <span>
                            第 {active + 1} 段：{current.title}
                        </span>
                        <span>
                            入 {current.start.toFixed(2)}s · 出 {current.end.toFixed(2)}s · 用 {Math.max(0.2, current.end - current.start).toFixed(2)}s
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
                </div>
            ) : null}

            <div className="flex items-center justify-between gap-3 border-t border-black/10 pt-3 dark:border-white/10">
                <div className="flex items-center gap-2 text-xs text-stone-500">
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
                </div>
                <div className="flex items-center gap-2">
                    <span className="text-xs text-stone-500">合计 {fmt(total)}</span>
                    <button
                        type="button"
                        disabled={exporting || !items.length}
                        onClick={() => onExport(items.filter((clip) => clip.end - clip.start > 0.15), ratio)}
                        className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white transition disabled:opacity-50"
                    >
                        {exporting ? "正在合成…" : "导出成片"}
                    </button>
                </div>
            </div>
        </Modal>
    );
}
