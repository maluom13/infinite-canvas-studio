// 九宫格切图节点:把上游图片(或本地上传)按 rows×cols 网格切成若干块,
// 「切分并输出」把每块生成新图片节点铺在下方;也支持导出所有切块 PNG。
// 支持行/列数、间距(切片间留白)、是否包含间距留白。纯前端 canvas 实现,零外部依赖。
import { definePlugin, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasAgentOp, CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

type GridConfig = {
    rows: number;
    cols: number;
    gap: number; // 切块之间的间距(像素,相对源图像素)
};

const DEFAULT_GRID: GridConfig = { rows: 3, cols: 3, gap: 0 };

function readGrid(meta: Record<string, unknown> | undefined): GridConfig {
    const g = meta?.nineGrid as Partial<GridConfig> | undefined;
    return {
        rows: clampInt(g?.rows, 1, 10, DEFAULT_GRID.rows),
        cols: clampInt(g?.cols, 1, 10, DEFAULT_GRID.cols),
        gap: clampInt(g?.gap, 0, 200, DEFAULT_GRID.gap),
    };
}

function clampInt(v: unknown, lo: number, hi: number, def: number): number {
    const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : def;
    return Math.max(lo, Math.min(hi, n));
}

function pickSource(ctx: CanvasNodeContext): string {
    const own = ctx.node.metadata?.sourceImage;
    if (typeof own === "string" && own) return own;
    const up = ctx
        .getUpstream()
        .map((node) => node.metadata?.content)
        .find((content): content is string => typeof content === "string" && Boolean(content));
    return up || "";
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

// 把图片按网格切成若干 canvas。gap 为块间留白(源图像素)。
function sliceImage(img: HTMLImageElement, grid: GridConfig): HTMLCanvasElement[] {
    const out: HTMLCanvasElement[] = [];
    const cellW = Math.floor(img.naturalWidth / grid.cols);
    const cellH = Math.floor(img.naturalHeight / grid.rows);
    for (let r = 0; r < grid.rows; r += 1) {
        for (let c = 0; c < grid.cols; c += 1) {
            const sx = c * cellW + (c > 0 ? Math.floor(grid.gap / 2) : 0);
            const sy = r * cellH + (r > 0 ? Math.floor(grid.gap / 2) : 0);
            const sw = Math.max(1, cellW - (c > 0 ? Math.floor(grid.gap / 2) : 0) - (c < grid.cols - 1 ? Math.ceil(grid.gap / 2) : 0));
            const sh = Math.max(1, cellH - (r > 0 ? Math.floor(grid.gap / 2) : 0) - (r < grid.rows - 1 ? Math.ceil(grid.gap / 2) : 0));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, sw);
            canvas.height = Math.max(1, sh);
            const c2d = canvas.getContext("2d");
            if (c2d) c2d.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
            out.push(canvas);
        }
    }
    return out;
}

// 切分并在下方生成图片节点(通过 applyOps)。每个切块输出为 image 资源节点。
async function sliceToNodes(ctx: CanvasNodeContext) {
    const src = pickSource(ctx);
    if (!src) return;
    const grid = readGrid(ctx.node.metadata as Record<string, unknown>);
    try {
        const img = await loadImage(src);
        const pieces = sliceImage(img, grid);
        const baseX = ctx.node.position.x;
        const topY = ctx.node.position.y + ctx.node.height + 80;
        const cellW = Math.min(280, Math.floor((ctx.node.width * grid.cols) / grid.cols));
        const cellH = Math.round(cellW * (img.naturalHeight / grid.rows) / (img.naturalWidth / grid.cols));
        const gap = 16;
        const ops: CanvasAgentOp[] = pieces.map((canvas, i) => {
            const r = Math.floor(i / grid.cols);
            const c = i % grid.cols;
            return {
                type: "add_node" as const,
                nodeType: "image",
                position: { x: baseX + c * (cellW + gap), y: topY + r * (cellH + gap) },
                width: cellW,
                height: cellH,
                metadata: { content: canvas.toDataURL("image/png"), status: "success" },
            };
        });
        ctx.applyOps(ops);
        ctx.updateMetadata({ status: "success", slices: pieces.length });
    } catch {
        ctx.updateMetadata({ status: "error", errorDetails: "切分失败" });
    }
}

// 导出所有切块(逐个下载)
async function exportSlices(ctx: CanvasNodeContext) {
    const src = pickSource(ctx);
    if (!src) return;
    const grid = readGrid(ctx.node.metadata as Record<string, unknown>);
    const img = await loadImage(src);
    const pieces = sliceImage(img, grid);
    pieces.forEach((canvas, i) => {
        const a = document.createElement("a");
        a.download = `slice-${i + 1}-${Date.now()}.png`;
        a.href = canvas.toDataURL("image/png");
        a.click();
    });
}

function NineGridContent({ ctx }: CanvasNodeContentProps) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const grid = readGrid(meta);
    const src = pickSource(ctx);
    const t = ctx.theme;
    const fileRef = useRef<HTMLInputElement>(null);
    const onPick = (file: File | undefined) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => ctx.updateMetadata({ sourceImage: String(reader.result || ""), status: "idle" });
        reader.readAsDataURL(file);
    };

    if (!src) {
        return (
            <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 16, boxSizing: "border-box", background: t.node.fill, borderRadius: 16, color: t.node.placeholder, fontSize: 12 }}>
                <span style={{ fontSize: 30 }}>🔲</span>
                <span style={{ textAlign: "center" }}>连接一张上游图片,或上传本地图片后切分</span>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onPick(e.target.files?.[0])} />
                <button type="button" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onClick={() => fileRef.current?.click()} style={{ cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text }}>
                    🖼 上传图片
                </button>
            </div>
        );
    }

    // 预览:图片上叠加网格线
    const lines: React.CSSProperties[] = [];
    for (let c = 1; c < grid.cols; c += 1) {
        lines.push({ left: `${(c / grid.cols) * 100}%`, top: 0, bottom: 0, width: 1 });
    }
    for (let r = 1; r < grid.rows; r += 1) {
        lines.push({ top: `${(r / grid.rows) * 100}%`, left: 0, right: 0, height: 1 });
    }
    return (
        <div style={{ position: "relative", height: "100%", width: "100%", overflow: "hidden", borderRadius: 16, background: "#111" }}>
            <img src={src} alt="" draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none", userSelect: "none" }} />
            {lines.map((s, i) => (
                <div key={i} style={{ position: "absolute", background: "rgba(56,189,248,.85)", pointerEvents: "none", ...s }} />
            ))}
            <div style={{ position: "absolute", right: 8, bottom: 8, padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,.6)", color: "#fff", fontSize: 11 }}>{grid.rows}×{grid.cols}</div>
        </div>
    );
}

