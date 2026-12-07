// 音频波形节点:读取上游音频(或上传本地音频),用 WebAudio 解码后绘制波形。
// 可点击进度条试听(选中/交互态),工具栏可导出波形图 PNG。纯前端,零外部依赖。
import { definePlugin, useEffect, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeContext } from "@infinite-canvas/plugin-sdk";

// 从上游音频节点取可播放 URL(audio 节点 resource 输出 metadata.content)
function pickAudioSource(ctx: CanvasNodeContext): string {
    const own = ctx.node.metadata?.sourceAudio;
    if (typeof own === "string" && own) return own;
    for (const node of ctx.getUpstream()) {
        const content = node.metadata?.content;
        if (typeof content === "string" && content && (node.type === "audio" || node.metadata?.generateAudio !== undefined)) return content;
    }
    // 兜底:任意上游有 content 的节点
    const anyUp = ctx.getUpstream().find((n) => typeof n.metadata?.content === "string" && Boolean(n.metadata?.content));
    return (anyUp?.metadata?.content as string) || "";
}

// 把音频解码为峰值包络(按像素采样),一次算好缓存住
type WaveData = { peaks: Float32Array; durationMs: number };

async function decodeWave(url: string): Promise<WaveData> {
    const res = await fetch(url);
    const buf = await res.arrayBuffer();
    const Ctx: typeof AudioContext = (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
    const ac = new Ctx();
    const audio = await ac.decodeAudioData(buf.slice(0));
    const channel = audio.getChannelData(0);
    // 降到 ~2000 个采样点做包络,足以绘制平滑波形,内存友好
    const buckets = 2000;
    const step = Math.max(1, Math.floor(channel.length / buckets));
    const peaks = new Float32Array(buckets);
    for (let i = 0; i < buckets; i++) {
        let max = 0;
        const start = i * step;
        const end = Math.min(channel.length, start + step);
        for (let j = start; j < end; j++) {
            const v = Math.abs(channel[j]);
            if (v > max) max = v;
        }
        peaks[i] = max;
    }
    void ac.close();
    return { peaks, durationMs: Math.round(audio.duration * 1000) };
}

// 把波形绘制到 canvas(自适应高低)
function drawWave(canvas: HTMLCanvasElement, peaks: Float32Array | null, accent: string, bg: string, progress = 1) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || canvas.width;
    const cssH = canvas.clientHeight || canvas.height;
    canvas.width = Math.max(1, Math.floor(cssW * dpr));
    canvas.height = Math.max(1, Math.floor(cssH * dpr));
    const c = canvas.getContext("2d");
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = bg;
    c.fillRect(0, 0, cssW, cssH);
    if (!peaks || peaks.length === 0) return;
    const mid = cssH / 2;
    const barW = Math.max(1, cssW / peaks.length);
    for (let i = 0; i < peaks.length; i++) {
        const x = (i / peaks.length) * cssW;
        const amp = peaks[i] * (cssH * 0.44);
        c.fillStyle = i / peaks.length <= progress ? accent : "rgba(148,163,184,.45)";
        c.fillRect(x, mid - amp, Math.max(0.7, barW - 0.6), amp * 2);
    }
}

