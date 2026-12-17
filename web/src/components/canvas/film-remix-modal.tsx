import { Button, Input, Modal, Select, Switch, Tag } from "antd";
import { ArrowDown, ArrowUp, RefreshCw, Scissors, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import type { FilmRemixRecipe } from "@/lib/canvas/series-continuation";
import type { CanvasNodeData } from "@/types/canvas";

export type FilmRemixResult = {
    orderedVideoIds: string[];
    bgmNodeId: string;
    ratio: "keep" | "16:9" | "9:16" | "1:1";
    transition: "auto" | "none" | "fade" | "dissolve";
    burnSubtitles: boolean;
    subtitleStyle: "outline" | "bar" | "punch" | "yellow" | "minimal";
    introTitle: string;
    outroFade: boolean;
    letterbox: boolean;
};

type Props = {
    open: boolean;
    recipe: FilmRemixRecipe | null;
    allVideoNodes: CanvasNodeData[];
    allAudioNodes: CanvasNodeData[];
    /** 按 configNodeId 查该镜所有候选视频（方便 0 成本换同镜其他候选） */
    getTakesForConfig: (configId: string) => CanvasNodeData[];
    /** 只重拍单镜（不重跑其他镜头），返回新生成的视频节点 id */
    onReshootSegment: (configId: string, title: string) => Promise<string | null>;
    onClose: () => void;
    onRestitch: (result: FilmRemixResult) => void;
};

type SegmentRow = {
    key: string;
    videoId: string;
    configId: string;
    title: string;
};

export function FilmRemixModal(props: Props) {
    const { open, recipe, allVideoNodes, allAudioNodes, getTakesForConfig, onReshootSegment, onClose, onRestitch } = props;
    const [rows, setRows] = useState<SegmentRow[]>([]);
    const [bgmNodeId, setBgmNodeId] = useState("");
    const [ratio, setRatio] = useState<"keep" | "16:9" | "9:16" | "1:1">("keep");
    const [transition, setTransition] = useState<"auto" | "none" | "fade" | "dissolve">("auto");
    const [burnSubtitles, setBurnSubtitles] = useState(true);
    const [subtitleStyle, setSubtitleStyle] = useState<"outline" | "bar" | "punch" | "yellow" | "minimal">("outline");
    const [introTitle, setIntroTitle] = useState("");
    const [outroFade, setOutroFade] = useState(true);
    const [letterbox, setLetterbox] = useState(false);
    const [reshootingKey, setReshootingKey] = useState("");

    useEffect(() => {
        if (!open || !recipe) return;
        setRows(
            recipe.segmentNodeIds.map((vid, idx) => ({
                key: `${vid}-${idx}`,
                videoId: vid,
                configId: recipe.segmentConfigIds[idx] || "",
                title: recipe.segmentTitles[idx] || `镜${idx + 1}`,
            })),
        );
        setBgmNodeId(recipe.bgmNodeId || "");
        setRatio(recipe.ratio || "keep");
        setTransition(recipe.transition || "auto");
        setBurnSubtitles(recipe.burnSubtitles ?? true);
        setSubtitleStyle(recipe.subtitleStyle || "outline");
        setIntroTitle(recipe.introTitle || "");
        setOutroFade(recipe.outroFade ?? true);
        setLetterbox(recipe.letterbox ?? false);
        setReshootingKey("");
    }, [open, recipe]);

    const videoMap = new Map(allVideoNodes.map((n) => [n.id, n]));

    const moveRow = (idx: number, delta: number) => {
        setRows((prev) => {
            const target = idx + delta;
            if (target < 0 || target >= prev.length) return prev;
            const copy = [...prev];
            const [moved] = copy.splice(idx, 1);
            copy.splice(target, 0, moved);
            return copy;
        });
    };

    const handleReshoot = async (row: SegmentRow) => {
        if (!row.configId) return;
        setReshootingKey(row.key);
        try {
            const nextVideoId = await onReshootSegment(row.configId, row.title);
            if (nextVideoId) {
                setRows((prev) => prev.map((item) => (item.key === row.key ? { ...item, videoId: nextVideoId } : item)));
            }
        } finally {
            setReshootingKey("");
        }
    };

    return (
        <Modal
            open={open}
            title={
                <div className="flex items-center gap-2">
                    <Scissors className="size-4 text-emerald-500" />
                    <span>成片精剪 & 单镜重拍台</span>
                    {recipe?.title ? <Tag color="cyan">{recipe.title}</Tag> : null}
                </div>
            }
            width={760}
            onCancel={onClose}
            footer={
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-stone-400">仅重拍不满意的单个镜头或微调包装/配乐，其他镜头零消耗直接复用</span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={!rows.length || Boolean(reshootingKey)}
                            onClick={() =>
                                onRestitch({
                                    orderedVideoIds: rows.map((r) => r.videoId).filter((id) => videoMap.has(id)),
                                    bgmNodeId,
                                    ratio,
                                    transition,
                                    burnSubtitles,
                                    subtitleStyle,
                                    introTitle,
                                    outroFade,
                                    letterbox,
                                })
                            }
                        >
                            🎬 重新合成成片（{rows.length} 段）
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1 text-sm">
                <div className="space-y-2">
                    <div className="text-xs font-medium text-stone-400">分镜片段清单（支持单镜重抽、切换同镜候选、调序或删除）</div>
                    {rows.map((row, idx) => {
                        const node = videoMap.get(row.videoId);
                        const takes = row.configId ? getTakesForConfig(row.configId) : [];
                        const busy = reshootingKey === row.key;
                        return (
                            <div
                                key={row.key}
                                className="flex flex-wrap items-center gap-3 rounded-lg border border-stone-200/70 bg-stone-50/40 p-2 dark:border-white/10 dark:bg-white/[0.03]"
                            >
                                <div className="h-14 w-24 shrink-0 overflow-hidden rounded bg-black/40">
                                    {node?.metadata?.content ? (
                                        <video src={node.metadata.content} muted playsInline className="h-full w-full object-cover" />
                                    ) : (
                                        <div className="grid h-full w-full place-items-center text-[11px] text-stone-500">已删除</div>
                                    )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-semibold">#{idx + 1} {row.title}</span>
                                        {node?.metadata?.durationMs ? (
                                            <Tag className="m-0 text-[10px]">{Math.round(node.metadata.durationMs / 1000)}s</Tag>
                                        ) : null}
                                    </div>
                                    {takes.length > 1 ? (
                                        <Select
                                            size="small"
                                            className="w-48"
                                            value={row.videoId}
                                            onChange={(val) =>
                                                setRows((prev) => prev.map((item) => (item.key === row.key ? { ...item, videoId: val } : item)))
                                            }
                                            options={takes.map((t, tIdx) => ({
                                                value: t.id,
                                                label: `候选 ${tIdx + 1} · ${t.title || t.id.slice(0, 6)}`,
                                            }))}
                                        />
                                    ) : (
                                        <div className="truncate text-[11px] text-stone-400">{node?.title || row.videoId}</div>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    {row.configId ? (
                                        <Button
                                            size="small"
                                            icon={<RefreshCw className="size-3.5" />}
                                            loading={busy}
                                            disabled={Boolean(reshootingKey && !busy)}
                                            onClick={() => void handleReshoot(row)}
                                        >
                                            重拍此镜
                                        </Button>
                                    ) : null}
                                    <Button size="small" icon={<ArrowUp className="size-3.5" />} disabled={idx === 0} onClick={() => moveRow(idx, -1)} />
                                    <Button size="small" icon={<ArrowDown className="size-3.5" />} disabled={idx === rows.length - 1} onClick={() => moveRow(idx, 1)} />
                                    <Button
                                        size="small"
                                        danger
                                        icon={<Trash2 className="size-3.5" />}
                                        disabled={rows.length <= 1}
                                        onClick={() => setRows((prev) => prev.filter((item) => item.key !== row.key))}
                                    />
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* 配乐、转场与成片包装微调 */}
                <div className="space-y-2 rounded-lg border border-stone-200/70 p-3 dark:border-white/10">
                    <div className="text-xs font-medium text-stone-400">成片包装与配乐微调</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">背景配乐</span>
                            <Select
                                size="small"
                                className="min-w-0 flex-1"
                                allowClear
                                placeholder="保留原片声 / 不额外混 BGM"
                                value={bgmNodeId || undefined}
                                onChange={(val) => setBgmNodeId(val || "")}
                                options={allAudioNodes.map((n) => ({ value: n.id, label: n.title || "音频节点" }))}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">转场节奏</span>
                            <Select
                                size="small"
                                className="min-w-0 flex-1"
                                value={transition}
                                onChange={(v) => setTransition(v)}
                                options={[
                                    { value: "auto", label: "自动推荐" },
                                    { value: "none", label: "院线硬切" },
                                    { value: "fade", label: "柔和淡入淡出" },
                                    { value: "dissolve", label: "平滑叠化" },
                                ]}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">成片画幅</span>
                            <Select
                                size="small"
                                className="min-w-0 flex-1"
                                value={ratio}
                                onChange={(v) => setRatio(v)}
                                options={[
                                    { value: "keep", label: "保持原片清晰度（推荐）" },
                                    { value: "16:9", label: "16:9 横屏" },
                                    { value: "9:16", label: "9:16 竖屏" },
                                    { value: "1:1", label: "1:1 方形" },
                                ]}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">片头片名</span>
                            <Input
                                size="small"
                                className="min-w-0 flex-1"
                                allowClear
                                value={introTitle}
                                onChange={(e) => setIntroTitle(e.target.value)}
                                placeholder="留空不加片头"
                            />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-stone-500">
                        <div className="flex items-center gap-1.5">
                            <span>烧字幕</span>
                            <Switch size="small" checked={burnSubtitles} onChange={setBurnSubtitles} />
                            {burnSubtitles ? (
                                <Select
                                    size="small"
                                    className="w-28"
                                    value={subtitleStyle}
                                    onChange={(v) => setSubtitleStyle(v)}
                                    options={[
                                        { value: "outline", label: "白字描边" },
                                        { value: "minimal", label: "院线细白" },
                                        { value: "punch", label: "爆款大字" },
                                        { value: "bar", label: "半透黑底" },
                                        { value: "yellow", label: "港片黄字" },
                                    ]}
                                />
                            ) : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                            <span>片尾渐隐</span>
                            <Switch size="small" checked={outroFade} onChange={setOutroFade} />
                        </div>
                        <div className="flex items-center gap-1.5">
                            <span>2.39:1 黑边</span>
                            <Switch size="small" checked={letterbox} onChange={setLetterbox} />
                        </div>
                    </div>
                </div>
            </div>
        </Modal>
    );
}
