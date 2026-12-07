// 裁剪节点:对上游图片(或本地上传)框选裁剪,工具栏「裁剪并输出」把裁剪结果写回本节点
// 作为图片资源供下游使用,「导出」下载 PNG。裁剪框用 0~1 的比例坐标存 metadata,与分辨率无关。
// 纯前端 canvas 实现,零外部依赖。
import { definePlugin, useEffect, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

// 裁剪框(比例坐标,相对图片显示区域)
type CropRect = { x: number; y: number; w: number; h: number };
const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 };

function readRect(meta: Record<string, unknown> | undefined): CropRect {
    const r = meta?.cropRect as CropRect | undefined;
    if (!r || typeof r.x !== "number" || typeof r.w !== "number" || r.w <= 0 || r.h <= 0) return { ...FULL };
    return {
        x: clamp(r.x, 0, 1),
        y: clamp(r.y, 0, 1),
        w: clamp(r.w, 0.01, 1 - clamp(r.x, 0, 1)),
        h: clamp(r.h, 0.01, 1 - clamp(r.y, 0, 1)),
    };
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
}

// 找图片来源:自身裁剪结果优先,其次上传内容,再次上游图片
function pickSource(ctx: CanvasNodeContext): string {
    const cropped = ctx.node.metadata?.content;
    if (typeof cropped === "string" && cropped) return cropped;
    const own = ctx.node.metadata?.sourceImage;
    if (typeof own === "string" && own) return own;
    const up = ctx
        .getUpstream()
        .map((node) => node.metadata?.content)
        .find((content): content is string => typeof content === "string" && Boolean(content));
    return up || "";
}

// 把 sourceUrl 的指定比例区域裁出来,画到 target canvas(用于预览与导出)
async function cropToCanvas(src: string, rect: CropRect, maxSide: number): Promise<HTMLCanvasElement> {
    const img = await loadImage(src);
    const sx = Math.round(rect.x * img.naturalWidth);
    const sy = Math.round(rect.y * img.naturalHeight);
    const sw = Math.max(1, Math.round(rect.w * img.naturalWidth));
    const sh = Math.max(1, Math.round(rect.h * img.naturalHeight));
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(sw * scale));
    canvas.height = Math.max(1, Math.round(sh * scale));
    const c2d = canvas.getContext("2d");
    if (c2d) c2d.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    return canvas;
}

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("图片读取失败"));
        img.src = src;
    });
}

// 把裁剪结果写回本节点 content(作为图片资源向下游输出)
async function commitCrop(ctx: CanvasNodeContext) {
    const src = (ctx.node.metadata?.sourceImage as string) || pickSource(ctx);
    if (!src) return;
    const rect = readRect(ctx.node.metadata as Record<string, unknown>);
    try {
        const canvas = await cropToCanvas(src, rect, 4096);
        const dataUrl = canvas.toDataURL("image/png");
        ctx.updateMetadata({
            content: dataUrl,
            sourceImage: src,
            naturalWidth: canvas.width,
            naturalHeight: canvas.height,
            status: "success",
        });
        // 让节点高度贴合裁剪比例(宽度保持)
        const ratio = canvas.height / canvas.width;
        ctx.updateNode({ height: Math.round(ctx.node.width * ratio) });
    } catch {
        ctx.updateMetadata({ status: "error", errorDetails: "裁剪失败" });
    }
}

function exportCrop(ctx: CanvasNodeContext) {
    const content = ctx.node.metadata?.content;
    if (typeof content !== "string" || !content) return;
    const a = document.createElement("a");
    a.download = `crop-${Date.now()}.png`;
    a.href = content;
    a.click();
}

// 拖拽句柄:8 个方向 + 框体移动
type Handle = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