function exportWave(ctx: CanvasNodeContext) {
    const peaks = ctx.node.metadata?.wavePeaks;
    // 从持久化的包络重绘一张高清 PNG(不依赖现场 canvas 尺寸)
    const arr = Array.isArray(peaks) ? Float32Array.from(peaks as number[]) : null;
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 300;
    // drawWave 用 clientWidth,离屏 canvas 无布局,临时给尺寸属性
    canvas.style.width = "1200px";
    canvas.style.height = "300px";
    drawWave(canvas, arr, "#22c55e", "#0b1220", 1);
    const a = document.createElement("a");
    a.download = `waveform-${Date.now()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
}

function AudioWaveContent({ ctx }: CanvasNodeContentProps) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const audioRef = useRef<HTMLAudioElement>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const [peaks, setPeaks] = useState<Float32Array | null>(null);
    const [progress, setProgress] = useState(0);
    const [playing, setPlaying] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const src = pickAudioSource(ctx);

    const t = ctx.theme;
    const accent = "#22c55e";
    const bg = t.node.fill;

    // 解码:优先用已持久化的包络(快),否则现场解码
    useEffect(() => {
        let alive = true;
        if (!src) {
            setPeaks(null);
            return;
        }
        const stored = ctx.node.metadata?.wavePeaks;
        if (Array.isArray(stored) && stored.length) {
            setPeaks(Float32Array.from(stored as number[]));
            return;
        }
        setErr(null);
        decodeWave(src)
            .then((data) => {
                if (!alive) return;
                setPeaks(data.peaks);
                // 包络四舍五入后持久化,方便导出与下次免解码
                ctx.updateMetadata({
                    wavePeaks: Array.from(data.peaks, (v) => Math.round(v * 1000) / 1000),
                    durationMs: data.durationMs,
                });
            })
            .catch(() => alive && setErr("音频解码失败(可能跨域或格式不支持)"));
        return () => {
            alive = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [src]);

    // 重绘
    useEffect(() => {
        const canvas = canvasRef.current;
        if (canvas) drawWave(canvas, peaks, accent, bg, progress);
    }, [peaks, progress, bg]);

    const onPick = (file: File | undefined) => {
        if (!file) return;
        const url = URL.createObjectURL(file);
        ctx.updateMetadata({ sourceAudio: url, wavePeaks: undefined, durationMs: undefined });
    };

    const togglePlay = (e: React.PointerEvent | React.MouseEvent) => {
        e.stopPropagation();
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.paused) {
            void audio.play();
        } else {
            audio.pause();
        }
    };

    const duration = (ctx.node.metadata?.durationMs as number | undefined) || 0;
    const fmt = (ms: number) => {
        const s = Math.floor(ms / 1000);
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };

    if (!src) {
        return (
            <div style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 16, boxSizing: "border-box", background: bg, borderRadius: 16, color: t.node.placeholder, fontSize: 12 }}>
                <span style={{ fontSize: 30 }}>🎵</span>
                <span style={{ textAlign: "center" }}>连接一个上游音频节点,或上传本地音频</span>
                <input ref={fileRef} type="file" accept="audio/*" style={{ display: "none" }} onChange={(e) => onPick(e.target.files?.[0])} />
                <button type="button" data-canvas-no-zoom onMouseDown={(e) => e.stopPropagation()} onClick={() => fileRef.current?.click()} style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer", borderRadius: 999, padding: "8px 16px", fontSize: 13, fontWeight: 600, border: `1px solid ${t.node.stroke}`, background: t.node.panel, color: t.node.text }}>
                    🎧 上传音频
                </button>
            </div>
        );
    }

    return (
        <div data-canvas-no-zoom style={{ position: "relative", height: "100%", width: "100%", display: "flex", flexDirection: "column", gap: 6, padding: 10, boxSizing: "border-box", background: bg, borderRadius: 16 }}>
            <canvas ref={canvasRef} style={{ flex: 1, width: "100%", borderRadius: 8, minHeight: 0 }} />
            <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: t.node.muted }}>
                <button type="button" onPointerDown={togglePlay} onClick={togglePlay} style={{ border: "none", background: accent, color: "#04121f", width: 28, height: 28, borderRadius: "50%", cursor: "pointer", fontSize: 13, flex: "0 0 auto" }}>
                    {playing ? "⏸" : "▶"}
                </button>
                <span style={{ fontVariantNumeric: "tabular-nums" }}>
                    {fmt(duration * progress)} / {fmt(duration)}
                </span>
                {err ? <span style={{ color: "#ef4444", marginLeft: "auto" }}>{err}</span> : null}
            </div>
            <audio
                ref={audioRef}
                src={src}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onEnded={() => {
                    setPlaying(false);
                    setProgress(0);
                }}
                onTimeUpdate={(e) => {
                    const a = e.currentTarget;
                    if (a.duration > 0) setProgress(a.currentTime / a.duration);
                }}
                style={{ display: "none" }}
            />
        </div>
    );
}

export default definePlugin({
    id: "audio-wave",
    name: "音频波形节点",
    version: "1.0.0",
    description: "可视化上游音频波形,可试听并导出波形图",
    nodes: [
        {
            type: "audio-wave:wave",
            title: "音频波形",
            icon: "🎵",
            description: "音频波形可视化",
            defaultSize: { width: 420, height: 200 },
            defaultMetadata: {},
            minimapColor: "#22c55e",
            hidePanel: true,
            // 内容里有播放/上传交互:默认移动态,切到交互态才能点击播放
            interactionToggle: true,
            // 透传上游音频,作为资源继续向下游输出
            resource: (node) => {
                const content = node.metadata?.content;
                if (typeof content === "string" && content) return { kind: "audio", url: content };
                return null;
            },
            toolbar: (ctx) => [
                {
                    id: "wave-export",
                    title: "导出波形 PNG",
                    label: "导出",
                    icon: "⬇️",
                    onClick: () => exportWave(ctx),
                },
            ],
            Content: AudioWaveContent,
        },
    ],
});
