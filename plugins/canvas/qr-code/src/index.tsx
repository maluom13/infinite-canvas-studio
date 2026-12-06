// 二维码节点:把文本编码成二维码,可编辑内容、调整前景/背景色,工具栏可导出 PNG。
// 自带纯前端编码器(qr-encoder.ts),离线可用、不依赖模型配置。
import { definePlugin, useEffect, useMemo, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";
import { encodeQr } from "./qr-encoder";

const DEFAULT_TEXT = "https://github.com/maluom13/infinite-canvas-studio";

// 把二维码矩阵绘制到 canvas 上(带静区 quiet zone)
function drawQr(canvas: HTMLCanvasElement, text: string, dark: string, light: string, sizePx: number) {
    const ctx2d = canvas.getContext("2d");
    if (!ctx2d) return;
    let matrix;
    try {
        matrix = encodeQr(text || " ");
    } catch {
        ctx2d.fillStyle = light;
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        ctx2d.fillStyle = "#ef4444";
        ctx2d.font = `${Math.max(12, sizePx / 14)}px sans-serif`;
        ctx2d.textAlign = "center";
        ctx2d.fillText("内容过长", canvas.width / 2, canvas.height / 2);
        return;
    }
    const quiet = 4;
    const modules = matrix.size + quiet * 2;
    const cell = Math.floor(sizePx / modules);
    const actual = cell * modules;
    const offset = Math.floor((sizePx - actual) / 2);
    canvas.width = sizePx;
    canvas.height = sizePx;
    ctx2d.fillStyle = light;
    ctx2d.fillRect(0, 0, sizePx, sizePx);
    ctx2d.fillStyle = dark;
    for (let r = 0; r < matrix.size; r++) {
        for (let c = 0; c < matrix.size; c++) {
            if (matrix.get(r, c)) {
                ctx2d.fillRect(offset + (c + quiet) * cell, offset + (r + quiet) * cell, cell, cell);
            }
        }
    }
}

// 供工具栏导出使用:离屏渲染后下载
function exportQr(ctx: CanvasNodeContext) {
    const text = (ctx.node.metadata?.qrText as string | undefined) ?? DEFAULT_TEXT;
    const dark = (ctx.node.metadata?.qrDark as string | undefined) || "#000000";
    const light = (ctx.node.metadata?.qrLight as string | undefined) || "#ffffff";
    const canvas = document.createElement("canvas");
    drawQr(canvas, text, dark, light, 1024);
    const a = document.createElement("a");
    a.download = `qr-${Date.now()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
}

function QrCodeContent({ ctx }: CanvasNodeContentProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [editing, setEditing] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    const text = (ctx.node.metadata?.qrText as string | undefined) ?? DEFAULT_TEXT;
    const dark = (ctx.node.metadata?.qrDark as string | undefined) || "#000000";
    const light = (ctx.node.metadata?.qrLight as string | undefined) || "#ffffff";
    const size = Math.min(ctx.node.width, ctx.node.height) - 16;

    // 参数变化时重绘
    useMemo(() => {
        const canvas = canvasRef.current;
        if (canvas) drawQr(canvas, text, dark, light, Math.max(64, Math.floor(size)));
    }, [text, dark, light, size]);

    // 首次挂载/尺寸变化后也重绘一次(useMemo 在首帧 canvasRef 可能为空)
    useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas) drawQr(canvas, text, dark, light, Math.max(64, Math.floor(size)));
    }, [text, dark, light, size]);

    useEffect(() => {
        if (!editing) return;
        const onDocDown = (e: PointerEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setEditing(false);
        };
        document.addEventListener("pointerdown", onDocDown, true);
        return () => document.removeEventListener("pointerdown", onDocDown, true);
    }, [editing]);

    const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

    return (
        <div
            ref={rootRef}
            data-canvas-no-zoom
            onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(true);
            }}
            style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 6, padding: 8, boxSizing: "border-box", cursor: "move" }}
        >
            <canvas ref={canvasRef} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", imageRendering: "pixelated", borderRadius: 4 }} />
            {editing ? (
                <textarea
                    autoFocus
                    value={text}
                    placeholder="输入要编码的文本或链接…"
                    onChange={(e) => ctx.updateMetadata({ qrText: e.target.value })}
                    onMouseDown={stop}
                    onPointerDown={stop}
                    onWheel={stop}
                    onKeyDown={(e) => {
                        if (e.key === "Escape") {
                            e.stopPropagation();
                            setEditing(false);
                        }
                    }}
                    style={{ width: "100%", minHeight: 40, resize: "none", border: `1px solid ${ctx.theme.node.stroke}`, borderRadius: 8, outline: "none", background: ctx.theme.node.panel, color: ctx.theme.node.text, fontSize: 11, lineHeight: 1.4, padding: "4px 6px", fontFamily: "inherit", position: "absolute", bottom: 8, left: 8, right: 8, boxSizing: "border-box" }}
                />
            ) : (
                <div style={{ fontSize: 10, color: ctx.theme.node.muted, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{text}</div>
            )}
        </div>
    );
}

export default definePlugin({
    id: "qr-code",
    name: "二维码节点",
    version: "1.0.0",
    description: "把文本编码成二维码，可双击改内容、导出 PNG",
    nodes: [
        {
            type: "qr-code:code",
            title: "二维码",
            icon: "🔗",
            description: "文本转二维码",
            defaultSize: { width: 220, height: 220 },
            defaultMetadata: { qrText: DEFAULT_TEXT, qrDark: "#000000", qrLight: "#ffffff" },
            minimapColor: "#64748b",
            hidePanel: true,
            toolbar: (ctx) => [
                {
                    id: "export-qr",
                    title: "导出二维码 PNG",
                    label: "导出",
                    icon: "⬇️",
                    onClick: () => exportQr(ctx),
                },
            ],
            Content: QrCodeContent,
        },
    ],
});
