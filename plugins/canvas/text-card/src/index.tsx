// 文字排版卡节点:把一段文字(或上游文本)排成可导出的标题卡/台词卡。
// 支持字号、对齐、配色、描边、行距、背景色/透明;渲染在 canvas 上,可导出 PNG,
// 并作为图片资源向下游输出。纯前端 canvas 2D 实现,零外部依赖。
import { definePlugin, useMemo, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

type TextCardStyle = {
    text: string;
    fontSize: number; // px(相对导出画布)
    color: string;
    background: string; // 空字符串 = 透明
    align: "left" | "center" | "right";
    lineHeight: number; // 倍数
    weight: number;
    outlineWidth: number; // 描边像素,0 = 无
    outlineColor: string;
    padding: number;
    fontWeightBold: boolean;
};

const DEFAULT_STYLE: TextCardStyle = {
    text: "标题文字",
    fontSize: 64,
    color: "#ffffff",
    background: "#1c1917",
    align: "center",
    lineHeight: 1.3,
    weight: 700,
    outlineWidth: 0,
    outlineColor: "#000000",
    padding: 40,
    fontWeightBold: true,
};

function readStyle(meta: Record<string, unknown> | undefined): TextCardStyle {
    const s = meta?.textCard as Partial<TextCardStyle> | undefined;
    return {
        ...DEFAULT_STYLE,
        ...(s || {}),
        text: typeof s?.text === "string" ? s.text : String(meta?.content || DEFAULT_STYLE.text),
        fontSize: clampNum(s?.fontSize, 8, 400, DEFAULT_STYLE.fontSize),
        lineHeight: clampNum(s?.lineHeight, 0.8, 3, DEFAULT_STYLE.lineHeight),
        outlineWidth: clampNum(s?.outlineWidth, 0, 40, DEFAULT_STYLE.outlineWidth),
        padding: clampNum(s?.padding, 0, 400, DEFAULT_STYLE.padding),
        weight: clampNum(s?.weight, 100, 900, DEFAULT_STYLE.weight),
    };
}

function clampNum(v: unknown, lo: number, hi: number, def: number): number {
    const n = typeof v === "number" && Number.isFinite(v) ? v : def;
    return Math.max(lo, Math.min(hi, n));
}

// 把样式渲染到离屏 canvas,返回 canvas(用于预览/导出)
function renderCard(style: TextCardStyle, width: number, height: number): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    // 背景
    if (style.background) {
        ctx.fillStyle = style.background;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const family = '"PingFang SC","Microsoft YaHei","SF Pro Display",sans-serif';
    ctx.font = `${style.weight} ${style.fontSize}px ${family}`;
    ctx.textBaseline = "top";
    ctx.textAlign = style.align;
    const maxWidth = Math.max(1, canvas.width - style.padding * 2);
    const lines = wrapText(ctx, style.text, maxWidth);
    const lineH = style.fontSize * style.lineHeight;
    const totalH = lines.length * lineH;
    let x = style.padding;
    if (style.align === "center") x = canvas.width / 2;
    else if (style.align === "right") x = canvas.width - style.padding;
    let y = Math.max(style.padding, (canvas.height - totalH) / 2);
    for (const line of lines) {
        if (style.outlineWidth > 0) {
            ctx.lineWidth = style.outlineWidth;
            ctx.strokeStyle = style.outlineColor;
            ctx.lineJoin = "round";
            ctx.miterLimit = 2;
            ctx.strokeText(line, x, y);
        }
        ctx.fillStyle = style.color;
        ctx.fillText(line, x, y);
        y += lineH;
    }
    return canvas;
}

// 按最大宽度折行(支持换行符;中英文逐字测量)
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
    const out: string[] = [];
    const paragraphs = String(text || "").split(/\r?\n/);
    for (const para of paragraphs) {
        if (!para) {
            out.push("");
            continue;
        }
        let line = "";
        for (const ch of para) {
            const test = line + ch;
            if (ctx.measureText(test).width > maxWidth && line) {
                out.push(line);
                line = ch;
            } else {
                line = test;
            }
        }
        if (line) out.push(line);
    }
    return out.length ? out : [""];
}

