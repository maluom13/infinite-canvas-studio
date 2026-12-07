// 色板提取节点:读上游图片(或本地上传),用 k-means 聚类提取主色调色板,
// 展示色块 + HEX,点击色块复制 HEX;可导出色板预览图。纯前端 canvas 实现,零外部依赖。
import { definePlugin, useMemo, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

type Rgb = { r: number; g: number; b: number };
type Swatch = { rgb: Rgb; hex: string; ratio: number };

const DEFAULT_COUNT = 6;

function readCount(meta: Record<string, unknown> | undefined): number {
    const n = meta?.paletteCount;
    return typeof n === "number" && Number.isFinite(n) ? Math.max(2, Math.min(12, Math.round(n))) : DEFAULT_COUNT;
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

function toHex(c: Rgb): string {
    const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
    return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

function dist2(a: Rgb, b: Rgb): number {
    const dr = a.r - b.r;
    const dg = a.g - b.g;
    const db = a.b - b.b;
    return dr * dr + dg * dg + db * db;
}

// 采样图片像素(缩到最多 maxSide 避免过多点)
function samplePixels(img: HTMLImageElement, maxSide = 120): Rgb[] {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c2d = canvas.getContext("2d");
    if (!c2d) return [];
    c2d.drawImage(img, 0, 0, w, h);
    const data = c2d.getImageData(0, 0, w, h).data;
    const out: Rgb[] = [];
    for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 32) continue; // 跳过近透明像素
        out.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
    }
    return out;
}

// k-means 聚类。返回按占比排序的调色板。
function extractPalette(pixels: Rgb[], k: number, iterations = 12): Swatch[] {
    if (pixels.length === 0) return [];
    // 用均匀间隔初始化种子
    const seeds: Rgb[] = [];
    const step = Math.max(1, Math.floor(pixels.length / k));
    for (let i = 0; i < k; i += 1) seeds.push({ ...pixels[Math.min(pixels.length - 1, i * step)] });

    let centroids: Rgb[] = seeds;
    let assignments: number[] = new Array(pixels.length).fill(0);
    for (let iter = 0; iter < iterations; iter += 1) {
        let moved = false;
        for (let p = 0; p < pixels.length; p += 1) {
            let best = 0;
            let bestD = Infinity;
            for (let c = 0; c < centroids.length; c += 1) {
                const d = dist2(pixels[p], centroids[c]);
                if (d < bestD) {
                    bestD = d;
                    best = c;
                }
            }
            if (assignments[p] !== best) {
                assignments[p] = best;
                moved = true;
            }
        }
        const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
        for (let p = 0; p < pixels.length; p += 1) {
            const c = assignments[p];
            sums[c].r += pixels[p].r;
            sums[c].g += pixels[p].g;
            sums[c].b += pixels[p].b;
            sums[c].n += 1;
        }
        centroids = sums.map((s, i) => (s.n > 0 ? { r: s.r / s.n, g: s.g / s.n, b: s.b / s.n } : centroids[i]));
        if (!moved && iter > 0) break;
    }
    const counts = centroids.map(() => 0);
    for (const a of assignments) counts[a] += 1;
    const total = pixels.length || 1;
    return centroids
        .map((c, i) => ({ rgb: c, hex: toHex(c), ratio: counts[i] / total }))
        .filter((s) => s.ratio > 0)
        .sort((a, b) => b.ratio - a.ratio);
}

// 把调色板画成一张预览图(每个色块 1/n 宽,底部标 HEX)
function renderPaletteImage(swatches: Swatch[], width = 900, height = 300): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const c2d = canvas.getContext("2d");
    if (!c2d || swatches.length === 0) return canvas;
    const n = swatches.length;
    const cellW = width / n;
    for (let i = 0; i < n; i += 1) {
        c2d.fillStyle = swatches[i].hex;
        c2d.fillRect(Math.round(i * cellW), 0, Math.ceil(cellW), height);
        // HEX 文字(带对比底色)
        const dark = swatches[i].rgb.r * 0.299 + swatches[i].rgb.g * 0.587 + swatches[i].rgb.b * 0.114 < 140;
        c2d.fillStyle = dark ? "#ffffff" : "#111111";
        c2d.font = "600 20px monospace";
        c2d.textAlign = "center";
        c2d.textBaseline = "bottom";
        c2d.fillText(swatches[i].hex.toUpperCase(), Math.round(i * cellW + cellW / 2), height - 16);
    }
    return canvas;
}

async function commitPalette(ctx: CanvasNodeContext) {
    const src = pickSource(ctx);
    if (!src) return;
    const k = readCount(ctx.node.metadata as Record<string, unknown>);
    try {
        const img = await loadImage(src);
        const swatches = extractPalette(samplePixels(img), k);
        ctx.updateMetadata({ swatches, status: "success", sourceImage: src });
    } catch {
        ctx.updateMetadata({ status: "error", errorDetails: "提取失败" });
    }
}

