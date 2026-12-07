// 去背景节点:纯前端、离线可用的「色键 + 边缘泛洪」去背景。
// 适合纯色/接近纯色的背景(证件照、产品白底图、贴纸等)。
// 算法:从四角取样背景色 → 按容差做边缘泛洪标记背景 → 软边(羽化)过渡 → 输出透明 PNG。
// 零外部依赖(不下载任何 AI 模型),结果确定、可反复调参。
import { definePlugin, useRef } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext, CanvasNodePanelProps } from "@infinite-canvas/plugin-sdk";

function pickSource(ctx: CanvasNodeContext): string {
    const out = ctx.node.metadata?.content;
    if (typeof out === "string" && out) return out;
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

type Rgb = [number, number, number];

// 从四角取样平均背景色
function sampleCorners(data: Uint8ClampedArray, w: number, h: number): Rgb {
    const pts = [
        [1, 1],
        [w - 2, 1],
        [1, h - 2],
        [w - 2, h - 2],
    ];
    let r = 0,
        g = 0,
        b = 0,
        n = 0;
    for (const [x, y] of pts) {
        const idx = (y * w + x) * 4;
        r += data[idx];
        g += data[idx + 1];
        b += data[idx + 2];
        n++;
    }
    return [r / n, g / n, b / n];
}

function colorDist(data: Uint8ClampedArray, idx: number, bg: Rgb): number {
    const dr = data[idx] - bg[0];
    const dg = data[idx + 1] - bg[1];
    const db = data[idx + 2] - bg[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
}

// 核心:边缘泛洪去背景 + 羽化。返回处理后的 RGBA 数据(原地修改并返回)。
function removeBackground(img: HTMLImageElement, tolerance: number, feather: number): { canvas: HTMLCanvasElement } {
    const maxSide = 2048;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c = canvas.getContext("2d");
    if (!c) return { canvas };
    c.drawImage(img, 0, 0, w, h);
    const imageData = c.getImageData(0, 0, w, h);
    const data = imageData.data;
    const bg = sampleCorners(data, w, h);

    // 容差 → 距离阈值(0~100 映射到 0~约 200 距离)
    const thresh = (tolerance / 100) * 200;
    // 羽化:阈值以上 feather 距离内做渐变
    const soft = (feather / 100) * 120;

    const visited = new Uint8Array(w * h);
    const stack: number[] = [];
    // 四边入栈
    for (let x = 0; x < w; x++) {
        stack.push(x, (h - 1) * w + x);
    }
    for (let y = 0; y < h; y++) {
        stack.push(y * w, y * w + w - 1);
    }

    while (stack.length) {
        const p = stack.pop() as number;
        if (visited[p]) continue;
        visited[p] = 1;
        const idx = p * 4;
        const dist = colorDist(data, idx, bg);
        if (dist > thresh + soft) continue; // 非背景色,停止扩散
        // 设为透明(软边内按距离渐变 alpha)
        if (dist <= thresh) {
            data[idx + 3] = 0;
        } else {
            const ratio = (dist - thresh) / soft; // 0..1
            data[idx + 3] = Math.min(data[idx + 3], Math.round(ratio * 255));
        }
        const x = p % w;
        const y = (p - x) / w;
        if (x > 0) stack.push(p - 1);
        if (x < w - 1) stack.push(p + 1);
        if (y > 0) stack.push(p - w);
        if (y < h - 1) stack.push(p + w);
    }

    c.putImageData(imageData, 0, 0);
    return { canvas };
}

function exportResult(ctx: CanvasNodeContext) {
    const content = ctx.node.metadata?.content;
    if (typeof content !== "string" || !content) return;
    const a = document.createElement("a");
    a.download = `removed-bg-${Date.now()}.png`;
    a.href = content;
    a.click();
}

function BackgroundRemovalContent({ ctx }: CanvasNodeContentProps) {
    const fileRef = useRef<HTMLInputElement>(null);
    const src = pickSource(ctx);

    // 用棋盘格背景衬托透明区域
    const checker = "conic-gradient(#d1d5db 25%, #fff 0 50%, #d1d5db 0 75%, #fff 0) 0 0/24px 24px";

    const onPick = (file: File | undefined) => {
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => ctx.updateMetadata({ sourceImage: String(reader.result || ""), content: "", status: "idle" });
        reader.readAsDataURL(file);
    };

    const t = ctx.theme;

    if (!src) {
        return (
            <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 16, boxSizing: "border-box", background: t.node.fill, borderRadius: 16, color: t.node.placeholder, fontSize: 12 }}>
                <span style={{ fontSize: 30 }}>🪄</span>
                <span style={{ textAlign: "center" }}>连接上游图片,或上传本地图片后一键去背景(适合纯色背景)</span>
                <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => onPick(e.target.files?.[0])} />
                <button type="button" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onClick={() => fileRef.current?.click()} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text }}>
                    🖼 上传图片
                </button>
            </div>
        );
    }

    return (
        <div data-canvas-no-zoom style={{ position: "relative", height: "100%", width: "100%", display: "grid", placeItems: "center", background: checker, borderRadius: 16, overflow: "hidden" }}>
            <img src={src} alt="" draggable={false} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", userSelect: "none" }} />
        </div>
    );
}

