import { useEffect, useMemo, useState } from "react";
import { Bot, ImagePlus, X } from "lucide-react";
import { Modal, Tooltip } from "antd";
import { useParams } from "react-router-dom";

import { resolveImageUrl } from "@/services/image-storage";
import { useAgentAvatarStore } from "@/stores/use-agent-avatar-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import type { CanvasNodeData } from "@/types/canvas";
import { CanvasNodeType } from "@/types/canvas";

export type AgentAvatarStatus = "connected" | "connecting" | "busy" | "offline";

/** 没选自定义图时就用产品自带的形象（public/agent-avatar.png） */
const DEFAULT_AVATAR = "/agent-avatar.png";

const STATUS_COLOR: Record<AgentAvatarStatus, string> = {
    connected: "#22c55e",
    connecting: "#f59e0b",
    busy: "#60a5fa",
    offline: "#94a3b8",
};

/** 从画布图片节点里取一张，当成智能体的脸。没有就用默认的机器人图标。 */
export function AgentAvatar({ size = 24, status = "offline", onClick, showRing = true, withTooltip = true }: { size?: number; status?: AgentAvatarStatus; onClick?: () => void; showRing?: boolean; withTooltip?: boolean }) {
    const storageKey = useAgentAvatarStore((state) => state.storageKey);
    const [url, setUrl] = useState<string | null>(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        let alive = true;
        setFailed(false);
        if (!storageKey) { setUrl(null); return; }
        void resolveImageUrl(storageKey, "")
            .then((value) => { if (alive) setUrl(value || null); })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [storageKey]);

    // 干活时轻轻呼吸一下：这是"小机器人"最便宜的生命感
    const pulse = status === "busy" || status === "connecting";
    const inner = (
        <>
            <span
                className="absolute inset-0 rounded-full p-[1.5px]"
                style={{ background: showRing ? "linear-gradient(135deg,#60a5fa,#3b82f6 50%,#6366f1)" : "transparent" }}
            >
                <span className="grid size-full place-items-center overflow-hidden rounded-full bg-white dark:bg-stone-900">
                    {!failed ? (
                        <img src={url || DEFAULT_AVATAR} alt="" className="size-full scale-110 object-cover" onError={() => setFailed(true)} />
                    ) : (
                        <Bot style={{ width: "62%", height: "62%", color: "#3b82f6" }} />
                    )}
                </span>
            </span>
            <span
                className="absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-white dark:ring-stone-900"
                style={{ background: STATUS_COLOR[status], animation: pulse ? "agent-avatar-pulse 1.4s ease-in-out infinite" : undefined }}
            />
        </>
    );
    const bubble = onClick ? (
        <button
            type="button"
            onClick={onClick}
            className="relative grid shrink-0 place-items-center rounded-full transition hover:scale-105"
            style={{ width: size, height: size }}
            aria-label="智能体"
        >
            {inner}
        </button>
    ) : (
        <span
            className="relative grid shrink-0 place-items-center rounded-full"
            style={{ width: size, height: size }}
            aria-hidden="true"
        >
            {inner}
        </span>
    );
    return withTooltip ? <Tooltip title="智能体">{bubble}</Tooltip> : bubble;
}

/** 头像选择器：把当前画布里的图片列出来，挑一张当脸。 */
export function useAgentAvatarPicker() {
    const params = useParams();
    const projectId = params.id;
    const project = useCanvasStore((state) => state.projects.find((item) => item.id === projectId));
    const setAvatar = useAgentAvatarStore((state) => state.setAvatar);
    const clearAvatar = useAgentAvatarStore((state) => state.clearAvatar);
    const [open, setOpen] = useState(false);
    const [urls, setUrls] = useState<Record<string, string | null>>({});
    const images = useMemo<CanvasNodeData[]>(
        () => (project?.nodes || []).filter((node) => node.type === CanvasNodeType.Image && node.metadata?.content).slice(-60).reverse(),
        [project?.nodes],
    );

    useEffect(() => {
        if (!open) return;
        let alive = true;
        for (const node of images) {
            const key = node.metadata?.storageKey || node.metadata?.content || "";
            if (!key || urls[key] !== undefined) continue;
            void resolveImageUrl(node.metadata?.storageKey, node.metadata?.content)
                .then((value) => { if (alive) setUrls((prev) => ({ ...prev, [key]: value || null })); })
                .catch(() => { if (alive) setUrls((prev) => ({ ...prev, [key]: null })); });
        }
        return () => { alive = false; };
    }, [open, images, urls]);

    const modal = (
        <Modal open={open} onCancel={() => setOpen(false)} footer={null} title="选一张图当智能体的脸" width={680} centered destroyOnHidden>
            {images.length ? (
                <div className="grid max-h-[60vh] grid-cols-4 gap-3 overflow-auto py-2">
                    {images.map((node) => {
                        const key = node.metadata?.storageKey || node.metadata?.content || "";
                        const thumb = urls[key];
                        return (
                            <button
                                key={node.id}
                                type="button"
                                className="group relative aspect-square overflow-hidden rounded-xl bg-stone-100 ring-1 ring-stone-200 transition hover:ring-2 hover:ring-blue-400 dark:bg-white/5 dark:ring-white/10"
                                onClick={() => {
                                    if (!key) return;
                                    setAvatar(key, node.title || "智能体");
                                    setOpen(false);
                                }}
                                title={node.title}
                            >
                                {thumb ? <img src={thumb} alt="" className="size-full object-cover transition group-hover:scale-105" /> : null}
                            </button>
                        );
                    })}
                </div>
            ) : (
                <p className="py-8 text-center text-sm text-stone-500">这个画布还没有图片节点，先生成一张再来挑。</p>
            )}
            <div className="mt-3 flex items-center justify-between border-t pt-3 text-xs text-stone-500">
                <span>头像只存在本机，换画布也能用。</span>
                <button type="button" className="inline-flex items-center gap-1 hover:text-stone-300" onClick={() => { clearAvatar(); setOpen(false); }}>
                    <X className="size-3.5" />改用默认机器人
                </button>
            </div>
        </Modal>
    );

    return {
        openPicker: () => setOpen(true),
        modal,
        pickButton: (
            <Tooltip title="换智能体头像">
                <button type="button" onClick={() => setOpen(true)} className="grid size-6 place-items-center rounded-full text-stone-400 transition hover:bg-black/5 hover:text-stone-600 dark:hover:bg-white/10" aria-label="换智能体头像">
                    <ImagePlus className="size-3.5" />
                </button>
            </Tooltip>
        ),
    };
}
