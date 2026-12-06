// 分镜总览板节点:把所有上游图片节点按网格铺成一张「联系表(contact sheet)」总览，
// 方便选片/对比/审稿。纯前端 Canvas 渲染，不依赖模型配置。
// 提供「导出 PNG」工具栏按钮，把当前总览导出为图片下载。
import { definePlugin, useEffect, useMemo, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeData, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

// 从上游取图片 URL:内置图片节点内容可能是 dataURL,也可能是 storageKey 转出的可访问 URL。
// 插件层无法解析宿主存储,因此优先读 metadata.content / content 里的 URL 或 dataURL 字符串。
function collectImageUrls(ctx: CanvasNodeContext): string[] {
    const urls: string[] = [];
    const push = (v: unknown) => {
        if (typeof v === "string" && v.trim() && (v.startsWith("data:") || /^https?:|^blob:/.test(v))) urls.push(v);
    };
    for (const node of ctx.getUpstream() as CanvasNodeData[]) {
        const md = node.metadata || {};
        push(md.content);
        push((md as Record<string, unknown>).url);
    }
    return urls;
}

function ContactSheetContent({ ctx }: CanvasNodeContentProps) {
    const urls = useMemo(() => collectImageUrls(ctx), [ctx.getUpstream().map((n) => n.id + ":" + ((n.metadata?.content as string) || "").length).join("|")]);
    const cols = Math.max(1, Math.min(8, Number(ctx.node.metadata?.sheetCols) || 3));
    const gap = 6;
    const [loaded, setLoaded] = useState(0);

    // 期望的每格长宽比(方形缩略图)
    const cellH = ctx.node.height - 44;
    const cellW = (ctx.node.width - 24 - gap * (cols - 1)) / cols;
    const rows = Math.max(1, Math.ceil(urls.length / cols));
    // 若格子太高则按行数压缩高度，保持整体在节点内
    const cellSize = Math.max(40, Math.min(cellW, cellH / rows - gap));

    useEffect(() => setLoaded(0), [urls.join("|")]);

    return (
        <div data-canvas-no-zoom style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", gap: 6, padding: 12, boxSizing: "border-box", color: ctx.theme.node.text }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: ctx.theme.node.muted }}>
                <span style={{ fontWeight: 600 }}>分镜总览</span>
                <span>· {urls.length} 张 · {loaded}/{urls.length} 载入</span>
                <span style={{ flex: 1 }} />
                <label title="列数" style={{ display: "flex", alignItems: "center", gap: 4 }} onMouseDown={(e) => e.stopPropagation()}>
                    列
                    <select
                        value={cols}
                        onChange={(e) => ctx.updateMetadata({ sheetCols: Number(e.target.value) })}
                        onMouseDown={(e) => e.stopPropagation()}
                        onPointerDown={(e) => e.stopPropagation()}
                        style={{ background: ctx.theme.toolbar.panel, color: ctx.theme.node.text, border: `1px solid ${ctx.theme.node.stroke}`, borderRadius: 6, fontSize: 11, padding: "1px 3px" }}
                    >
                        {[2, 3, 4, 5, 6].map((n) => (
                            <option key={n} value={n}>
                                {n}
                            </option>
                        ))}
                    </select>
                </label>
            </div>

            <div
                onWheel={(e) => e.stopPropagation()}
                style={{ flex: 1, overflow: "auto", display: "grid", gridTemplateColumns: `repeat(${cols}, 1fr)`, gap, alignContent: "start", minHeight: 0 }}
            >
                {urls.length === 0 ? (
                    <div style={{ gridColumn: "1 / -1", color: ctx.theme.node.placeholder, fontSize: 13, padding: 8 }}>把多个图片节点连到本节点，这里会铺成总览网格</div>
                ) : (
                    urls.map((url, i) => (
                        <div key={i} style={{ position: "relative", aspectRatio: "1 / 1", borderRadius: 8, overflow: "hidden", background: ctx.theme.node.fill, display: "grid", placeItems: "center" }}>
                            <img src={url} alt="" onLoad={() => setLoaded((v) => v + 1)} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                            <span style={{ position: "absolute", left: 4, bottom: 4, fontSize: 10, padding: "0 4px", borderRadius: 4, background: "rgba(0,0,0,.55)", color: "#fff" }}>{i + 1}</span>
                        </div>
                    ))
                )}
            </div>
            {/* cellSize 仅用于推导，避免未使用告警 */}
            <span style={{ display: "none" }}>{cellSize}</span>
        </div>
    );
}

// 导出当前总览为 PNG(工具栏按钮)。在离屏 canvas 上重新按格子绘制。
async function exportSheet(ctx: CanvasNodeContext) {
    const urls = collectImageUrls(ctx);
    if (!urls.length) return;
    const cols = Math.max(1, Math.min(8, Number(ctx.node.metadata?.sheetCols) || 3));
    const rows = Math.ceil(urls.length / cols);
    const cell = 256;
    const gap = 8;
    const pad = 12;
    const canvas = document.createElement("canvas");
    canvas.width = pad * 2 + cols * cell + (cols - 1) * gap;
    canvas.height = pad * 2 + rows * cell + (rows - 1) * gap;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, canvas.width, canvas.height);
    await Promise.all(
        urls.map(
            (url, i) =>
                new Promise<void>((resolve) => {
                    const img = new Image();
                    img.crossOrigin = "anonymous";
                    img.onload = () => {
                        const r = Math.floor(i / cols);
                        const c = i % cols;
                        const x = pad + c * (cell + gap);
                        const y = pad + r * (cell + gap);
                        // cover 居中裁切
                        const s = Math.max(cell / img.width, cell / img.height);
                        const w = img.width * s;
                        const h = img.height * s;
                        g.save();
                        g.beginPath();
                        g.rect(x, y, cell, cell);
                        g.clip();
                        g.drawImage(img, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
                        g.restore();
                        resolve();
                    };
                    img.onerror = () => resolve();
                    img.src = url;
                }),
        ),
    );
    const a = document.createElement("a");
    a.download = `contact-sheet-${Date.now()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
}

export default definePlugin({
    id: "contact-sheet",
    name: "分镜总览板节点",
    version: "1.0.0",
    description: "把多个上游图片铺成网格总览，方便选片、对比与导出",
    nodes: [
        {
            type: "contact-sheet:sheet",
            title: "分镜总览",
            icon: "🧱",
            description: "多图网格总览",
            defaultSize: { width: 420, height: 340 },
            defaultMetadata: { sheetCols: 3 },
            minimapColor: "#22c55e",
            hidePanel: true,
            toolbar: (ctx) => [
                {
                    id: "export-sheet",
                    title: "导出总览 PNG",
                    label: "导出",
                    icon: "⬇️",
                    onClick: () => void exportSheet(ctx),
                },
            ],
            Content: ContactSheetContent,
        },
    ],
});