function CropContent({ ctx }: CanvasNodeContentProps) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const [rect, setRect] = useState<CropRect>(() => readRect(ctx.node.metadata as Record<string, unknown>));
    const [imgReady, setImgReady] = useState(false);
    const src = pickSource(ctx);
    const dragRef = useRef<{ handle: Handle; startX: number; startY: number; base: CropRect; boxW: number; boxH: number } | null>(null);

    // 外部 rect 变化时同步本地(如撤销/重做)
    const committedKey = JSON.stringify(readRect(ctx.node.metadata as Record<string, unknown>));
    useEffect(() => {
        setRect(readRect(ctx.node.metadata as Record<string, unknown>));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [committedKey]);

    useEffect(() => {
        setImgReady(false);
        if (!src) return;
        let alive = true;
        loadImage(src).then(() => alive && setImgReady(true)).catch(() => alive && setImgReady(false));
        return () => {
            alive = false;
        };
    }, [src]);

    const onPick = (file: File | undefined) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => ctx.updateMetadata({ sourceImage: String(reader.result || ""), content: "", cropRect: { ...FULL }, status: "idle" });
        reader.readAsDataURL(file);
        setRect({ ...FULL });
    };

    const beginDrag = (handle: Handle) => (e: React.PointerEvent) => {
        e.stopPropagation();
        const box = wrapRef.current?.getBoundingClientRect();
        if (!box) return;
        dragRef.current = { handle, startX: e.clientX, startY: e.clientY, base: { ...rect }, boxW: box.width, boxH: box.height };
        (e.target as Element).setPointerCapture?.(e.pointerId);
    };

    const onPointerMove = (e: React.PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        e.stopPropagation();
        const dx = (e.clientX - d.startX) / d.boxW;
        const dy = (e.clientY - d.startY) / d.boxH;
        const b = d.base;
        let { x, y, w, h } = b;
        if (d.handle === "move") {
            x = clamp(b.x + dx, 0, 1 - b.w);
            y = clamp(b.y + dy, 0, 1 - b.h);
        } else {
            if (d.handle.includes("e")) w = clamp(b.w + dx, 0.02, 1 - b.x);
            if (d.handle.includes("s")) h = clamp(b.h + dy, 0.02, 1 - b.y);
            if (d.handle.includes("w")) {
                const nx = clamp(b.x + dx, 0, b.x + b.w - 0.02);
                w = b.x + b.w - nx;
                x = nx;
            }
            if (d.handle.includes("n")) {
                const ny = clamp(b.y + dy, 0, b.y + b.h - 0.02);
                h = b.y + b.h - ny;
                y = ny;
            }
        }
        setRect({ x, y, w, h });
    };

    const endDrag = (e: React.PointerEvent) => {
        if (!dragRef.current) return;
        e.stopPropagation();
        dragRef.current = null;
        ctx.updateMetadata({ cropRect: rect });
    };

    const t = ctx.theme;
    const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

    if (!src) {
        return (
            <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 16, boxSizing: "border-box", background: t.node.fill, borderRadius: 16, color: t.node.placeholder, fontSize: 12 }}>
                <span style={{ fontSize: 30 }}>✂️</span>
                <span style={{ textAlign: "center" }}>连接一张上游图片,或上传本地图片后裁剪</span>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onPick(e.target.files?.[0])} />
                <button type="button" data-canvas-no-zoom onMouseDown={stop} onClick={() => fileRef.current?.click()} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text }}>
                    🖼 上传图片
                </button>
            </div>
        );
    }

    const handles: { h: Handle; style: React.CSSProperties; cursor: string }[] = [
        { h: "nw", style: { left: -6, top: -6 }, cursor: "nwse-resize" },
        { h: "n", style: { left: "50%", top: -6, marginLeft: -6 }, cursor: "ns-resize" },
        { h: "ne", style: { right: -6, top: -6 }, cursor: "nesw-resize" },
        { h: "e", style: { right: -6, top: "50%", marginTop: -6 }, cursor: "ew-resize" },
        { h: "se", style: { right: -6, bottom: -6 }, cursor: "nwse-resize" },
        { h: "s", style: { left: "50%", bottom: -6, marginLeft: -6 }, cursor: "ns-resize" },
        { h: "sw", style: { left: -6, bottom: -6 }, cursor: "nesw-resize" },
        { h: "w", style: { left: -6, top: "50%", marginTop: -6 }, cursor: "ew-resize" },
    ];

    return (
        <div ref={wrapRef} data-canvas-no-zoom style={{ position: "relative", height: "100%", width: "100%", overflow: "hidden", borderRadius: 16, background: "#111", touchAction: "none" }} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
            {imgReady ? <img src={src} alt="" draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none", userSelect: "none" }} /> : <div style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center", color: "#fff", fontSize: 12 }}>正在加载图片…</div>}
            {/* 遮罩:裁剪框外变暗(用四个矩形拼出) */}
            <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "rgba(0,0,0,.45)", clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${rect.x * 100}% ${rect.y * 100}%, ${rect.x * 100}% ${(rect.y + rect.h) * 100}%, ${(rect.x + rect.w) * 100}% ${(rect.y + rect.h) * 100}%, ${(rect.x + rect.w) * 100}% ${rect.y * 100}%, ${rect.x * 100}% ${rect.y * 100}%)` }} />
            {/* 裁剪框 */}
            <div onPointerDown={beginDrag("move")} style={{ position: "absolute", left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%`, border: "2px solid #38bdf8", boxShadow: "0 0 0 1px rgba(0,0,0,.3)", cursor: "move", boxSizing: "border-box" }}>
                {/* 三分线 */}
                <div style={{ position: "absolute", left: "33.33%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,.35)" }} />
                <div style={{ position: "absolute", left: "66.66%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,.35)" }} />
                <div style={{ position: "absolute", top: "33.33%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,.35)" }} />
                <div style={{ position: "absolute", top: "66.66%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,.35)" }} />
                {handles.map((hd) => (
                    <div key={hd.h} onPointerDown={beginDrag(hd.h)} style={{ position: "absolute", width: 12, height: 12, borderRadius: 6, background: "#fff", border: "2px solid #38bdf8", boxSizing: "border-box", cursor: hd.cursor, ...hd.style }} />
                ))}
            </div>
        </div>
    );
}

