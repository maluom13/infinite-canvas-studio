import { Button, Input, InputNumber, Segmented, Select, Switch, Tag } from "antd";
import { useRef } from "react";

import type { MusicAnalysisData, MusicVideoMode } from "@/lib/canvas/music-video";

type AudioNodeOption = {
    id: string;
    title: string;
};

type MusicVideoPanelProps = {
    mvMode: MusicVideoMode;
    onMvModeChange: (mode: MusicVideoMode) => void;
    trackName: string;
    trackNodeId: string;
    audioNodes: AudioNodeOption[];
    analyzing: boolean;
    analysis: MusicAnalysisData | null;
    startOffsetSec: number;
    customLyrics: string;
    burnLyrics: boolean;
    generateKeyframes: boolean;
    onSelectLocalFile: (file: File) => void;
    onSelectAudioNode: (nodeId: string) => void;
    onOpenBgmLibrary: () => void;
    onReanalyze: (offsetSec?: number) => void;
    onStartOffsetChange: (sec: number) => void;
    onCustomLyricsChange: (text: string) => void;
    onBurnLyricsChange: (checked: boolean) => void;
    onGenerateKeyframesChange: (checked: boolean) => void;
};

const fmtTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
};

export function MusicVideoPanel(props: MusicVideoPanelProps) {
    const {
        mvMode,
        onMvModeChange,
        trackName,
        trackNodeId,
        audioNodes,
        analyzing,
        analysis,
        startOffsetSec,
        customLyrics,
        burnLyrics,
        generateKeyframes,
        onSelectLocalFile,
        onSelectAudioNode,
        onOpenBgmLibrary,
        onReanalyze,
        onStartOffsetChange,
        onCustomLyricsChange,
        onBurnLyricsChange,
        onGenerateKeyframesChange,
    } = props;
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const activeStart = analysis?.segments[0]?.startSec ?? startOffsetSec;
    const activeEnd = analysis?.segments[analysis.segments.length - 1]?.endSec ?? activeStart;

    return (
        <div className="space-y-2.5 rounded-lg border border-blue-500/30 bg-blue-500/[0.04] p-3">
            <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.flac,.ogg,.aac,.mp4,.mov"
                className="hidden"
                onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onSelectLocalFile(f);
                    e.target.value = "";
                }}
            />

            {/* 顶部：MV 风格切换 */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                    <span>🎵 音乐驱动 MV 模式</span>
                    <span className="font-normal text-stone-500">（主歌时间轴母版 · 强拍自动切镜）</span>
                </div>
                <Segmented
                    size="small"
                    value={mvMode}
                    onChange={(val) => onMvModeChange(val as MusicVideoMode)}
                    options={[
                        { label: "剧情 MV（锁主角）", value: "story" },
                        { label: "卡点混剪（更快）", value: "montage" },
                    ]}
                />
            </div>

            {/* 音源选择：本地上传 / 画布节点 / 内置免费音乐库 */}
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" type={trackName && !trackNodeId ? "primary" : "default"} onClick={() => fileInputRef.current?.click()}>
                    上传本地音乐/视频
                </Button>
                <Select
                    size="small"
                    className="min-w-[180px] flex-1"
                    allowClear
                    placeholder="或选画布已有音频节点"
                    value={trackNodeId || undefined}
                    onChange={(v) => onSelectAudioNode(v || "")}
                    options={audioNodes.map((n) => ({ value: n.id, label: n.title || "音频节点" }))}
                />
                <Button size="small" onClick={onOpenBgmLibrary}>
                    内置免费音乐库
                </Button>
            </div>

            <div className="flex items-center justify-between text-xs">
                <span className="text-stone-500">先出每段首帧关键图 → 再图生视频（画布可先看构图，画面更稳）</span>
                <Switch size="small" checked={generateKeyframes} onChange={onGenerateKeyframesChange} />
            </div>

            {/* 已选歌曲与分析状态 */}
            {trackName ? (
                <div className="space-y-2 rounded-md border border-stone-200/70 bg-white/60 p-2.5 dark:border-white/10 dark:bg-black/20">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 text-xs">
                            <span className="truncate font-medium text-stone-800 dark:text-stone-100">🎧 {trackName}</span>
                            {analysis ? (
                                <>
                                    <Tag color="blue" className="m-0 text-[11px]">{analysis.bpm || "--"} BPM</Tag>
                                    <Tag className="m-0 text-[11px]">{fmtTime(analysis.durationSec)}</Tag>
                                    <Tag color={analysis.hasLyrics || customLyrics.trim() ? "purple" : "cyan"} className="m-0 text-[11px]">
                                        {analysis.hasLyrics || customLyrics.trim() ? "歌词叙事 + 卡点" : "纯音乐节拍卡点"}
                                    </Tag>
                                </>
                            ) : null}
                        </div>
                        <Button size="small" loading={analyzing} onClick={() => onReanalyze(startOffsetSec)}>
                            {analysis ? "重新分析" : "分析节拍与歌词"}
                        </Button>
                    </div>

                    {analysis ? (
                        <>
                            {/* 48 柱能量波形条（高亮标出当前截取 MV 区间） */}
                            <div className="flex h-10 items-end gap-[2px] rounded bg-stone-900/5 px-1.5 py-1 dark:bg-white/5" title="音频能量曲线（蓝色高亮为当前截取的 MV 区间）">
                                {analysis.energyBins.map((val, idx) => {
                                    const binTime = ((idx + 0.5) / Math.max(1, analysis.energyBins.length)) * analysis.durationSec;
                                    const inRange = binTime >= activeStart && binTime <= activeEnd;
                                    const heightPct = Math.max(12, Math.round(val * 100));
                                    return (
                                        <div
                                            key={idx}
                                            className={`flex-1 rounded-t-sm transition-all ${
                                                inRange
                                                    ? val >= 0.72
                                                        ? "bg-amber-400"
                                                        : "bg-blue-500"
                                                    : "bg-stone-400/35 dark:bg-white/20"
                                            }`}
                                            style={{ height: `${heightPct}%` }}
                                        />
                                    );
                                })}
                            </div>

                            {/* 截取起点快捷切换：从头 / 自动高潮段 / 手动微调 */}
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-stone-500">截取起点</span>
                                    <Button
                                        size="small"
                                        type={startOffsetSec === 0 ? "primary" : "default"}
                                        onClick={() => {
                                            onStartOffsetChange(0);
                                            onReanalyze(0);
                                        }}
                                    >
                                        从头 (0s)
                                    </Button>
                                    {analysis.highlightStartSec > 1 ? (
                                        <Button
                                            size="small"
                                            type={Math.abs(startOffsetSec - analysis.highlightStartSec) < 0.5 ? "primary" : "default"}
                                            onClick={() => {
                                                onStartOffsetChange(analysis.highlightStartSec);
                                                onReanalyze(analysis.highlightStartSec);
                                            }}
                                        >
                                            🔥 高潮段 ({analysis.highlightStartSec.toFixed(0)}s)
                                        </Button>
                                    ) : null}
                                    <InputNumber
                                        size="small"
                                        min={0}
                                        max={Math.max(0, Math.floor(analysis.durationSec - 3))}
                                        step={1}
                                        value={startOffsetSec}
                                        onChange={(v) => onStartOffsetChange(Math.max(0, Number(v) || 0))}
                                        onBlur={() => onReanalyze(startOffsetSec)}
                                        style={{ width: 72 }}
                                        suffix="s"
                                    />
                                </div>
                                <span className="text-[11px] text-stone-400">
                                    已锁定 {analysis.segments.length} 段卡点（{activeStart.toFixed(1)}s ~ {activeEnd.toFixed(1)}s）
                                </span>
                            </div>

                            {/* 卡点分段预览条 */}
                            <div className="max-h-24 space-y-1 overflow-y-auto rounded bg-stone-900/[0.03] p-1.5 text-[11px] dark:bg-white/[0.03]">
                                {analysis.segments.map((seg) => (
                                    <div key={seg.index} className="flex items-center gap-1.5 text-stone-600 dark:text-stone-300">
                                        <span className="shrink-0 font-mono text-stone-400">
                                            #{seg.index + 1} [{seg.startSec.toFixed(1)}-{seg.endSec.toFixed(1)}s]
                                        </span>
                                        <Tag
                                            color={seg.section === "chorus" ? "gold" : seg.section === "build" ? "blue" : "default"}
                                            className="m-0 shrink-0 text-[10px] leading-4"
                                        >
                                            {seg.sectionLabel}
                                        </Tag>
                                        <span className="truncate text-stone-500 dark:text-stone-400">
                                            {seg.lyric ? `「${seg.lyric}」` : `${seg.beatCount} 拍 · 能量 ${Math.round(seg.energy * 100)}%`}
                                        </span>
                                    </div>
                                ))}
                            </div>

                            {/* 歌词微调 / 粘贴 + 歌词字幕开关 */}
                            <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                    <span className="text-stone-500">歌词文本（可选 · 粘贴后每行自动按节拍对齐各段）</span>
                                    <div className="flex items-center gap-1.5">
                                        <span className="text-[11px] text-stone-500">烧录歌词字幕</span>
                                        <Switch size="small" checked={burnLyrics} onChange={onBurnLyricsChange} />
                                    </div>
                                </div>
                                <Input.TextArea
                                    rows={2}
                                    value={customLyrics}
                                    onChange={(e) => onCustomLyricsChange(e.target.value)}
                                    placeholder={
                                        analysis.hasLyrics
                                            ? "已自动识别歌曲歌词，可直接微调或粘贴完整歌词（每行一句）"
                                            : "纯音乐可留空（自动走节拍卡点）；若有歌词可直接粘贴到这里，每行一句自动对齐各段"
                                    }
                                />
                            </div>
                        </>
                    ) : (
                        <div className="text-xs text-stone-400">
                            {analyzing ? "正在离线分析 BPM、强拍位置、能量曲线与人声歌词…" : "点击「分析节拍与歌词」提取卡点总谱"}
                        </div>
                    )}
                </div>
            ) : (
                <div className="rounded-md border border-dashed border-stone-300/70 px-3 py-2 text-xs text-stone-500 dark:border-white/15">
                    先上传一首本地歌曲（MP3/WAV）、选画布音频节点，或点「内置免费音乐库」挑一首配乐，即可自动识别 BPM、高潮段与歌词生成 MV。
                </div>
            )}
        </div>
    );
}
