import { Modal } from "antd";

import type { ShotComparison } from "@/lib/canvas/shot-consistency";

export type ConsistencyRow = {
    id: string;
    left: { id: string; title: string; thumb?: string };
    right: { id: string; title: string; thumb?: string };
    comparison?: ShotComparison;
};

const VERDICT_STYLE: Record<ShotComparison["verdict"], { text: string; color: string; bg: string }> = {
    ok: { text: "一致", color: "#15803d", bg: "rgba(34,197,94,.12)" },
    warn: { text: "可疑", color: "#b45309", bg: "rgba(245,158,11,.14)" },
    diff: { text: "差异大", color: "#b91c1c", bg: "rgba(239,68,68,.12)" },
};

export function ShotConsistencyModal({
    open,
    loading,
    rows,
    onClose,
    onFocus,
    onRedo,
}: {
    open: boolean;
    loading: boolean;
    rows: ConsistencyRow[];
    onClose: () => void;
    onFocus?: (nodeId: string) => void;
    onRedo?: (nodeId: string) => void;
}) {
    const flagged = rows.filter((row) => row.comparison && row.comparison.verdict !== "ok").length;
    return (
        <Modal open={open} onCancel={onClose} footer={null} width={720} centered title="跨镜一致性检查" destroyOnHidden>
            <p className="mb-3 text-xs text-stone-500">
                按从左到右的顺序两两比较。判定主要看**色调差**（打光/场景/服色），结构差在有人物运动的镜头里噪声大，只作参考。只提醒、不改判——脸是不是同一张，仍要人眼确认。
            </p>
            {loading ? (
                <div className="py-10 text-center text-sm text-stone-500">正在逐镜比对…</div>
            ) : rows.length ? (
                <div className="max-h-[60vh] space-y-2 overflow-auto">
                    {rows.map((row) => {
                        const style = row.comparison ? VERDICT_STYLE[row.comparison.verdict] : { text: "未比对", color: "#666", bg: "rgba(0,0,0,.06)" };
                        return (
                            <div key={row.id} className="flex items-center gap-3 rounded-xl border border-black/5 p-2 dark:border-white/10">
                                <div className="flex items-center gap-2">
                                    <Thumb item={{ ...row.left, onClick: onFocus ? () => onFocus(row.left.id) : undefined }} />
                                    <Thumb item={{ ...row.right, onClick: onFocus ? () => onFocus(row.right.id) : undefined }} />
                                </div>
                                <div className="min-w-0 flex-1 text-xs">
                                    <div className="truncate font-medium">
                                        {row.left.title} → {row.right.title}
                                    </div>
                                    {row.comparison ? (
                                        <div className="mt-1 flex items-center gap-3 text-stone-500">
                                            <span>结构 {(row.comparison.structure * 100).toFixed(0)}%（参考）</span>
                                            <span>色调 {(row.comparison.tone * 100).toFixed(0)}</span>
                                        </div>
                                    ) : null}
                                </div>
                                <div className="flex items-center gap-1.5">
                                    {onRedo && row.comparison && row.comparison.verdict !== "ok" ? (
                                        <>
                                            <button type="button" onClick={() => onRedo(row.left.id)} className="rounded-md border border-black/10 px-1.5 py-0.5 text-[11px] text-stone-600 transition hover:bg-black/5 dark:border-white/15 dark:text-stone-300" title="用同样的提示词重做左边这一镜">
                                                                重做左镜
                                            </button>
                                            <button type="button" onClick={() => onRedo(row.right.id)} className="rounded-md border border-black/10 px-1.5 py-0.5 text-[11px] text-stone-600 transition hover:bg-black/5 dark:border-white/15 dark:text-stone-300" title="用同样的提示词重做右边这一镜">
                                                                重做右镜
                                            </button>
                                        </>
                                    ) : null}
                                    <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={{ color: style.color, background: style.bg }}>
                                        {style.text}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="py-10 text-center text-sm text-stone-500">选中两个以上的图片或视频节点再检查</div>
            )}
            {!loading && rows.length ? (
                <p className="mt-3 text-xs text-stone-500">
                    {flagged ? `${flagged} 处需要看一眼：结构差通常是人换机位/换人，色调差通常是打光或场景变了。` : "全部落在同一档，基本可当成同一条片子的连续镜头。"}
                </p>
            ) : null}
        </Modal>
    );
}

function Thumb({ item }: { item: { title: string; thumb?: string; onClick?: () => void } }) {
    return (
        <button
            type="button"
            onClick={item.onClick}
            title={item.onClick ? `定位到「${item.title}」` : item.title}
            className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-stone-100 transition hover:ring-2 hover:ring-sky-400 dark:bg-white/5"
        >
            {item.thumb ? <img src={item.thumb} alt="" className="size-full object-cover" /> : <span className="text-[10px] text-stone-400">无图</span>}
        </button>
    );
}