function NineGridPanel({ ctx, onClose }: { ctx: CanvasNodeContext; onClose: () => void }) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const [grid, setGrid] = useState<GridConfig>(() => readGrid(meta));
    const t = ctx.theme;
    const patch = (next: Partial<GridConfig>) => {
        const merged = { ...grid, ...next };
        setGrid(merged);
        ctx.updateMetadata({ nineGrid: merged });
    };
    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: t.node.text };
    const label: React.CSSProperties = { width: 56, flexShrink: 0, color: t.node.muted };
    const btn = (active: boolean): React.CSSProperties => ({ padding: "4px 10px", borderRadius: 8, border: `1px solid ${t.node.stroke}`, cursor: "pointer", fontSize: 12, fontWeight: 600, background: active ? t.toolbar.activeBg : t.node.panel, color: active ? t.toolbar.activeText : t.node.text });

    return (
        <div data-canvas-no-zoom style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10, background: t.node.panel, color: t.node.text }} onMouseDown={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>九宫格切图</strong>
                <button type="button" onClick={onClose} style={btn(false)}>关闭</button>
            </div>
            <div style={row}>
                <span style={label}>预设</span>
                <button type="button" onClick={() => patch({ rows: 3, cols: 3 })} style={btn(grid.rows === 3 && grid.cols === 3)}>3×3</button>
                <button type="button" onClick={() => patch({ rows: 2, cols: 2 })} style={btn(grid.rows === 2 && grid.cols === 2)}>2×2</button>
                <button type="button" onClick={() => patch({ rows: 3, cols: 1 })} style={btn(grid.rows === 3 && grid.cols === 1)}>竖 1×3</button>
                <button type="button" onClick={() => patch({ rows: 1, cols: 3 })} style={btn(grid.rows === 1 && grid.cols === 3)}>横 3×1</button>
            </div>
            <div style={row}>
                <span style={label}>行数</span>
                <input type="range" min={1} max={10} value={grid.rows} onChange={(e) => patch({ rows: Number(e.target.value) })} style={{ flex: 1 }} />
                <span style={{ width: 28, textAlign: "right" }}>{grid.rows}</span>
            </div>
            <div style={row}>
                <span style={label}>列数</span>
                <input type="range" min={1} max={10} value={grid.cols} onChange={(e) => patch({ cols: Number(e.target.value) })} style={{ flex: 1 }} />
                <span style={{ width: 28, textAlign: "right" }}>{grid.cols}</span>
            </div>
            <div style={row}>
                <span style={label}>间距</span>
                <input type="range" min={0} max={80} value={grid.gap} onChange={(e) => patch({ gap: Number(e.target.value) })} style={{ flex: 1 }} />
                <span style={{ width: 28, textAlign: "right" }}>{grid.gap}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={() => void sliceToNodes(ctx)} style={btn(true)}>切分并生成节点</button>
                <button type="button" onClick={() => void exportSlices(ctx)} style={btn(false)}>导出全部</button>
            </div>
        </div>
    );
}

export default definePlugin({
    id: "nine-grid",
    name: "九宫格切图节点",
    version: "1.0.0",
    description: "把一张图切成 N×M 网格并各自输出",
    nodes: [
        {
            type: "nine-grid:slice",
            title: "九宫格切图",
            icon: "🔲",
            description: "把一张图切成网格",
            defaultSize: { width: 360, height: 300 },
            defaultMetadata: { nineGrid: { ...DEFAULT_GRID } },
            minimapColor: "#22c55e",
            autoOpenPanel: true,
            toolbar: (ctx) => [
                { id: "nine-grid-slice", title: "按网格切分并在下方生成图片节点", label: "切分", icon: "🔲", onClick: () => void sliceToNodes(ctx) },
                { id: "nine-grid-export", title: "导出全部切块 PNG", label: "导出", icon: "⬇️", onClick: () => void exportSlices(ctx) },
            ],
            Content: NineGridContent,
            Panel: NineGridPanel,
        },
    ],
});
