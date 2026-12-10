import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Modal, Select, Tag, message } from "antd";
import { ArrowLeft, ArrowRight, Check, FolderUp, Image as ImageIcon, Trash2, X } from "lucide-react";

import { resolveImageUrl } from "@/services/image-storage";
import type { CanvasNodeData } from "@/types/canvas";

export type PromoFilmItem = {
    id: string;
    source: "canvas" | "file";
    title: string;
    nodeId?: string;
    storageKey?: string;
    contentUrl?: string;
    file?: File;
    previewUrl?: string;
};

export type MediaPickerMode = "promo" | "poster" | "cardset";

export type MediaPickerResult = {
    items: PromoFilmItem[];
    title?: string;
    subtitle?: string;
};

type Props = {
    open: boolean;
    mode?: MediaPickerMode;
    canvasImages: CanvasNodeData[];
    canvasTexts?: CanvasNodeData[];
    initialSelectedNodeIds: string[];
    initialTitle?: string;
    initialSubtitle?: string;
    initialLines?: string[];
    onClose: () => void;
    onConfirm: (result: MediaPickerResult) => void;
};

const MODE_META: Record<MediaPickerMode, { heading: string; min: number; max: number; okText: string; readyHint: (count: number) => string; titleMax: number }> = {
    promo: {
        heading: "制作 15 秒片",
        min: 6,
        max: 12,
        okText: "开始生成 15 秒片",
        readyHint: (count) => `已就绪，将按当前顺序渲染 ${count} 张图（1080p60 卡片片）`,
        titleMax: 12,
    },
    poster: {
        heading: "制作 3:4 封面（4 套版式）",
        min: 1,
        max: 1,
        okText: "开始生成 4 套封面",
        readyHint: () => "已就绪，将一次生成 4 套 3:4 封面（斜卡 / 侧栏 / 压色 / 胶带）",
        titleMax: 18,
    },
    cardset: {
        heading: "制作 3:4 图文卡组",
        min: 2,
        max: 9,
        okText: "开始生成图文卡组",
        readyHint: (count) => `已就绪，将按顺序排版 ${count} 张 1080×1440 图文卡（首张封面、末张收尾）`,
        titleMax: 40,
    },
};

function cleanCardTitle(raw: string | undefined, fallback: string, maxLen: number): string {
    const trimmed = (raw || "").trim();
    if (!trimmed || /^(图片|图像|画布图片|生成图片|image)$/i.test(trimmed)) {
        return fallback;
    }
    return trimmed.slice(0, maxLen);
}

function fileBaseName(name: string, fallback: string, maxLen: number): string {
    const stripped = name.replace(/\.[^.]+$/, "").trim();
    return stripped ? stripped.slice(0, maxLen) : fallback;
}

