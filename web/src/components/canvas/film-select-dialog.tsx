import type { Review } from "@/lib/canvas/product-creator";
import { useEffect, useState } from "react";
import { Button, Modal, Tag } from "antd";
import { Check, Film } from "lucide-react";

import { getMediaBlob } from "@/services/file-storage";
import type { CanvasNodeData } from "@/types/canvas";

export type FilmSegmentCandidates = {
    segmentIndex: number;
    title: string;
    takes: CanvasNodeData[];
    reviews?: Record<string, Review>;
};

type Props = {
    open: boolean;
    segments: FilmSegmentCandidates[];
    onClose: () => void;
    onStitch: (pickedNodes: CanvasNodeData[]) => void;
};

/**
 * 智能成片「分镜挑片合成」弹窗：
 * 每段并排展示 1~4 条 5s/10s 候选视频，可直接在弹窗内播放对比，
 * 为每段选出最满意的一条后，一键按顺序合成最终成片（并自动匹配配乐）。
 */
export function FilmSelectDialog({ open, segments, onClose, onStitch }: Props) {
    const [selectedBySegment, setSelectedBySegment] = useState<Record<number, string>>({});
    const [videoUrls, setVideoUrls] = useState<Record<string, string>>({});

    // 已审片时只预选通过的候选，没有通过项则留给用户挑选
    useEffect(() => {
        if (!open) return;
        const init: Record<number, string> = {};
        for (const seg of segments) {
            const best = seg.takes.filter(n=>seg.reviews?.[n.id]?.status === "通过").sort((a,b)=>(seg.reviews?.[b.id]?.score ?? -1)-(seg.reviews?.[a.id]?.score ?? -1))[0] || (seg.reviews ? undefined : seg.takes[0]);
            if (best) init[seg.segmentIndex] = best.id;
        }
        setSelectedBySegment(init);
    }, [open, segments]);

    // 为所有候选视频节点生成稳定可播的 blob URL（兼容刷新/IndexedDB 存储）
    useEffect(() => {
        if (!open) return;
        let cancelled = false;
        const createdUrls: string[] = [];
        const allTakes = segments.flatMap((seg) => seg.takes);
        void (async () => {
            const next: Record<string, string> = {};
            for (const node of allTakes) {
                const storageKey = node.metadata?.storageKey;
                if (storageKey) {
                    const blob = await getMediaBlob(storageKey).catch(() => null);
                    if (blob) {
                        const url = URL.createObjectURL(blob);
                        createdUrls.push(url);
                        next[node.id] = url;
                        continue;
                    }
                }
                if (node.metadata?.content) {
                    next[node.id] = node.metadata.content;
                }
            }
            if (!cancelled) setVideoUrls(next);
        })();
        return () => {
            cancelled = true;
            for (const url of createdUrls) URL.revokeObjectURL(url);
        };
    }, [open, segments]);

    const pickedNodes = segments
        .map((seg) => {
            const pickedId = selectedBySegment[seg.segmentIndex];
            return seg.takes.find((node) => node.id === pickedId);
        })
        .filter((node): node is CanvasNodeData => Boolean(node));

    const totalSec = pickedNodes.reduce((sum, node) => sum + Math.max(1, Math.round((node.metadata?.durationMs || 5000) / 1000)), 0);

    return (
        <Modal
            title={
                <div className="flex items-center gap-2.5">
                    <Film className="size-4 text-blue-500" />
                    <span>挑片合成（为每段挑选最佳候选）</span>
                    <Tag color="blue" className="m-0">
                        共 {segments.length} 段 · 约 {totalSec} 秒
                    </Tag>
                </div>
            }
            open={open}
            onCancel={onClose}
            width={920}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                        所有候选视频均已保留在画布上；点击下方视频可直接播放对比，点卡片即可切换本段选中项
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>暂不合成，留在画布</Button>
                        <Button
                            type="primary"
                            disabled={pickedNodes.length === 0 || pickedNodes.length !== segments.length}
                            onClick={() => onStitch(pickedNodes)}
                        >
                            合成所选 {pickedNodes.length} 段成片（含自动配乐）
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="max-h-[65vh] space-y-4 overflow-y-auto pr-1">
                {segments.map((seg) => {
                    const selectedId = selectedBySegment[seg.segmentIndex];
                    return (
                        <div
                            key={seg.segmentIndex}
                            className="space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/50 p-3 dark:border-white/10 dark:bg-white/[0.02]"
                        >
                            <div className="flex items-center justify-between text-xs font-medium">
                                <span className="text-stone-700 dark:text-stone-200">
                                    第 {seg.segmentIndex + 1} 段 · {seg.title}
                                </span>
                                <span className="text-stone-400">{!selectedId && <b className="text-amber-500">请手动选择　</b>}{seg.takes.length} 条候选</span>
                            </div>
                            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-4">
                                {seg.takes.map((node, takeIdx) => {
                                    const review = seg.reviews?.[node.id];
                                    const active = node.id === selectedId;
                                    const src = videoUrls[node.id] || "";
                                    const sec = node.metadata?.durationMs ? `${(node.metadata.durationMs / 1000).toFixed(1)}s` : "";
                                    return (
                                        <div
                                            key={node.id}
                                            onClick={() =>
                                                setSelectedBySegment((prev) => ({ ...prev, [seg.segmentIndex]: node.id }))
                                            }
                                            className={`cursor-pointer overflow-hidden rounded-lg border transition ${
                                                active
                                                    ? "border-blue-500 ring-2 ring-blue-500/35"
                                                    : "border-stone-200 hover:border-stone-400 dark:border-white/15 dark:hover:border-white/35"
                                            }`}
                                        >
                                            {review && <p className={"p-2 text-xs " + (review.status === "通过" ? "text-emerald-500" : "text-red-500")}>{review.status}{review.score!=null ? " · "+review.score+" 分" : ""} · {review.note}</p>}
                                            <div className="relative aspect-video w-full bg-black">
                                                {src ? (
                                                    <video
                                                        src={src}
                                                        controls
                                                        preload="metadata"
                                                        className="h-full w-full object-contain"
                                                        onClick={(event) => event.stopPropagation()}
                                                    />
                                                ) : (
                                                    <div className="flex h-full items-center justify-center text-xs text-stone-400">
                                                        加载中…
                                                    </div>
                                                )}
                                                {active ? (
                                                    <span className="pointer-events-none absolute top-1.5 left-1.5 flex items-center gap-0.5 rounded bg-blue-500 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow">
                                                        <Check className="size-3" />已选
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className="flex items-center justify-between px-2 py-1.5 text-[11px]">
                                                <span className="font-medium text-stone-700 dark:text-stone-200">
                                                    候选 #{takeIdx + 1}
                                                </span>
                                                <span className="text-stone-400">{sec}</span>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>
        </Modal>
    );
}