// 导出尺寸:以节点宽高比例 * 缩放,保证清晰
function exportSize(node: { width: number; height: number }, targetWidth = 1600) {
    const ratio = node.height / Math.max(1, node.width);
    return { width: targetWidth, height: Math.round(targetWidth * ratio) };
}

async function exportCard(ctx: CanvasNodeContext) {
    const style = readStyle(ctx.node.metadata as Record<string, unknown>);
    const { width, height } = exportSize(ctx.node);
    const canvas = renderCard(style, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    ctx.updateMetadata({ content: dataUrl, status: "success" });
    const a = document.createElement("a");
    a.download = `text-card-${Date.now()}.png`;
    a.href = dataUrl;
    a.click();
}

// 把导出结果写回本节点 content,作为图片资源向下游输出(不下载)
async function commitCard(ctx: CanvasNodeContext) {
    const style = readStyle(ctx.node.metadata as Record<string, unknown>);
    const { width, height } = exportSize(ctx.node);
    const canvas = renderCard(style, width, height);
    ctx.updateMetadata({ content: canvas.toDataURL("image/png"), status: "success" });
}

function TextCardContent({ ctx }: CanvasNodeContentProps) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const style = readStyle(meta);
    // 上游文本作为默认内容(若本节点未手动编辑文字)
    const upstreamText = ctx
        .getUpstream()
        .map((node) => node.metadata?.content)
        .find((c): c is string => typeof c === "string" && Boolean(c));
    const effective: TextCardStyle = useMemo(
        () => ({ ...style, text: style.text || upstreamText || DEFAULT_STYLE.text }),
        [style, upstreamText],
    );
    const { width, height } = exportSize(ctx.node, 800);
    const previewRef = useRef<HTMLCanvasElement>(null);

    // 实时预览:把渲染结果画到一个缩放的 canvas 上
    const previewUrl = useMemo(() => {
        if (typeof document === "undefined") return "";
        const canvas = renderCard(effective, width, height);
        return canvas.toDataURL("image/png");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [JSON.stringify(effective), width, height]);

    return (
        <div style={{ position: "relative", height: "100%", width: "100%", overflow: "hidden", borderRadius: 16, background: style.background || "transparent", display: "flex", alignItems: "center", justifyContent: "center" }}>
            {previewUrl ? (
                <img src={previewUrl} alt="" draggable={false} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", pointerEvents: "none", userSelect: "none" }} />
            ) : (
                <span style={{ color: ctx.theme.node.placeholder, fontSize: 12 }}>文字排版卡</span>
            )}
            <canvas ref={previewRef} style={{ display: "none" }} />
        </div>
    );
}

// 参数面板:字号/对齐/配色/描边/行距/背景
function TextCardPanel({ ctx, onClose }: { ctx: CanvasNodeContext; onClose: () => void }) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const initial = readStyle(meta);
    const [style, setStyle] = useState<TextCardStyle>(initial);
    const t = ctx.theme;

    const patch = (next: Partial<TextCardStyle>) => {
        const merged = { ...style, ...next };
        setStyle(merged);
        // 存进 metadata。textCard 只存覆盖字段,但这里整体存更直观。
        ctx.updateMetadata({ textCard: merged, content: merged.text });
    };

    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: t.node.text };
    const label: React.CSSProperties = { width: 56, flexShrink: 0, color: t.node.muted };
    const input: React.CSSProperties = { flex: 1, minWidth: 0, borderRadius: 8, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text, padding: "4px 8px", fontSize: 12 };
    const btn = (active: boolean): React.CSSProperties => ({ padding: "4px 10px", borderRadius: 8, border: `1px solid ${t.node.stroke}`, cursor: "pointer", fontSize: 12, fontWeight: 600, background: active ? t.toolbar.activeBg : t.node.panel, color: active ? t.toolbar.activeText : t.node.text });

    return (
        <div data-canvas-no-zoom style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10, background: t.node.panel, color: t.node.text }} onMouseDown={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>文字排版</strong>
                <button type="button" onClick={onClose} style={btn(false)}>关闭</button>
            </div>
            <div style={row}>
                <span style={label}>文字</span>
                <textarea value={style.text} onChange={(e) => patch({ text: e.target.value })} rows={2} style={{ ...input, resize: "vertical", fontFamily: "inherit" }} />
            </div>
            <div style={row}>
                <span style={label}>字号</span>
                <input type="range" min={12} max={200} value={style.fontSize} onChange={(e) => patch({ fontSize: Number(e.target.value) })} style={{ flex: 1 }} />
                <span style={{ width: 36, textAlign: "right" }}>{style.fontSize}</span>
            </div>
            <div style={row}>
                <span style={label}>行距</span>
                <input type="range" min={0.9} max={2.4} step={0.05} value={style.lineHeight} onChange={(e) => patch({ lineHeight: Number(e.target.value) })} style={{ flex: 1 }} />
                <span style={{ width: 36, textAlign: "right" }}>{style.lineHeight.toFixed(2)}</span>
            </div>
            <div style={row}>
                <span style={label}>对齐</span>
                {(["left", "center", "right"] as const).map((a) => (
                    <button key={a} type="button" onClick={() => patch({ align: a })} style={btn(style.align === a)}>{a === "left" ? "左" : a === "center" ? "中" : "右"}</button>
                ))}
            </div>
            <div style={row}>
                <span style={label}>文字色</span>
                <input type="color" value={style.color} onChange={(e) => patch({ color: e.target.value })} style={{ width: 32, height: 24, border: "none", background: "none", padding: 0 }} />
                <span style={{ ...label, width: 48 }}>背景</span>
                <input type="color" value={style.background || "#000000"} onChange={(e) => patch({ background: e.target.value })} style={{ width: 32, height: 24, border: "none", background: "none", padding: 0 }} />
                <button type="button" onClick={() => patch({ background: "" })} style={btn(style.background === "")}>透明</button>
            </div>
            <div style={row}>
                <span style={label}>描边</span>
                <input type="range" min={0} max={20} value={style.outlineWidth} onChange={(e) => patch({ outlineWidth: Number(e.target.value) })} style={{ flex: 1 }} />
                <input type="color" value={style.outlineColor} onChange={(e) => patch({ outlineColor: e.target.value })} style={{ width: 32, height: 24, border: "none", background: "none", padding: 0 }} />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={() => void commitCard(ctx)} style={btn(false)}>应用为图片</button>
                <button type="button" onClick={() => void exportCard(ctx)} style={btn(true)}>导出 PNG</button>
            </div>
        </div>
    );
}

export default definePlugin({
    id: "text-card",
    name: "文字排版卡节点",
    version: "1.0.0",
    description: "把文字排成可导出的标题/台词卡",
    nodes: [
        {
            type: "text-card:card",
            title: "文字排版卡",
            icon: "🔤",
            description: "把文字排成标题/台词卡",
            defaultSize: { width: 380, height: 260 },
            defaultMetadata: { textCard: { ...DEFAULT_STYLE } },
            minimapColor: "#f59e0b",
            autoOpenPanel: true,
            // 有导出结果(content 为 dataURL)时作为图片资源向下游输出
            resource: (node) => {
                const content = node.metadata?.content;
                return typeof content === "string" && content.startsWith("data:image") ? { kind: "image", url: content } : null;
            },
            toolbar: (ctx) => [
                { id: "text-card-apply", title: "把排版结果写回本节点作为图片资源", label: "应用", icon: "✅", onClick: () => void commitCard(ctx) },
                { id: "text-card-export", title: "导出 PNG", label: "导出", icon: "⬇️", onClick: () => void exportCard(ctx) },
            ],
            Content: TextCardContent,
            Panel: TextCardPanel,
        },
    ],
});
