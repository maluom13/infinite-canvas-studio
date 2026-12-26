import type { ReactNode } from "react";
import { ChevronDown, Clapperboard, ScanEye, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, AudioLines, Group, MoveHorizontal, MoveVertical, Sparkles, Type, Ungroup, Wand2, Music, Layers } from "lucide-react";
import { Dropdown, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { nodeBounds } from "@/lib/canvas/canvas-node-geometry";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from "@/types/canvas";

const SELECTION_PAD = 14;

export function CanvasSelectionToolbar({
    nodes,
    viewport,
    showToolbar,
    canGroup,
    canUngroup,
    onGroup,
    onUngroup,
    onAlign,
    onDistribute,
    canStitch,
    onStitch,
    onOneClickFilm,
    hasAudioInSelection,
    onBeatSync,
    canBatchFilm,
    onBatchFilm,
    canCheckConsistency,
    onCheckConsistency,
    canPromoFilm,
    onVoiceScript,
    onCaption,
    onPromoFilm,
    onCardset,
}: {
    nodes: CanvasNodeData[];
    viewport: ViewportTransform;
    showToolbar: boolean;
    canGroup: boolean;
    canUngroup: boolean;
    onGroup: () => void;
    onUngroup: () => void;
    onAlign: (mode: "left" | "right" | "top" | "bottom" | "centerX" | "centerY") => void;
    onDistribute: (axis: "x" | "y") => void;
    canStitch: boolean;
    onStitch: (mode: "quick" | "dissolve") => void;
    onOneClickFilm?: () => void;
    hasAudioInSelection?: boolean;
    onBeatSync?: () => void;
    canBatchFilm?: boolean;
    onBatchFilm?: () => void;
    canCheckConsistency: boolean;
    onCheckConsistency: () => void;
    canPromoFilm?: boolean;
    onVoiceScript?: () => void;
    onCaption?: () => void;
    onPromoFilm?: () => void;
    onCardset?: () => void;
}) {
    const { t } = useTranslation();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    if (nodes.length < 2) return null;

    const textWithContent = nodes.filter((node) => node.type === CanvasNodeType.Text && (node.metadata?.content || "").trim().length > 0);
    const imagesWithContent = nodes.filter((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content));
    const hasLongText = textWithContent.some((node) => (node.metadata?.content || "").trim().length > 3);
    const canVoiceScript = Boolean(onVoiceScript) && textWithContent.length >= 2;
    const canCaption = Boolean(canPromoFilm && onCaption && hasLongText && hasAudioInSelection);
    const canCardset = Boolean(canPromoFilm && onCardset && imagesWithContent.length >= 2 && imagesWithContent.length <= 9);
    const canPromo = Boolean(canPromoFilm && onPromoFilm && imagesWithContent.length >= 6);

    const bounds = nodeBounds(nodes);
    const left = viewport.x + bounds.left * viewport.k - SELECTION_PAD;
    const top = viewport.y + bounds.top * viewport.k - SELECTION_PAD;
    const width = (bounds.right - bounds.left) * viewport.k + SELECTION_PAD * 2;
    const height = (bounds.bottom - bounds.top) * viewport.k + SELECTION_PAD * 2;
    // 2 个以上就显示对齐工具；打组/解组仍按各自条件出现
    const showActions = showToolbar;

    return (
        <>
            <svg className="pointer-events-none absolute z-[65] overflow-visible" style={{ left, top, width, height }}>
                <rect
                    x={1}
                    y={1}
                    width={Math.max(width - 2, 0)}
                    height={Math.max(height - 2, 0)}
                    rx={16}
                    ry={16}
                    fill={theme.canvas.selectionFill}
                    stroke={theme.canvas.selectionStroke}
                    strokeOpacity={0.55}
                    strokeWidth={1.5}
                    strokeDasharray="7 5"
                    strokeLinecap="round"
                />
            </svg>
            {showActions ? (
                <div
                    className="absolute z-[70] flex h-12 -translate-x-1/2 -translate-y-full items-center overflow-visible rounded-[18px] border text-[15px] shadow-[0_8px_28px_rgba(15,23,42,.16)] backdrop-blur-md"
                    style={{ left: left + width / 2, top: top - 8, background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <SelectionIcon title="左对齐" icon={<AlignStartVertical className="size-4" />} onClick={() => onAlign("left")} />
                    <SelectionIcon title="水平居中" icon={<AlignCenterVertical className="size-4" />} onClick={() => onAlign("centerX")} />
                    <SelectionIcon title="右对齐" icon={<AlignEndVertical className="size-4" />} onClick={() => onAlign("right")} />
                    <SelectionIcon title="顶对齐" icon={<AlignStartHorizontal className="size-4" />} onClick={() => onAlign("top")} />
                    <SelectionIcon title="垂直居中" icon={<AlignCenterHorizontal className="size-4" />} onClick={() => onAlign("centerY")} />
                    <SelectionIcon title="底对齐" icon={<AlignEndHorizontal className="size-4" />} onClick={() => onAlign("bottom")} />
                    {nodes.length >= 3 ? (
                        <>
                            <SelectionIcon title="水平等距" icon={<MoveHorizontal className="size-4" />} onClick={() => onDistribute("x")} />
                            <SelectionIcon title="垂直等距" icon={<MoveVertical className="size-4" />} onClick={() => onDistribute("y")} />
                        </>
                    ) : null}
                    {canStitch ? (
                        <>
                            <SelectionAction title="从左到右，同列从上到下。保留原速、原声和完整时长，不加转场" label="快速合成" icon={<Clapperboard className="size-4" />} onClick={() => onStitch("quick")} />
                            <Dropdown
                                trigger={["click"]}
                                menu={{
                                    items: [
                                        { key: "dissolve", icon: <Clapperboard className="size-4" />, label: "转场合成 · 溶画并统一音量", onClick: () => onStitch("dissolve") },
                                        ...(onOneClickFilm ? [{ key: "film", icon: <Wand2 className="size-4" />, label: hasAudioInSelection ? "一键成片 · 使用选中音频" : "一键成片 · 画幅、配乐与字幕", onClick: onOneClickFilm }] : []),
                                    ],
                                }}
                            >
                                <button type="button" data-canvas-shortcuts-ignore aria-label="更多成片方式" title="更多成片方式" className="-ml-2 mr-1 grid h-9 w-7 place-items-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10">
                                    <ChevronDown className="size-4" />
                                </button>
                            </Dropdown>
                        </>
                    ) : null}
                    {hasAudioInSelection && onBeatSync ? <SelectionAction title="智能卡点：分析背景音乐的节拍，把选中的视频按节拍切成等长镜头铺满整首歌，导出带节拍的成片" label="智能卡点" icon={<Music className="size-4" />} onClick={onBeatSync} /> : null}
                    {canBatchFilm && onBatchFilm ? <SelectionAction title="批量生成成片：选中的每个视频「生成配置」都会依次出片，全部完成后按从左到右自动拼成一条带配乐的成片（Muse 串行出片，耗时较长）" label="批量成片" icon={<Layers className="size-4" />} onClick={onBatchFilm} /> : null}
                    {canVoiceScript && onVoiceScript ? <SelectionAction title="配全本：把选中的多段台词按顺序合成多角色配音与时间轴" label="配全本" icon={<AudioLines className="size-4" />} onClick={onVoiceScript} /> : null}
                    {canCaption && onCaption ? <SelectionAction title="字幕片：按选中的文字/配音时间轴 + 音频排出竖版逐字字幕" label="字幕片" icon={<Type className="size-4" />} onClick={onCaption} /> : null}
                    {canPromo && onPromoFilm ? <SelectionAction title="15 秒片：把选中的 6~12 张画面排成 1080p60 卡片片" label="15 秒片" icon={<Sparkles className="size-4" />} onClick={onPromoFilm} /> : null}
                    {canCardset && onCardset ? <SelectionAction title="图文：把选中的 2~9 张图排成同版式 3:4 卡组" label="图文" icon={<Layers className="size-4" />} onClick={onCardset} /> : null}
                    {canCheckConsistency ? <SelectionAction title="逐镜比对结构/色调，标出跳戏的镜头" label="查一致性" icon={<ScanEye className="size-4" />} onClick={onCheckConsistency} /> : null}
                    <span className="mx-1 h-6 w-px" style={{ background: theme.toolbar.border }} />
                    {canGroup ? <SelectionAction title={t("canvas.nodeToolbar.groupTitle")} label={t("canvas.nodeToolbar.group")} icon={<Group className="size-4" />} onClick={onGroup} /> : null}
                    {canUngroup ? <SelectionAction title={t("canvas.nodeToolbar.ungroupTitle")} label={t("canvas.nodeToolbar.ungroup")} icon={<Ungroup className="size-4" />} onClick={onUngroup} /> : null}
                </div>
            ) : null}
        </>
    );
}

function SelectionAction({ title, label, icon, onClick }: { title: string; label: string; icon: ReactNode; onClick: () => void }) {
    return (
        <Tooltip title={title} placement="top" mouseEnterDelay={0.2} color="#ffffff" styles={{ root: { color: "#242529", boxShadow: "0 8px 24px rgba(15,23,42,.16)", fontSize: 13, fontWeight: 500 } }}>
            <button type="button" className="group relative flex h-12 items-center whitespace-nowrap px-1.5" onClick={onClick} aria-label={title}>
                <span className="flex h-9 items-center gap-2 rounded-lg px-2.5 transition group-hover:bg-black/5 dark:group-hover:bg-white/10">
                    {icon}
                    <span>{label}</span>
                </span>
            </button>
        </Tooltip>
    );
}

function SelectionIcon({ title, icon, onClick }: { title: string; icon: ReactNode; onClick: () => void }) {
    return (
        <Tooltip title={title} placement="top" mouseEnterDelay={0.2} color="#ffffff" styles={{ root: { color: "#242529", boxShadow: "0 8px 24px rgba(15,23,42,.16)", fontSize: 13, fontWeight: 500 } }}>
            <button type="button" className="group relative grid h-12 w-9 place-items-center" onClick={onClick} aria-label={title}>
                <span className="grid size-9 place-items-center rounded-lg transition group-hover:bg-black/5 dark:group-hover:bg-white/10">{icon}</span>
            </button>
        </Tooltip>
    );
}