export function PromoFilmDialog({
    open,
    mode = "promo",
    canvasImages,
    canvasTexts = [],
    initialSelectedNodeIds,
    initialTitle = "",
    initialSubtitle = "",
    initialLines = [],
    onClose,
    onConfirm,
}: Props) {
    const meta = MODE_META[mode];
    const [items, setItems] = useState<PromoFilmItem[]>([]);
    const [posterTitle, setPosterTitle] = useState("");
    const [posterSubtitle, setPosterSubtitle] = useState("");
    const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
    const [dragOver, setDragOver] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const objectUrlsRef = useRef<string[]>([]);

    const revokeAllObjectUrls = () => {
        for (const url of objectUrlsRef.current) {
            URL.revokeObjectURL(url);
        }
        objectUrlsRef.current = [];
    };

    // 打开弹窗时用画布当前选中的图片节点预填列表
    useEffect(() => {
        if (!open) {
            revokeAllObjectUrls();
            return;
        }
        const selectedSet = new Set(initialSelectedNodeIds);
        const initial: PromoFilmItem[] = canvasImages
            .filter((node) => selectedSet.has(node.id))
            .slice(0, meta.max)
            .map((node, index) => ({
                id: `canvas:${node.id}`,
                source: "canvas",
                nodeId: node.id,
                title: (mode === "cardset" && initialLines[index])
                    ? initialLines[index].slice(0, meta.titleMax)
                    : cleanCardTitle(node.title, mode === "cardset" ? "" : `画面 ${index + 1}`, meta.titleMax),
                storageKey: node.metadata?.storageKey,
                contentUrl: node.metadata?.content,
            }));
        setItems(initial);
        setPosterTitle(initialTitle);
        setPosterSubtitle(initialSubtitle);
    }, [open, mode, meta.max, meta.titleMax, canvasImages, initialSelectedNodeIds, initialTitle, initialSubtitle, initialLines]);

    useEffect(() => () => revokeAllObjectUrls(), []);

    // 解析画布图片节点的真实缩略图（支持 IndexedDB storageKey）
    useEffect(() => {
        if (!open || canvasImages.length === 0) return;
        let cancelled = false;
        void (async () => {
            const entries = await Promise.all(
                canvasImages.map(async (node) => {
                    const url = await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content || "");
                    return [node.id, url] as const;
                }),
            );
            if (cancelled) return;
            const next: Record<string, string> = {};
            for (const [id, url] of entries) {
                if (url) next[id] = url;
            }
            setResolvedUrls(next);
        })();
        return () => {
            cancelled = true;
        };
    }, [open, canvasImages]);

    const selectedNodeIndexMap = useMemo(() => {
        const map = new Map<string, number>();
        items.forEach((item, index) => {
            if (item.source === "canvas" && item.nodeId) {
                map.set(item.nodeId, index + 1);
            }
        });
        return map;
    }, [items]);

    const appendFiles = (fileList: FileList | File[]) => {
        const imageFiles = Array.from(fileList).filter((file) => file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name));
        if (imageFiles.length === 0) {
            message.warning("请选择图片文件（PNG / JPG / WebP 等）");
            return;
        }
        setItems((prev) => {
            if (meta.max === 1) {
                const file = imageFiles[0];
                const previewUrl = URL.createObjectURL(file);
                objectUrlsRef.current.push(previewUrl);
                return [
                    {
                        id: `file:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                        source: "file",
                        file,
                        previewUrl,
                        title: fileBaseName(file.name, "封面底图", meta.titleMax),
                    },
                ];
            }
            const room = meta.max - prev.length;
            if (room <= 0) {
                message.warning(`最多只能选 ${meta.max} 张图`);
                return prev;
            }
            const accepted = imageFiles.slice(0, room);
            if (accepted.length < imageFiles.length) {
                message.info(`最多取 ${meta.max} 张，已添加前 ${accepted.length} 张`);
            }
            const added: PromoFilmItem[] = accepted.map((file, offset) => {
                const previewUrl = URL.createObjectURL(file);
                objectUrlsRef.current.push(previewUrl);
                return {
                    id: `file:${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                    source: "file",
                    file,
                    previewUrl,
                    title: fileBaseName(file.name, mode === "cardset" ? "" : `画面 ${prev.length + offset + 1}`, meta.titleMax),
                };
            });
            return [...prev, ...added];
        });
    };

    const toggleCanvasNode = (node: CanvasNodeData) => {
        setItems((prev) => {
            const exists = prev.some((item) => item.source === "canvas" && item.nodeId === node.id);
            if (exists) {
                return prev.filter((item) => !(item.source === "canvas" && item.nodeId === node.id));
            }
            if (meta.max === 1) {
                return [
                    {
                        id: `canvas:${node.id}`,
                        source: "canvas",
                        nodeId: node.id,
                        title: cleanCardTitle(node.title, "封面底图", meta.titleMax),
                        storageKey: node.metadata?.storageKey,
                        contentUrl: node.metadata?.content,
                    },
                ];
            }
            if (prev.length >= meta.max) {
                message.warning(`最多只能选 ${meta.max} 张图`);
                return prev;
            }
            return [
                ...prev,
                {
                    id: `canvas:${node.id}`,
                    source: "canvas",
                    nodeId: node.id,
                    title: cleanCardTitle(node.title, mode === "cardset" ? "" : `画面 ${prev.length + 1}`, meta.titleMax),
                    storageKey: node.metadata?.storageKey,
                    contentUrl: node.metadata?.content,
                },
            ];
        });
    };

    const pickFirstFromCanvas = (limit: number) => {
        if (canvasImages.length === 0) return;
        setItems((prev) => {
            const next = [...prev];
            const existingIds = new Set(next.filter((i) => i.source === "canvas").map((i) => i.nodeId));
            for (const node of canvasImages) {
                if (next.length >= Math.min(limit, meta.max)) break;
                if (existingIds.has(node.id)) continue;
                existingIds.add(node.id);
                next.push({
                    id: `canvas:${node.id}`,
                    source: "canvas",
                    nodeId: node.id,
                    title: cleanCardTitle(node.title, mode === "cardset" ? "" : `画面 ${next.length + 1}`, meta.titleMax),
                    storageKey: node.metadata?.storageKey,
                    contentUrl: node.metadata?.content,
                });
            }
            return next;
        });
    };

    const applyTextNode = (nodeId: string) => {
        const textNode = canvasTexts.find((node) => node.id === nodeId);
        const raw = (textNode?.metadata?.content || "").trim();
        if (!raw) return;
        const lines = raw.split(/\n+/).map((line) => line.trim()).filter(Boolean);
        if (mode === "poster") {
            const rawLine = lines[0] || "";
            const firstClause = rawLine.split(/[。！？；，,.!?;]/)[0].trim() || rawLine;
            const restLine = rawLine.slice(firstClause.length).replace(/^[。！？；，,.!?;\s]+/, "").trim();
            setPosterTitle(firstClause.slice(0, 18));
            setPosterSubtitle((lines[1] || restLine || "").slice(0, 22));
            return;
        }
        if (mode === "cardset") {
            setItems((prev) =>
                prev.map((item, idx) => (lines[idx] ? { ...item, title: lines[idx].slice(0, meta.titleMax) } : item)),
            );
            message.success("已按行填入各卡片标题");
        }
    };

    const moveItem = (index: number, delta: -1 | 1) => {
        const target = index + delta;
        if (target < 0 || target >= items.length) return;
        setItems((prev) => {
            const next = [...prev];
            const [moved] = next.splice(index, 1);
            next.splice(target, 0, moved);
            return next;
        });
    };

    const removeItem = (id: string) => {
        setItems((prev) => prev.filter((item) => item.id !== id));
    };

    const updateTitle = (id: string, title: string) => {
        setItems((prev) => prev.map((item) => (item.id === id ? { ...item, title } : item)));
    };

    const previewOf = (item: PromoFilmItem) => {
        if (item.source === "file") return item.previewUrl || "";
        return (item.nodeId ? resolvedUrls[item.nodeId] : "") || item.contentUrl || "";
    };

    const ready = items.length >= meta.min && items.length <= meta.max;
    const shortage = Math.max(0, meta.min - items.length);

    return (
        <Modal
            title={
                <div className="flex items-center gap-2.5">
                    <span>{meta.heading}</span>
                    <Tag color={ready ? "success" : "warning"} className="m-0">
                        {meta.min === meta.max
                            ? `已选 ${items.length} / ${meta.max} 张`
                            : `已选 ${items.length} / ${meta.max} 张（需 ${meta.min}~${meta.max} 张）`}
                    </Tag>
                </div>
            }
            open={open}
            onCancel={onClose}
            width={820}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                        {ready
                            ? meta.readyHint(items.length)
                            : `还差 ${shortage} 张图：可从本地文件添加，或在下方画布图片里点选`}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={!ready}
                            onClick={() => {
                                if (!ready) return;
                                onConfirm({
                                    items,
                                    title: posterTitle.trim(),
                                    subtitle: posterSubtitle.trim(),
                                });
                            }}
                        >
                            {meta.okText}
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-4">
                {/* 封面模式：主标题与副标题 */}
                {mode === "poster" ? (
                    <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-stone-200/80 bg-stone-50/60 p-3 dark:border-stone-800 dark:bg-stone-900/40 sm:grid-cols-2">
                        <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs text-stone-500 dark:text-stone-400">
                                <span>封面主标题（最多 18 字）</span>
                                {canvasTexts.length > 0 ? (
                                    <Select
                                        size="small"
                                        placeholder="从画布文字填入"
                                        className="w-36"
                                        onChange={applyTextNode}
                                        options={canvasTexts.map((node) => ({
                                            value: node.id,
                                            label: (node.metadata?.content || node.title || "文字节点").slice(0, 14),
                                        }))}
                                    />
                                ) : null}
                            </div>
                            <Input
                                maxLength={18}
                                value={posterTitle}
                                onChange={(event) => setPosterTitle(event.target.value)}
                                placeholder="例如：雨夜老街的秘密接头"
                            />
                        </div>
                        <div className="space-y-1">
                            <div className="text-xs text-stone-500 dark:text-stone-400">副标题（选填，最多 22 字）</div>
                            <Input
                                maxLength={22}
                                value={posterSubtitle}
                                onChange={(event) => setPosterSubtitle(event.target.value)}
                                placeholder="例如：高能悬疑短片 · 第一集"
                            />
                        </div>
                    </div>
                ) : null}

                {/* 操作栏 + 本地文件拖入区 */}
                <div
                    onDragOver={(event) => {
                        event.preventDefault();
                        setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event) => {
                        event.preventDefault();
                        setDragOver(false);
                        if (event.dataTransfer.files?.length) {
                            appendFiles(event.dataTransfer.files);
                        }
                    }}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 transition ${
                        dragOver
                            ? "border-blue-500 bg-blue-500/10"
                            : "border-stone-300 bg-stone-50/70 dark:border-stone-700 dark:bg-stone-900/50"
                    }`}
                >
                    <div className="flex items-center gap-2.5 text-xs text-stone-600 dark:text-stone-300">
                        <FolderUp className="size-4 shrink-0 text-blue-500" />
                        <span>
                            {meta.max === 1
                                ? "支持从电脑选图或直接把图片拖到这里，也可点选下方画布图片"
                                : "支持从电脑多选或直接把图片拖到这里，也可与画布图片混选"}
                        </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            multiple={meta.max > 1}
                            className="hidden"
                            onChange={(event) => {
                                if (event.target.files?.length) {
                                    appendFiles(event.target.files);
                                }
                                event.target.value = "";
                            }}
                        />
                        <Button size="small" type="primary" ghost icon={<FolderUp className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>
                            从本地添加图片
                        </Button>
                        {mode === "cardset" && canvasTexts.length > 0 && items.length > 0 ? (
                            <Select
                                size="small"
                                placeholder="用画布文字填标题"
                                className="w-36"
                                onChange={applyTextNode}
                                options={canvasTexts.map((node) => ({
                                    value: node.id,
                                    label: (node.metadata?.content || node.title || "文字节点").slice(0, 14),
                                }))}
                            />
                        ) : null}
                        {meta.max > 1 && canvasImages.length > 0 ? (
                            <Button size="small" onClick={() => pickFirstFromCanvas(Math.min(meta.max, Math.max(meta.min, canvasImages.length)))}>
                                一键补齐画布图片
                            </Button>
                        ) : null}
                        {items.length > 0 ? (
                            <Button size="small" danger ghost icon={<Trash2 className="size-3.5" />} onClick={() => setItems([])}>
                                清空
                            </Button>
                        ) : null}
                    </div>
                </div>

                {/* 已选顺序区 */}
                <div>
                    <div className="mb-2 flex items-center justify-between text-xs font-medium text-stone-700 dark:text-stone-200">
                        <span>
                            {meta.max === 1
                                ? "已选底图"
                                : mode === "cardset"
                                    ? "已选卡片（首张封面、末张收尾，可调序与改标题）"
                                    : "已选画面（按此顺序出场，可调序与改标题）"}
                        </span>
                        <span className="text-stone-400">{items.length} 张</span>
                    </div>
                    {items.length === 0 ? (
                        <div className="rounded-xl border border-stone-200/80 py-6 text-center text-xs text-stone-400 dark:border-stone-800">
                            还没有选图，点上方「从本地添加图片」或在下方点选画布里的图片
                        </div>
                    ) : (
                        <div className={`grid max-h-[220px] gap-2.5 overflow-y-auto pr-1 ${meta.max === 1 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-3 sm:grid-cols-4 md:grid-cols-6"}`}>
                            {items.map((item, index) => {
                                const src = previewOf(item);
                                return (
                                    <div
                                        key={item.id}
                                        className="group relative flex flex-col overflow-hidden rounded-lg border border-stone-200 bg-white dark:border-stone-700 dark:bg-stone-900"
                                    >
                                        <div className="relative aspect-[4/3] w-full bg-stone-100 dark:bg-stone-800">
                                            {src ? (
                                                <img src={src} alt={item.title} className="h-full w-full object-cover" />
                                            ) : (
                                                <div className="flex h-full w-full items-center justify-center text-stone-400">
                                                    <ImageIcon className="size-5" />
                                                </div>
                                            )}
                                            <span className="absolute top-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                                {mode === "cardset" && index === 0
                                                    ? "封面"
                                                    : mode === "cardset" && index === items.length - 1 && items.length > 1
                                                        ? "收尾"
                                                        : `#${index + 1}`}
                                            </span>
                                            <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 py-0.5 text-[9px] text-stone-200">
                                                {item.source === "file" ? "本地" : "画布"}
                                            </span>
                                            <button
                                                type="button"
                                                title="移除"
                                                onClick={() => removeItem(item.id)}
                                                className="absolute top-1 right-1 flex size-5 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white opacity-85 hover:bg-red-500"
                                            >
                                                <X className="size-3" />
                                            </button>
                                        </div>
                                        {meta.max > 1 ? (
                                            <>
                                                <div className="flex items-center gap-1 p-1">
                                                    <Input
                                                        size="small"
                                                        variant="borderless"
                                                        maxLength={meta.titleMax}
                                                        value={item.title}
                                                        placeholder={mode === "cardset" ? `第 ${index + 1} 页标题` : `画面 ${index + 1}`}
                                                        onChange={(event) => updateTitle(item.id, event.target.value)}
                                                        className="!px-1 !py-0 !text-[11px]"
                                                    />
                                                </div>
                                                <div className="flex items-center justify-between border-t border-stone-100 px-1 py-0.5 dark:border-stone-800">
                                                    <button
                                                        type="button"
                                                        disabled={index === 0}
                                                        onClick={() => moveItem(index, -1)}
                                                        className="flex size-5 cursor-pointer items-center justify-center rounded text-stone-500 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-stone-800"
                                                        title="左移"
                                                    >
                                                        <ArrowLeft className="size-3" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={index === items.length - 1}
                                                        onClick={() => moveItem(index, 1)}
                                                        className="flex size-5 cursor-pointer items-center justify-center rounded text-stone-500 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-30 dark:hover:bg-stone-800"
                                                        title="右移"
                                                    >
                                                        <ArrowRight className="size-3" />
                                                    </button>
                                                </div>
                                            </>
                                        ) : null}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* 当前画布图片挑选区 */}
                <div>
                    <div className="mb-2 flex items-center justify-between text-xs font-medium text-stone-700 dark:text-stone-200">
                        <span>当前画布里的图片（点击选中 / 取消）</span>
                        <span className="text-stone-400">共 {canvasImages.length} 张</span>
                    </div>
                    {canvasImages.length === 0 ? (
                        <div className="rounded-xl border border-stone-200/80 py-5 text-center text-xs text-stone-400 dark:border-stone-800">
                            当前画布里还没有图片，可以直接点上方「从本地添加图片」或拖入本地文件
                        </div>
                    ) : (
                        <div className="grid max-h-[210px] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-6">
                            {canvasImages.map((node, index) => {
                                const order = selectedNodeIndexMap.get(node.id);
                                const src = resolvedUrls[node.id] || node.metadata?.content || "";
                                return (
                                    <button
                                        key={node.id}
                                        type="button"
                                        onClick={() => toggleCanvasNode(node)}
                                        className={`group relative cursor-pointer overflow-hidden rounded-lg border text-left transition ${
                                            order
                                                ? "border-blue-500 ring-2 ring-blue-500/30"
                                                : "border-stone-200 hover:border-stone-400 dark:border-stone-700 dark:hover:border-stone-500"
                                        }`}
                                    >
                                        <div className="relative aspect-[4/3] w-full bg-stone-100 dark:bg-stone-800">
                                            {src ? (
                                                <img src={src} alt={node.title || `画布图片 ${index + 1}`} className="h-full w-full object-cover" />
                                            ) : (
                                                <div className="flex h-full w-full items-center justify-center text-stone-400">
                                                    <ImageIcon className="size-4" />
                                                </div>
                                            )}
                                            {order ? (
                                                <span className="absolute top-1 left-1 flex items-center gap-0.5 rounded bg-blue-500 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow">
                                                    <Check className="size-2.5" />{meta.max === 1 ? "已选" : `#${order}`}
                                                </span>
                                            ) : null}
                                        </div>
                                        <div className="truncate px-1.5 py-1 text-[11px] text-stone-600 dark:text-stone-300">
                                            {cleanCardTitle(node.title, `画面 ${index + 1}`, 16)}
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </Modal>
    );
}
