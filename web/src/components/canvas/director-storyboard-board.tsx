import { Button, Input, Modal, Select, Spin, Tag } from "antd";
import { reviewInput, type ProductBrief } from "@/services/api/product-preflight";
import { ProductPreflight } from "./product-preflight";

import {
    BEAT_ROLE_OPTIONS,
    CAMERA_ANGLE_OPTIONS,
    CAMERA_MOVE_OPTIONS,
    SHOT_SCALE_OPTIONS,
    type DirectorShot,
} from "@/lib/canvas/auto-short-film";

export type StoryboardCardState = DirectorShot & {
    id: string;
    keyframeUrl?: string;
    keyframeStorageKey?: string;
    keyframeWidth?: number;
    keyframeHeight?: number;
    generating?: boolean;
    error?: string;
};

type DirectorStoryboardBoardProps = {
    review?: ProductBrief;
    open: boolean;
    title: string;
    subtitle: string;
    ratio: "16:9" | "9:16" | "1:1";
    museReadyCount: number;
    cards: StoryboardCardState[];
    planning: boolean;
    batchGenerating: boolean;
    onClose: () => void;
    onReplanAll: () => void;
    onGenerateAllKeyframes: () => void;
    onGenerateSingleKeyframe: (cardId: string) => void;
    onUpdateCard: (cardId: string, patch: Partial<StoryboardCardState>) => void;
    onMoveCard: (index: number, delta: -1 | 1) => void;
    onDeleteCard: (cardId: string) => void;
    onAddCard: () => void;
    onConfirmAndShoot: () => void;
};

function beatTagColor(role?: string) {
    if (!role) return "default";
    if (/钩子/.test(role)) return "gold";
    if (/高潮|反转|爆发/.test(role)) return "red";
    if (/升级|冲突|推进/.test(role)) return "orange";
    if (/留白|余韵|收束/.test(role)) return "cyan";
    return "blue";
}