// 参数面板:容差 + 羽化,调完点「去背景」立即重算
function BackgroundRemovalPanel({ ctx, onClose }: CanvasNodePanelProps) {
    const t = ctx.theme;
    const tolerance = (ctx.node.metadata?.tolerance as number | undefined) ?? 18;
    const feather = (ctx.node.metadata?.feather as number | undefined) ?? 8;
    const row: React.CSSProperties = { display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: t.node.text };
    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 14, background: t.node.panel, borderRadius: 14, border: `1px solid ${t.node.stroke}`, color: t.node.text }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>去背景参数</strong>
                <button type="button" onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", color: t.node.muted, fontSize: 14 }}>✕</button>
            </div>
            <label style={row}>
                <span style={{ width: 88 }}>容差 {tolerance}</span>
                <input type="range" min={2} max={80} value={tolerance} onChange={(e) => ctx.updateMetadata({ tolerance: Number(e.target.value) })} style={{ flex: 1 }} />
            </label>
            <label style={row}>
                <span style={{ width: 88 }}>羽化 {feather}</span>
                <input type="range" min={0} max={40} value={feather} onChange={(e) => ctx.updateMetadata({ feather: Number(e.target.value) })} style={{ flex: 1 }} />
            </label>
            <button
                type="button"
                onClick={() => void runRemoval(ctx)}
                style={{ marginTop: 4, cursor: "pointer", borderRadius: 8, padding: "9px 14px", fontSize: 13, fontWeight: 600, border: "none", background: t.toolbar.activeBg, color: t.toolbar.activeText }}
            >
                🪄 去背景
            </button>
        </div>
    );
}

// 后台执行去背景(从工具栏触发,避免阻塞首帧)
async function runRemoval(ctx: CanvasNodeContext) {
    const src = (ctx.node.metadata?.sourceImage as string) || pickSource(ctx);
    if (!src) return;
    const tolerance = (ctx.node.metadata?.tolerance as number | undefined) ?? 18;
    const feather = (ctx.node.metadata?.feather as number | undefined) ?? 8;
    try {
        const img = await loadImage(src);
        const { canvas } = removeBackground(img, tolerance, feather);
        const dataUrl = canvas.toDataURL("image/png");
        ctx.updateMetadata({ content: dataUrl, naturalWidth: canvas.width, naturalHeight: canvas.height, status: "success" });
    } catch {
        ctx.updateMetadata({ status: "error", errorDetails: "去背景失败" });
    }
}

export default definePlugin({
    id: "background-removal",
    name: "去背景节点",
    version: "1.0.0",
    description: "按颜色键/边缘泛洪去除纯色背景,输出透明 PNG,离线可用",
    nodes: [
        {
            type: "background-removal:key",
            title: "去背景",
            icon: "🪄",
            description: "去掉纯色背景",
            defaultSize: { width: 360, height: 300 },
            defaultMetadata: { tolerance: 18, feather: 8 },
            minimapColor: "#a855f7",
            // 单击节点自动打开参数面板(容差/羽化)
            autoOpenPanel: true,
            resource: (node) => {
                const content = node.metadata?.content;
                return typeof content === "string" && content ? { kind: "image", url: content } : null;
            },
            toolbar: (ctx) => {
                const hasSource = Boolean((ctx.node.metadata?.sourceImage as string) || pickSource(ctx));
                const hasResult = typeof ctx.node.metadata?.content === "string" && Boolean(ctx.node.metadata?.content);
                return [
                    ...(hasSource
                        ? [
                              {
                                  id: "bg-run",
                                  title: "按当前容差去背景",
                                  label: "去背景",
                                  icon: "🪄",
                                  onClick: () => void runRemoval(ctx),
                              },
                          ]
                        : []),
                    ...(hasResult
                        ? [
                              {
                                  id: "bg-export",
                                  title: "导出透明 PNG",
                                  label: "导出",
                                  icon: "⬇️",
                                  onClick: () => exportResult(ctx),
                              },
                              {
                                  id: "bg-reset",
                                  title: "清除结果,重新处理",
                                  label: "还原",
                                  icon: "↩️",
                                  onClick: () => ctx.updateMetadata({ content: "", status: "idle" }),
                              },
                          ]
                        : []),
                ];
            },
            Content: BackgroundRemovalContent,
            Panel: BackgroundRemovalPanel,
        },
    ],
});
