import { useCallback, useEffect, useState } from "react";
import { App, Button, Empty, Input, Modal, Segmented, Spin, Tag } from "antd";
import { Download, Music2, Plus, Search } from "lucide-react";

export type FreeBgmTrack = {
    id: string;
    title: string;
    creator: string;
    durationMs: number;
    license: string;
    source: string;
    audioUrl: string;
    proxyUrl: string;
};

const PRESETS = [
    { label: "悬疑谍战", query: "悬疑", category: "music" as const },
    { label: "古风权谋", query: "古风", category: "music" as const },
    { label: "科幻太空", query: "科幻", category: "music" as const },
    { label: "动作燃向", query: "动作", category: "music" as const },
    { label: "都市治愈", query: "治愈", category: "music" as const },
    { label: "紧张反转", query: "反转", category: "music" as const },
    { label: "爵士咖啡", query: "咖啡馆", category: "music" as const },
    { label: "雨夜环境音", query: "雨夜", category: "sound_effect" as const },
];

function formatDuration(ms: number) {
    if (!ms || !Number.isFinite(ms)) return "--:--";
    const total = Math.round(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
}

export function FreeBgmDialog({
    open,
    onClose,
    onImportTrack,
}: {
    open: boolean;
    onClose: () => void;
    onImportTrack: (track: FreeBgmTrack, blob: Blob) => Promise<void>;
}) {
    const { message } = App.useApp();
    const [query, setQuery] = useState("悬疑");
    const [category, setCategory] = useState<"music" | "sound_effect">("music");
    const [loading, setLoading] = useState(false);
    const [importingId, setImportingId] = useState<string | null>(null);
    const [items, setItems] = useState<FreeBgmTrack[]>([]);
    const [searchedOnce, setSearchedOnce] = useState(false);

    const runSearch = useCallback(async (q: string, cat: "music" | "sound_effect") => {
        setLoading(true);
        try {
            const params = new URLSearchParams({ q: q.trim() || "cinematic", category: cat });
            const res = await fetch(`/local-bgm/search?${params.toString()}`);
            const data = (await res.json()) as { items?: FreeBgmTrack[]; error?: string };
            if (!res.ok) throw new Error(data.error || "搜索失败");
            setItems(data.items || []);
            setSearchedOnce(true);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "配乐检索失败");
        } finally {
            setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        if (open && !searchedOnce) {
            void runSearch(query, category);
        }
    }, [open, searchedOnce, query, category, runSearch]);

    const handleImport = async (track: FreeBgmTrack) => {
        setImportingId(track.id);
        try {
            const res = await fetch(track.proxyUrl);
            if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`);
            const blob = await res.blob();
            await onImportTrack(track, blob);
            message.success(`已导入配乐：${track.title}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "导入配乐失败");
        } finally {
            setImportingId(null);
        }
    };

    const handleDownloadFile = (track: FreeBgmTrack) => {
        const link = document.createElement("a");
        link.href = track.proxyUrl;
        link.download = `${track.title.replace(/[\\/:*?"<>|]/g, "_").slice(0, 48) || "bgm"}.mp3`;
        document.body.appendChild(link);
        link.click();
        link.remove();
    };

    return (
        <Modal
            open={open}
            onCancel={onClose}
            footer={null}
            width={720}
            centered
            destroyOnHidden
            title={
                <span className="inline-flex items-center gap-2">
                    <Music2 className="size-4 text-blue-500" />
                    免费配乐与音效库（免登录 · 可试听下载 · 一键入画布）
                </span>
            }
        >
            <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        onPressEnter={() => void runSearch(query, category)}
                        placeholder="输入中文或英文风格词：悬疑、古风、科幻、雨夜、piano、cyberpunk…"
                        prefix={<Search className="size-4 opacity-50" />}
                        className="min-w-[240px] flex-1"
                        allowClear
                    />
                    <Segmented
                        value={category}
                        onChange={(value) => {
                            const next = value as "music" | "sound_effect";
                            setCategory(next);
                            void runSearch(query, next);
                        }}
                        options={[
                            { value: "music", label: "电影配乐" },
                            { value: "sound_effect", label: "环境音效" },
                        ]}
                    />
                    <Button type="primary" loading={loading} onClick={() => void runSearch(query, category)}>
                        搜索
                    </Button>
                </div>

                <div className="flex flex-wrap gap-1.5">
                    {PRESETS.map((preset) => (
                        <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                                setQuery(preset.query);
                                setCategory(preset.category);
                                void runSearch(preset.query, preset.category);
                            }}
                            className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-0.5 text-xs text-stone-700 transition hover:border-blue-400 hover:text-blue-600 dark:border-white/15 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:border-blue-400 dark:hover:text-blue-300"
                        >
                            {preset.label}
                        </button>
                    ))}
                </div>

                <div className="max-h-[54vh] space-y-2 overflow-y-auto pr-1">
                    {loading ? (
                        <div className="flex h-40 flex-col items-center justify-center gap-2 text-xs opacity-65">
                            <Spin />
                            <span>正在检索免费可下载配乐…</span>
                        </div>
                    ) : !items.length ? (
                        <Empty description="没搜到匹配音频，换个关键词试试" className="my-10" />
                    ) : (
                        items.map((track) => (
                            <div
                                key={track.id}
                                className="rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 dark:border-white/10 dark:bg-white/[0.04]"
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-medium">{track.title}</div>
                                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] opacity-70">
                                            <span>{track.creator}</span>
                                            <span>·</span>
                                            <span className="font-mono tabular-nums">{formatDuration(track.durationMs)}</span>
                                            <Tag className="m-0 text-[10px] leading-4">{track.license}</Tag>
                                            <Tag className="m-0 text-[10px] leading-4">{track.source}</Tag>
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <Button
                                            size="small"
                                            icon={<Download className="size-3.5" />}
                                            onClick={() => handleDownloadFile(track)}
                                            title="下载到本地 MP3"
                                        >
                                            下载
                                        </Button>
                                        <Button
                                            size="small"
                                            type="primary"
                                            loading={importingId === track.id}
                                            icon={<Plus className="size-3.5" />}
                                            onClick={() => void handleImport(track)}
                                        >
                                            导入画布
                                        </Button>
                                    </div>
                                </div>
                                <audio
                                    controls
                                    preload="none"
                                    src={track.proxyUrl}
                                    className="mt-2 h-8 w-full"
                                />
                            </div>
                        ))
                    )}
                </div>
            </div>
        </Modal>
    );
}