async function exportPalette(ctx: CanvasNodeContext) {
    const swatches = ctx.node.metadata?.swatches as Swatch[] | undefined;
    if (!swatches || swatches.length === 0) return;
    const canvas = renderPaletteImage(swatches);
    const a = document.createElement("a");
    a.download = `palette-${Date.now()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
}

function copyText(text: string) {
    try {
        void navigator.clipboard?.writeText(text);
    } catch {
        /* 忽略复制失败 */
    }
}

function PaletteContent({ ctx }: CanvasNodeContentProps) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const src = pickSource(ctx);
    const swatches = (meta.swatches as Swatch[] | undefined) || [];
    const t = ctx.theme;
    const fileRef = useRef<HTMLInputElement>(null);
    const onPick = (file: File | undefined) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => ctx.updateMetadata({ sourceImage: String(reader.result || ""), status: "idle", swatches: [] });
        reader.readAsDataURL(file);
    };

    if (!src) {
        return (
            <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 16, boxSizing: "border-box", background: t.node.fill, borderRadius: 16, color: t.node.placeholder, fontSize: 12 }}>
                <span style={{ fontSize: 30 }}>🎨</span>
                <span style={{ textAlign: "center" }}>连接一张上游图片,或上传本地图片后提取色板</span>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onPick(e.target.files?.[0])} />
                <button type="button" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onClick={() => fileRef.current?.click()} style={{ cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text }}>
                    🖼 上传图片
                </button>
            </div>
        );
    }

    return (
        <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", borderRadius: 16, overflow: "hidden", background: t.node.fill }}>
            <div style={{ flex: 1, minHeight: 0, position: "relative" }}>
                <img src={src} alt="" draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none", userSelect: "none" }} />
            </div>
            {swatches.length > 0 ? (
                <div data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} style={{ display: "flex", height: 56, flexShrink: 0 }}>
                    {swatches.map((s, i) => (
                        <div key={i} title={`${s.hex} · ${(s.ratio * 100).toFixed(1)}% · 点击复制`} onClick={() => copyText(s.hex.toUpperCase())} style={{ flex: s.ratio || 0.1, minWidth: 24, background: s.hex, cursor: "pointer", display: "flex", alignItems: "flex-end", justifyContent: "center", paddingBottom: 4 }}>
                            <span style={{ fontSize: 9, fontFamily: "monospace", color: s.rgb.r * 0.299 + s.rgb.g * 0.587 + s.rgb.b * 0.114 < 140 ? "#fff" : "#111", pointerEvents: "none" }}>{s.hex.replace("#", "").toUpperCase()}</span>
                        </div>
                    ))}
                </div>
            ) : (
                <div style={{ height: 40, display: "grid", placeItems: "center", fontSize: 11, color: t.node.placeholder, flexShrink: 0 }}>点「提取」生成色板</div>
            )}
        </div>
    );
}

function PalettePanel({ ctx, onClose }: { ctx: CanvasNodeContext; onClose: () => void }) {
    const meta = ctx.node.metadata as Record<string, unknown>;
    const [count, setCount] = useState(() => readCount(meta));
    const t = ctx.theme;
    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: t.node.text };
    const label: React.CSSProperties = { width: 56, flexShrink: 0, color: t.node.muted };
    const btn = (active: boolean): React.CSSProperties => ({ padding: "4px 10px", borderRadius: 8, border: `1px solid ${t.node.stroke}`, cursor: "pointer", fontSize: 12, fontWeight: 600, background: active ? t.toolbar.activeBg : t.node.panel, color: active ? t.toolbar.activeText : t.node.text });

    return (
        <div data-canvas-no-zoom style={{ padding: 12, display: "flex", flexDirection: "column", gap: 10, background: t.node.panel, color: t.node.text }} onMouseDown={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>色板提取</strong>
                <button type="button" onClick={onClose} style={btn(false)}>关闭</button>
            </div>
            <div style={row}>
                <span style={label}>颜色数</span>
                <input type="range" min={2} max={12} value={count} onChange={(e) => { const v = Number(e.target.value); setCount(v); ctx.updateMetadata({ paletteCount: v }); }} style={{ flex: 1 }} />
                <span style={{ width: 28, textAlign: "right" }}>{count}</span>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
                <button type="button" onClick={() => void commitPalette(ctx)} style={btn(true)}>提取色板</button>
                <button type="button" onClick={() => void exportPalette(ctx)} style={btn(false)}>导出色板图</button>
            </div>
        </div>
    );
}

export default definePlugin({
    id: "palette",
    name: "色板提取节点",
    version: "1.0.0",
    description: "从图片提取主色调色板",
    nodes: [
        {
            type: "palette:extract",
            title: "色板提取",
            icon: "🎨",
            description: "从图片提取主色调色板",
            defaultSize: { width: 360, height: 320 },
            defaultMetadata: { paletteCount: DEFAULT_COUNT },
            minimapColor: "#ec4899",
            autoOpenPanel: true,
            toolbar: (ctx) => [
                { id: "palette-extract", title: "提取主色调色板", label: "提取", icon: "🎨", onClick: () => void commitPalette(ctx) },
                { id: "palette-export", title: "导出色板预览图", label: "导出", icon: "⬇️", onClick: () => void exportPalette(ctx) },
            ],
            Content: PaletteContent,
            Panel: PalettePanel,
        },
    ],
});
