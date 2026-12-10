import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Checkbox, Empty, Input, Modal, Select, Spin, Tag } from "antd";
import { ExternalLink, LogIn, Music2, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

type FlowClip = { id: string; title: string; audioUrl: string; duration: number; imageUrl: string; createdAt: string };

type Props = {
    open: boolean;
    onClose: () => void;
    /** 选中的歌曲下载完成后回调，由画布侧建音频节点 */
    onImported: (songs: Array<{ title: string; blob: Blob }>) => Promise<void> | void;
};

const LOCAL_HEADERS = { "X-Canvas-Local": "1" } as const;

function formatDuration(seconds: number) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** 曲目创建时间：能解析就写「12月8日 14:18」，解析不了就原样给出。 */
function formatClipTime(value: string) {
    if (!value) return "";
    const at = Date.parse(value);
    if (!Number.isFinite(at)) return value;
    const date = new Date(at);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function base64ToBlob(base64: string, mimeType: string) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: mimeType || "audio/mpeg" });
}

/**
 * 从 Flow Music 导入自己账号里的歌曲。
 *
 * 官方没有开放 API，所以走"粘贴本机浏览器里的 Bearer token"的方式读自己的曲库：
 * 只读作品列表和可下载的音频，不做生成、不改动对方数据。
 */
