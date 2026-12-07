import type { ReactNode } from "react";
import { Clapperboard, Film, ScanEye, AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Group, MoveHorizontal, MoveVertical, Ungroup, Wand2, Music, Layers } from "lucide-react";
import { Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { nodeBounds } from "@/lib/canvas/canvas-node-geometry";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasNodeData, ViewportTransform } from "@/types/canvas";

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
    onTimeline,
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
    onStitch: () => void;
    onOneClickFilm?: () => void;
    hasAudioInSelection?: boolean;
    onBeatSync?: () => void;
    canBatchFilm?: boolean;
    onBatchFilm?: () => void;
    canCheckConsistency: boolean;
    onCheckConsistency: () => void;
    onTimeline: () => void;
}) {
    const { t } = useTranslation();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    if (nodes.length < 2) return null;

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
                    className="absolute z-[70] flex h-12 -translate-x-1/2 -translate-y-full items-center overflow-visible rounded-[18px] border border-black/10 bg-white text-[15px] text-[#242529] shadow-[0_8px_28px_rgba(15,23,42,.12)]"
                    style={{ left: left + width / 2, top: top - 8 }}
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
                    {canStitch && onOneClickFilm ? <SelectionAction title={hasAudioInSelection ? "一键成片：选中的视频按从左到右拼成竖屏成片，并自动拿选中的音频当背景音乐（循环铺满、自动压低原声），直接出片" : "一键成片：选中的视频按从左到右拼成竖屏成片直接出片（再选中一个音频节点即可自动配乐）"} label="一键成片" icon={<Wand2 className="size-4" />} onClick={onOneClickFilm} /> : null}
                    {hasAudioInSelection && onBeatSync ? <SelectionAction title="智能卡点：分析背景音乐的节拍，把选中的视频按节拍切成等长镜头铺满整首歌，导出带节拍的成片" label="智能卡点" icon={<Music className="size-4" />} onClick={onBeatSync} /> : null}
                    {canBatchFilm && onBatchFilm ? <SelectionAction title="批量生成成片：选中的每个视频「生成配置」都会依次出片，全部完成后按从左到右自动拼成一条带配乐的成片（Muse 串行出片，耗时较长）" label="批量成片" icon={<Layers className="size-4" />} onClick={onBatchFilm} /> : null}
                    {canStitch ? <SelectionAction title="按从左到右直接拼成一条成片（竖屏、响度归一）" label="合成成片" icon={<Clapperboard className="size-4" />} onClick={onStitch} /> : null}
                    {canStitch ? <SelectionAction title="时间线剪辑：排序、掐头去尾、看总时长再导出" label="时间线" icon={<Film className="size-4" />} onClick={onTimeline} /> : null}
                    {canCheckConsistency ? <SelectionAction title="逐镜比对结构/色调，标出跳戏的镜头" label="查一致性" icon={<ScanEye className="size-4" />} onClick={onCheckConsistency} /> : null}
                    <span className="mx-1 h-6 w-px bg-black/10" />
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
                <span className="flex h-9 items-center gap-2 rounded-lg px-2.5 transition group-hover:bg-[#f0f0f1]">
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
                <span className="grid size-9 place-items-center rounded-lg text-[#242529] transition group-hover:bg-[#f0f0f1]">{icon}</span>
            </button>
        </Tooltip>
    );
}
