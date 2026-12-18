import { Button, Input, Modal, Select, Tag } from "antd";
import { Pause, Play, Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { useState } from "react";

import { loadPersistedQueue, type createBatchFilmStore, type BatchFilmItemStatus } from "@/stores/use-batch-film-store";

type Props = {
    useQueue: ReturnType<typeof createBatchFilmStore>;
    open: boolean;
    onClose: () => void;
    onStartQueue: (singleTake: boolean) => void;
    takes: number;
    onPauseQueue: () => void;
    onAddCurrentSmartFilm: () => void;
};

const STATUS_META: Record<BatchFilmItemStatus, { color: string; label: string }> = {
    picking: { color: "gold", label: "等待挑片" },
    queued: { color: "default", label: "排队中" },
    running: { color: "processing", label: "出片中" },
    waiting_quota: { color: "warning", label: "等待日限额恢复" },
    done: { color: "success", label: "已完成" },
    failed: { color: "error", label: "失败" },
};

export function BatchFilmQueueModal(props: Props) {
    const { open, onClose, onStartQueue, onPauseQueue, onAddCurrentSmartFilm } = props;
    const { items, running, paused, standbyReason, enqueue, remove, clearFinished, clearAll, retryFailed } = props.useQueue();
    const [legacy] = useState(() => loadPersistedQueue());
    const [singleTake, setSingleTake] = useState(false);
    const [bulkText, setBulkText] = useState("");
    const [bulkRatio, setBulkRatio] = useState<"16:9" | "9:16">("16:9");
    const [bulkSegments, setBulkSegments] = useState(4);
    const [bulkShotSeconds, setBulkShotSeconds] = useState<6 | 10 | 15 | 20 | 30>(6);
    const [advancedOpen, setAdvancedOpen] = useState(false);

    const queuedCount = items.filter((i) => i.status === "queued" || i.status === "waiting_quota").length;
    const failedCount = items.filter((i) => i.status === "failed").length;
    const doneCount = items.filter((i) => i.status === "done").length;

    const handleBulkAddStories = () => {
        const lines = bulkText
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
        if (!lines.length) return;
        enqueue(
            lines.map((line, idx) => ({
                mode: "story",
                title: line.slice(0, 14) || `批量剧集 #${idx + 1}`,
                premise: line,
                genre: "auto",
                visualStyle: "realistic",
                ratio: bulkRatio,
                segments: bulkSegments,
                shotSeconds: bulkShotSeconds,
                introTitle: line.slice(0, 10),
            })),
        );
        setBulkText("");
    };

    return (
        <Modal
            open={open}
            title={
                <div className="flex items-center gap-2">
                    <Zap className="size-4 text-amber-500" />
                    <span>本画布 · 批量出片</span>
                    <Tag color={running ? "processing" : "default"}>
                        {running ? (paused ? "正在暂停" : "自动出片运行中") : `待跑 ${queuedCount} 条 · 已完 ${doneCount} 条`}
                    </Tag>
                </div>
            }
            width={740}
            onCancel={onClose}
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="small" onClick={onAddCurrentSmartFilm}>
                            + 加入当前导演台配置
                        </Button>
                        {failedCount > 0 ? (
                            <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={retryFailed}>
                                重试失败（{failedCount}）
                            </Button>
                        ) : null}
                        {doneCount > 0 ? (
                            <Button size="small" onClick={clearFinished}>
                                清空已完成
                            </Button>
                        ) : null}
                        {items.length > 0 ? (
                            <Button size="small" danger disabled={running || items.some(i => i.status === "picking")} onClick={clearAll}>
                                清空全部
                            </Button>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>关闭</Button>
                        {running && !paused ? (
                            <Button icon={<Pause className="size-3.5" />} onClick={onPauseQueue}>
                                暂停队列
                            </Button>
                        ) : (
                            <Button
                                type="primary"
                                icon={<Play className="size-3.5" />}
                                disabled={running || queuedCount === 0 || items.some(i => i.status === "picking")}
                                onClick={() => onStartQueue(singleTake)}
                            >
                                {paused ? "继续队列" : `开始批量出片（${queuedCount}）`}
                            </Button>
                        )}
                    </div>
                </div>
            }
        >
            <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1 text-sm">
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.04] px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                    请保持画布页面打开。任务按顺序执行，Muse 视频次数用完后每 5 分钟检查一次。刷新后请核对已有结果，再手动启动队列。
                    {standbyReason ? <div className="mt-1 font-medium">当前状态：{standbyReason}</div> : null}
                </div>

                <label className="flex flex-wrap items-center gap-2 text-sm"><input type="checkbox" checked={singleTake} disabled={running} onChange={e=>setSingleTake(e.target.checked)} />每镜只生成一条<span className="text-xs opacity-70">本轮预计 {items.filter(i=>i.status === "queued" || i.status === "waiting_quota").reduce((sum,i)=>sum+i.segments,0) * (singleTake ? 1 : props.takes)} 条候选视频，审片与异常仍需确认</span></label>
                {legacy.length > 0 && <details className="text-xs"><summary className="cursor-pointer">旧版未归属任务（{legacy.length}）</summary>
                    <p>确认素材属于当前画布后再复制，原记录会保留。</p>
                    {legacy.map(item => <div key={item.id} className="flex items-center justify-between gap-2 py-1"><span>{item.title}</span><Button size="small" onClick={() => enqueue([item])}>复制到本画布</Button></div>)}
                </details>}
                {/* 批量粘贴多集/多主题一键入队 */}
                <div className="space-y-2 rounded-lg border border-stone-200/70 p-3 dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-400">
                        <span>批量添加剧情 · 每行一个主题</span>
                        <button type="button" className="rounded-md px-2 py-1 text-xs transition hover:bg-stone-500/10" onClick={() => setAdvancedOpen((value) => !value)}>
                            {advancedOpen ? "收起高级参数" : `高级参数 · ${bulkRatio} · ${bulkSegments}段 · ${bulkShotSeconds}s`}
                        </button>
                    </div>
                    {advancedOpen ? <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-stone-500/[0.06] px-2 py-1.5">
                            <Select
                                size="small"
                                value={bulkRatio}
                                onChange={(v) => setBulkRatio(v)}
                                options={[
                                    { value: "16:9", label: "16:9 横屏" },
                                    { value: "9:16", label: "9:16 竖屏" },
                                ]}
                            />
                            <Select
                                size="small"
                                value={bulkSegments}
                                onChange={(v) => setBulkSegments(v)}
                                options={[
                                    { value: 1, label: "1段（一镜到底）" },
                                    { value: 3, label: "3段" },
                                    { value: 4, label: "4段" },
                                    { value: 6, label: "6段" },
                                ]}
                            />
                            <Select
                                size="small"
                                value={bulkShotSeconds}
                                onChange={(v) => setBulkShotSeconds(v)}
                                options={[
                                    { value: 6, label: "6s" },
                                    { value: 10, label: "10s" },
                                    { value: 15, label: "15s" },
                                    { value: 20, label: "20s" },
                                    { value: 30, label: "30s（Muse）" },
                                ]}
                            />
                    </div> : null}
                    <div className="flex gap-2">
                        <Input.TextArea
                            rows={2}
                            value={bulkText}
                            onChange={(e) => setBulkText(e.target.value)}
                            placeholder="每行输入 1 集主题，例如：&#10;雨夜古街，女侦探拦下神秘黑衣人夺回密函&#10;次日清晨，咖啡馆里暗藏的证人突然现身"
                        />
                        <Button type="primary" ghost icon={<Plus className="size-3.5" />} className="shrink-0 self-end" onClick={handleBulkAddStories}>
                            批量入队
                        </Button>
                    </div>
                </div>

                {/* 队列列表 */}
                {items.length ? (
                    <div className="space-y-1.5">
                        {items.map((item, idx) => {
                            const meta = STATUS_META[item.status];
                            return (
                                <div
                                    key={item.id}
                                    className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-200/70 px-3 py-2 text-xs dark:border-white/10"
                                >
                                    <span className="font-mono opacity-45">#{idx + 1}</span>
                                    <Tag color={item.mode === "product" ? "gold" : "blue"} className="m-0">
                                        {item.mode === "product" ? "🛍️ 商品大片" : "🎬 剧情成片"}
                                    </Tag>
                                    <span className="min-w-0 flex-1 truncate font-medium" title={item.title}>
                                        {item.title}
                                    </span>
                                    <span className="opacity-55">
                                        {item.ratio} · {item.segments}段×{item.shotSeconds}s
                                    </span>
                                    <Tag color={meta.color} className="m-0">
                                        {meta.label}
                                    </Tag>
                                    {item.status !== "running" && item.status !== "picking" ? (
                                        <Button size="small" type="text" danger icon={<Trash2 className="size-3.5" />} onClick={() => remove(item.id)} />
                                    ) : null}
                                    {item.detail ? <div className="w-full truncate text-[11px] opacity-60">{item.detail}</div> : null}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="rounded-lg border border-dashed border-stone-300/60 py-8 text-center text-xs text-stone-400 dark:border-white/10">
                        队列为空：在上方每行粘贴一个主题，或在「导演台 → 商品大片」点「🔥 一图三爆款矩阵」一键加入。
                    </div>
                )}
            </div>
        </Modal>
    );
}