export function DirectorStoryboardBoard(props: DirectorStoryboardBoardProps) {
    const {
        open,
        title,
        subtitle,
        ratio,
        museReadyCount,
        cards,
        planning,
        batchGenerating,
        onClose,
        onReplanAll,
        onGenerateAllKeyframes,
        onGenerateSingleKeyframe,
        onUpdateCard,
        onMoveCard,
        onDeleteCard,
        onAddCard,
        onConfirmAndShoot,
    } = props;

    const readyCount = cards.filter((c) => Boolean(c.keyframeUrl)).length;
    const anyGenerating = batchGenerating || cards.some((c) => c.generating);
    const input = open && props.review ? reviewInput(props.review, cards) : "";
    const previewAspect = ratio === "9:16" ? "aspect-[9/12]" : ratio === "1:1" ? "aspect-square" : "aspect-video";

    return (
        <Modal
            open={open}
            title={
                <div className="flex flex-wrap items-center gap-2 pr-6">
                    <span>🎬 导演分镜看板 · 审片再开机</span>
                    <span className="text-xs font-normal text-stone-500">{title || "未命名项目"}</span>
                    {museReadyCount >= 2 ? (
                        <Tag color="green" className="m-0 text-[11px]">
                            ⚡ {museReadyCount} 个 Muse 账号并发出图
                        </Tag>
                    ) : null}
                </div>
            }
            width={1060}
            onCancel={onClose}
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-stone-500">
                        共 {cards.length} 镜 · 已出首帧分镜图 {readyCount}/{cards.length} 张（已出图的镜头开机时直接图生视频，不重复生图）
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>返回修改设置</Button>
                        <Button
                            type="primary"
                            disabled={cards.length === 0 || anyGenerating}
                            onClick={onConfirmAndShoot}
                        >
                            🎬 锁定分镜并一键开机成片
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-3">
                {/* 顶部导演控制栏 */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200/70 bg-stone-50/70 px-3 py-2 dark:border-white/10 dark:bg-white/[0.03]">
                    <span className="text-xs text-stone-500">{subtitle}</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="small" loading={planning} disabled={anyGenerating} onClick={onReplanAll}>
                            ✨ AI 导演重排分镜
                        </Button>
                        <Button size="small" type="primary" ghost loading={batchGenerating} disabled={planning || cards.length === 0} onClick={onGenerateAllKeyframes}>
                            🎨 一键并发出全部首帧图 ({readyCount}/{cards.length})
                        </Button>
                        <Button size="small" disabled={anyGenerating || cards.length >= 20} onClick={onAddCard}>
                            + 加一镜
                        </Button>
                    </div>
                </div>

                {open && props.review && <ProductPreflight key={props.review.engine + input}
                    brief={props.review} cards={cards} input={input} disabled={planning || anyGenerating} />}

                {/* 分镜卡片网格 */}
                <div className="grid max-h-[65vh] grid-cols-1 gap-3 overflow-y-auto pr-1 md:grid-cols-2">
                    {cards.map((card, idx) => (
                        <div
                            key={card.id}
                            id={"board-shot-" + (idx + 1)}
                            className="flex flex-col gap-2 rounded-xl border border-stone-200/80 bg-white/80 p-3 shadow-sm dark:border-white/10 dark:bg-white/[0.03]"
                        >
                            {/* 镜号 + 镜名 + 戏剧职能 + 排序/删除 */}
                            <div className="flex items-center gap-1.5">
                                <span className="shrink-0 rounded bg-blue-500/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                                    #{idx + 1}
                                </span>
                                <Input
                                    size="small"
                                    value={card.title}
                                    onChange={(e) => onUpdateCard(card.id, { title: e.target.value })}
                                    className="min-w-0 flex-1 font-medium"
                                    placeholder={`镜${idx + 1}`}
                                />
                                <Select
                                    size="small"
                                    value={card.beatRole || "铺陈推进"}
                                    onChange={(val) => onUpdateCard(card.id, { beatRole: val })}
                                    style={{ width: 96 }}
                                    options={BEAT_ROLE_OPTIONS.map((v) => ({ value: v, label: v }))}
                                />
                                <Tag color={beatTagColor(card.beatRole)} className="m-0 hidden shrink-0 text-[10px] sm:inline">
                                    {card.beatRole || "推进"}
                                </Tag>
                                <Button size="small" type="text" disabled={idx === 0 || anyGenerating} onClick={() => onMoveCard(idx, -1)} title="前移">
                                    ↑
                                </Button>
                                <Button size="small" type="text" disabled={idx === cards.length - 1 || anyGenerating} onClick={() => onMoveCard(idx, 1)} title="后移">
                                    ↓
                                </Button>
                                <Button size="small" type="text" danger disabled={cards.length <= 1 || anyGenerating} onClick={() => onDeleteCard(card.id)} title="删除此镜">
                                    ×
                                </Button>
                            </div>

                            {/* 首帧分镜图预览区 */}
                            <div className={`relative w-full overflow-hidden rounded-lg border border-stone-200/70 bg-stone-900/90 dark:border-white/10 ${previewAspect} max-h-48`}>
                                {card.keyframeUrl ? (
                                    <>
                                        <img src={card.keyframeUrl} alt={card.title} className="h-full w-full object-cover" />
                                        <div className="absolute right-2 bottom-2 flex items-center gap-1.5">
                                            <Button
                                                size="small"
                                                loading={card.generating}
                                                disabled={batchGenerating}
                                                onClick={() => onGenerateSingleKeyframe(card.id)}
                                            >
                                                🔄 重抽首帧图
                                            </Button>
                                        </div>
                                    </>
                                ) : (
                                    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center">
                                        {card.generating ? (
                                            <>
                                                <Spin size="small" />
                                                <span className="text-xs text-stone-300">正在生成本镜电影首帧图…</span>
                                            </>
                                        ) : (
                                            <>
                                                <span className="text-xs text-stone-400">
                                                    {card.error ? `出图失败：${card.error}` : "尚未生成首帧分镜图（可单张出图或点顶部一键并发全出）"}
                                                </span>
                                                <Button size="small" type="primary" ghost onClick={() => onGenerateSingleKeyframe(card.id)}>
                                                    🎨 生成本镜首帧图
                                                </Button>
                                            </>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 导演机位三联控制：景别 / 角度 / 运镜 */}
                            <div className="grid grid-cols-3 gap-1.5">
                                <Select
                                    size="small"
                                    value={card.shotScale || "中近景"}
                                    onChange={(val) => onUpdateCard(card.id, { shotScale: val })}
                                    options={SHOT_SCALE_OPTIONS.map((v) => ({ value: v, label: `景别：${v}` }))}
                                />
                                <Select
                                    size="small"
                                    value={card.cameraAngle || "侧45°"}
                                    onChange={(val) => onUpdateCard(card.id, { cameraAngle: val })}
                                    options={CAMERA_ANGLE_OPTIONS.map((v) => ({ value: v, label: `角度：${v}` }))}
                                />
                                <Select
                                    size="small"
                                    value={card.cameraMove || "稳态缓推"}
                                    onChange={(val) => onUpdateCard(card.id, { cameraMove: val })}
                                    options={CAMERA_MOVE_OPTIONS.map((v) => ({ value: v, label: `运镜：${v}` }))}
                                />
                            </div>

                            {/* 画面、表演与状态衔接脚本 */}
                            <Input.TextArea
                                rows={3}
                                value={card.prompt}
                                onChange={(e) => onUpdateCard(card.id, { prompt: e.target.value })}
                                placeholder="描述本镜画面动作、微表情、道具交互与对白…"
                                className="text-xs"
                            />
                        </div>
                    ))}
                </div>
            </div>
        </Modal>
    );
}