export function FlowMusicDialog({ open, onClose, onImported }: Props) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [saved, setSaved] = useState(false);
    /** 已保存但用户主动点了「重新登录」：强制回到粘贴令牌的表单，不丢原有 token，填完覆盖即可。 */
    const [relogin, setRelogin] = useState(false);
    const [token, setToken] = useState("");
    const [clips, setClips] = useState<FlowClip[]>([]);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(false);
    const [importing, setImporting] = useState(false);
    const [error, setError] = useState("");
    // 曲库一多就找不到想要的：加搜索、排序、全选，以及逐首试听
    const [query, setQuery] = useState("");
    const [orderBy, setOrderBy] = useState<"new" | "old" | "long">("new");
    const [playingId, setPlayingId] = useState("");
    const audioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        return () => {
            audioRef.current?.pause();
            audioRef.current = null;
        };
    }, []);

    /** 试听：同一首再点就停；换一首就切过去。音频走服务端代理，避免 CORS。 */
    const togglePlay = (clip: FlowClip) => {
        if (playingId === clip.id) {
            audioRef.current?.pause();
            audioRef.current = null;
            setPlayingId("");
            return;
        }
        audioRef.current?.pause();
        const audio = new Audio(`/local-flow-music/audio?id=${encodeURIComponent(clip.id)}`);
        audio.onended = () => setPlayingId("");
        audio.onerror = () => {
            setPlayingId("");
            setError(t("canvas.flowMusic.playFailed"));
        };
        audioRef.current = audio;
        setPlayingId(clip.id);
        void audio.play().catch(() => {
            setPlayingId("");
            setError(t("canvas.flowMusic.playFailed"));
        });
    };

    /** 过滤 + 排序：搜索按标题模糊匹配，排序默认最新在前（Flow 那边也是按生成时间倒序）。 */
    const visibleClips = useMemo(() => {
        const keyword = query.trim().toLowerCase();
        const filtered = keyword ? clips.filter((clip) => clip.title.toLowerCase().includes(keyword)) : clips;
        const time = (value: string) => {
            const at = Date.parse(value);
            return Number.isFinite(at) ? at : 0;
        };
        return [...filtered].sort((a, b) => {
            if (orderBy === "long") return b.duration - a.duration;
            if (orderBy === "old") return time(a.createdAt) - time(b.createdAt);
            return time(b.createdAt) - time(a.createdAt);
        });
    }, [clips, query, orderBy]);

    const loadStatus = useCallback(async () => {
        try {
            const response = await fetch("/local-flow-music/status", { headers: LOCAL_HEADERS });
            const data = (await response.json()) as { saved?: boolean };
            setSaved(Boolean(data.saved));
            return Boolean(data.saved);
        } catch {
            return false;
        }
    }, []);

    const loadClips = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const response = await fetch("/local-flow-music/clips", { headers: LOCAL_HEADERS });
            const data = (await response.json()) as { clips?: FlowClip[]; error?: string };
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            setClips(data.clips || []);
            setSelected(new Set());
        } catch (err) {
            setClips([]);
            setError(err instanceof Error ? err.message : t("canvas.flowMusic.failed"));
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        if (!open) return;
        setRelogin(false);
        void (async () => {
            const has = await loadStatus();
            if (has) await loadClips();
        })();
    }, [open, loadStatus, loadClips]);

    const saveToken = async () => {
        const value = token.trim();
        if (!value) {
            message.warning(t("canvas.flowMusic.tokenRequired"));
            return;
        }
        setLoading(true);
        setError("");
        try {
            const response = await fetch("/local-flow-music/token", { method: "POST", headers: { ...LOCAL_HEADERS, "Content-Type": "application/json" }, body: JSON.stringify({ token: value }) });
            const data = (await response.json()) as { ok?: boolean; error?: string };
            if (!response.ok || !data.ok) throw new Error(data.error || t("canvas.flowMusic.failed"));
            setSaved(true);
            setRelogin(false);
            setToken("");
            message.success(t("canvas.flowMusic.tokenSaved"));
            await loadClips();
        } catch (err) {
            setError(err instanceof Error ? err.message : t("canvas.flowMusic.failed"));
        } finally {
            setLoading(false);
        }
    };

    const clearToken = async () => {
        try {
            await fetch("/local-flow-music/token", { method: "DELETE", headers: LOCAL_HEADERS });
        } catch {
            /* 清不掉也不影响，下次粘贴会覆盖 */
        }
        setSaved(false);
        setRelogin(false);
        setClips([]);
        setSelected(new Set());
        setError("");
    };

    const toggle = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const doImport = async () => {
        const ids = Array.from(selected);
        if (!ids.length) {
            message.warning(t("canvas.flowMusic.selectRequired"));
            return;
        }
        setImporting(true);
        try {
            const response = await fetch("/local-flow-music/download", { method: "POST", headers: { ...LOCAL_HEADERS, "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
            const data = (await response.json()) as { results?: Array<{ id: string; title: string; ok: boolean; base64?: string; mimeType?: string; error?: string }>; error?: string };
            if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
            const ok = (data.results || []).filter((item) => item.ok && item.base64);
            const failed = (data.results || []).filter((item) => !item.ok);
            if (!ok.length) throw new Error(failed[0]?.error || t("canvas.flowMusic.failed"));
            await onImported(ok.map((item) => ({ title: item.title, blob: base64ToBlob(item.base64 as string, item.mimeType || "audio/mpeg") })));
            if (failed.length) message.warning(t("canvas.flowMusic.partialFailed", { count: failed.length }));
            else message.success(t("canvas.flowMusic.imported", { count: ok.length }));
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : t("canvas.flowMusic.failed"));
        } finally {
            setImporting(false);
        }
    };

    const showLogin = !saved || relogin;

    return (
        <Modal
            title={t("canvas.flowMusic.title")}
            open={open}
            onCancel={onClose}
            width={760}
            destroyOnHidden
            footer={
                showLogin
                    ? [
                          <Button key="cancel" onClick={() => (relogin ? setRelogin(false) : onClose())}>
                              {relogin ? t("canvas.flowMusic.backToList") : t("common.cancel")}
                          </Button>,
                          <Button key="save" type="primary" loading={loading} onClick={() => void saveToken()}>
                              {t("canvas.flowMusic.saveToken")}
                          </Button>,
                      ]
                    : [
                          <Button key="relogin" icon={<LogIn className="size-4" />} onClick={() => setRelogin(true)}>
                              {t("canvas.flowMusic.relogin")}
                          </Button>,
                          <Button key="refresh" icon={<RefreshCw className="size-4" />} onClick={() => void loadClips()} loading={loading}>
                              {t("canvas.flowMusic.refresh")}
                          </Button>,
                          <Button key="clear" icon={<Trash2 className="size-4" />} onClick={() => void clearToken()}>
                              {t("canvas.flowMusic.clearToken")}
                          </Button>,
                          <Button key="import" type="primary" disabled={!selected.size} loading={importing} onClick={() => void doImport()}>
                              {t("canvas.flowMusic.importSelected", { count: selected.size })}
                          </Button>,
                      ]
            }
        >
            {showLogin ? (
                <div className="space-y-3">
                    {relogin && error ? <p className="rounded-md bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">{error}</p> : null}
                    <ol className="list-decimal space-y-1 pl-5 text-xs leading-6 text-stone-600 dark:text-stone-400">
                        <li>{t("canvas.flowMusic.step1")}</li>
                        <li>{t("canvas.flowMusic.step2")}</li>
                        <li>{t("canvas.flowMusic.step3")}</li>
                    </ol>
                    <Button type="link" size="small" className="!px-0" icon={<ExternalLink className="size-3.5" />} onClick={() => window.open("https://www.flowmusic.app/", "_blank", "noopener,noreferrer")}>
                        {t("canvas.flowMusic.openSite")}
                    </Button>
                    <Input.TextArea rows={5} value={token} onChange={(event) => setToken(event.target.value)} placeholder={t("canvas.flowMusic.tokenPlaceholder")} className="font-mono text-xs" />
                    <p className="text-[11px] leading-5 text-stone-500 dark:text-stone-500">{t("canvas.flowMusic.privacyHint")}</p>
                </div>
            ) : (
                <div className="space-y-3">
                    {loading ? (
                        <div className="flex h-56 items-center justify-center">
                            <Spin />
                        </div>
                    ) : clips.length ? (
                        <div className="space-y-2">
                            {/* 曲库工具栏：搜索 + 排序 + 全选。曲目一多，没有这些只能从头翻。 */}
                            <div className="flex flex-wrap items-center gap-2">
                                <Input
                                    size="small"
                                    allowClear
                                    value={query}
                                    onChange={(event) => setQuery(event.target.value)}
                                    placeholder={t("canvas.flowMusic.searchPlaceholder")}
                                    className="max-w-[220px]"
                                />
                                <Select
                                    size="small"
                                    value={orderBy}
                                    style={{ width: 108 }}
                                    onChange={(value) => setOrderBy(value)}
                                    options={[
                                        { value: "new", label: t("canvas.flowMusic.orderNew") },
                                        { value: "old", label: t("canvas.flowMusic.orderOld") },
                                        { value: "long", label: t("canvas.flowMusic.orderLong") },
                                    ]}
                                />
                                <span className="text-xs opacity-55">
                                    {t("canvas.flowMusic.detailCount", { total: clips.length, shown: visibleClips.length })}
                                </span>
                                <div className="ml-auto flex items-center gap-2">
                                    <Button
                                        size="small"
                                        type="link"
                                        onClick={() => setSelected(new Set(visibleClips.map((clip) => clip.id)))}
                                    >
                                        {t("canvas.flowMusic.selectAll")}
                                    </Button>
                                    <Button size="small" type="link" onClick={() => setSelected(new Set())}>
                                        {t("canvas.flowMusic.selectNone")}
                                    </Button>
                                </div>
                            </div>
                            <div className="max-h-[420px] space-y-1.5 overflow-y-auto pr-1">
                                {visibleClips.length ? (
                                    visibleClips.map((clip) => (
                                        <label
                                            key={clip.id}
                                            className="flex cursor-pointer items-center gap-3 rounded-lg border border-stone-200 px-3 py-2 transition hover:border-stone-400 dark:border-stone-700 dark:hover:border-stone-500"
                                        >
                                            <Checkbox checked={selected.has(clip.id)} onChange={() => toggle(clip.id)} />
                                            {clip.imageUrl ? <img src={clip.imageUrl} alt={clip.title} className="size-10 shrink-0 rounded object-cover" loading="lazy" decoding="async" /> : <Music2 className="size-5 shrink-0 text-stone-400" />}
                                            <div className="min-w-0 flex-1">
                                                <div className="line-clamp-1 text-xs text-stone-800 dark:text-stone-200">{clip.title}</div>
                                                {clip.createdAt ? (
                                                    <div className="mt-0.5 text-[10px] text-stone-500 dark:text-stone-400">{formatClipTime(clip.createdAt)}</div>
                                                ) : null}
                                            </div>
                                            {clip.duration ? <Tag className="m-0 shrink-0 text-[10px]">{formatDuration(clip.duration)}</Tag> : null}
                                            <Button
                                                size="small"
                                                type="text"
                                                className="shrink-0"
                                                aria-label={playingId === clip.id ? t("canvas.flowMusic.pause") : t("canvas.flowMusic.play")}
                                                onClick={(event) => {
                                                    // label 包着 checkbox，点按钮不能顺带勾选
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    togglePlay(clip);
                                                }}
                                                icon={playingId === clip.id ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                                            />
                                        </label>
                                    ))
                                ) : (
                                    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("canvas.flowMusic.noMatch")} className="!my-6" />
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-3 py-6">
                            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={error || t("canvas.flowMusic.empty")} className="!my-0" />
                            {error ? (
                                <Button type="primary" icon={<LogIn className="size-4" />} onClick={() => setRelogin(true)}>
                                    {t("canvas.flowMusic.relogin")}
                                </Button>
                            ) : null}
                        </div>
                    )}
                </div>
            )}
            {error && saved && !showLogin ? <p className="mt-2 text-xs text-red-500">{error}</p> : null}
        </Modal>
    );
}