export default definePlugin({
    id: "image-crop",
    name: "裁剪节点",
    version: "1.0.0",
    description: "对上游图片框选裁剪并导出",
    nodes: [
        {
            type: "image-crop:crop",
            title: "裁剪",
            icon: "✂️",
            description: "框选裁剪图片",
            defaultSize: { width: 360, height: 300 },
            defaultMetadata: { cropRect: { ...FULL } },
            minimapColor: "#38bdf8",
            hidePanel: true,
            // 内容里有交互(拖动裁剪框),默认移动态,切到交互态才能拖裁剪框
            interactionToggle: true,
            // 有裁剪结果时作为图片资源向下游输出
            resource: (node) => {
                const content = node.metadata?.content;
                return typeof content === "string" && content ? { kind: "image", url: content } : null;
            },
            toolbar: (ctx) => {
                const hasSource = Boolean((ctx.node.metadata?.sourceImage as string) || pickSource(ctx));
                const hasResult = typeof ctx.node.metadata?.content === "string" && Boolean(ctx.node.metadata?.content);
                return [
                    {
                        id: "crop-apply",
                        title: "按当前裁剪框裁剪并输出",
                        label: "裁剪",
                        icon: "✂️",
                        onClick: () => void commitCrop(ctx),
                    },
                    ...(hasResult
                        ? [
                              {
                                  id: "crop-export",
                                  title: "导出裁剪结果 PNG",
                                  label: "导出",
                                  icon: "⬇️",
                                  onClick: () => exportCrop(ctx),
                              },
                              {
                                  id: "crop-reset",
                                  title: "还原为整图重新裁剪",
                                  label: "还原",
                                  icon: "↩️",
                                  onClick: () => ctx.updateMetadata({ content: "", cropRect: { ...FULL }, status: "idle" }),
                              },
                          ]
                        : []),
                    ...(hasSource
                        ? [
                              {
                                  id: "crop-replace",
                                  title: "更换源图",
                                  label: "换图",
                                  icon: "🖼",
                                  onClick: () => ctx.updateMetadata({ sourceImage: "", content: "", cropRect: { ...FULL }, status: "idle" }),
                              },
                          ]
                        : []),
                ];
            },
            Content: CropContent,
        },
    ],
});
