import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Input, Modal, Tag, message } from "antd";
import { Check, FileText, FolderUp, Music, Sparkles, X } from "lucide-react";

import { parseTimelineSheet, parseVoiceScript } from "../../../local/voice-script";
import type { CanvasNodeData } from "@/types/canvas";

/* ─────────────────────────── 配全本弹窗 ─────────────────────────── */

export type VoiceScriptConfirmPayload = {
    script: string;
    sourceNodeIds: string[];
};

type VoiceScriptDialogProps = {
    open: boolean;
    canvasTexts: CanvasNodeData[];
    initialSelectedNodeIds: string[];
    onClose: () => void;
    onConfirm: (payload: VoiceScriptConfirmPayload) => void;
};

export function VoiceScriptDialog({
    open,
    canvasTexts,
    initialSelectedNodeIds,
    onClose,
    onConfirm,
}: VoiceScriptDialogProps) {
    const [script, setScript] = useState("");
    const [pickedNodeIds, setPickedNodeIds] = useState<string[]>([]);
    const [dragOver, setDragOver] = useState(false);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const selectedSet = new Set(initialSelectedNodeIds);
        const picked = canvasTexts.filter((node) => selectedSet.has(node.id));
        setPickedNodeIds(picked.map((node) => node.id));
        setScript(picked.map((node) => (node.metadata?.content || "").trim()).filter(Boolean).join("\n"));
    }, [open, canvasTexts, initialSelectedNodeIds]);

    const parsedLines = useMemo(() => parseVoiceScript(script), [script]);
    const roleCount = useMemo(() => new Set(parsedLines.map((line) => line.role)).size, [parsedLines]);

    const loadLocalTextFile = (file: File | undefined) => {
        if (!file) return;
        void file.text().then((content) => {
            const trimmed = content.trim();
            if (!trimmed) {
                message.warning("这个文本文件是空的");
                return;
            }
            setScript((prev) => (prev.trim() ? `${prev.trim()}\n${trimmed}` : trimmed));
            message.success(`已导入「${file.name}」`);
        }).catch(() => {
            message.error("读取文件失败，请确认是 UTF-8 文本文件");
        });
    };

    const toggleCanvasText = (node: CanvasNodeData) => {
        const text = (node.metadata?.content || "").trim();
        if (!text) return;
        setPickedNodeIds((prev) => {
            const exists = prev.includes(node.id);
            const next = exists ? prev.filter((id) => id !== node.id) : [...prev, node.id];
            const combined = canvasTexts
                .filter((item) => next.includes(item.id))
                .map((item) => (item.metadata?.content || "").trim())
                .filter(Boolean)
                .join("\n");
            setScript(combined);
            return next;
        });
    };

    const ready = script.trim().length > 0 && parsedLines.length > 0 && parsedLines.length <= 200;

    return (
        <Modal
            title={
                <div className="flex items-center gap-2.5">
                    <Sparkles className="size-4 text-blue-500" />
                    <span>配全本（多角色配音）</span>
                    {parsedLines.length > 0 ? (
                        <Tag color={parsedLines.length <= 200 ? "success" : "error"} className="m-0">
                            {roleCount} 个角色 · {parsedLines.length} 句台词
                        </Tag>
                    ) : null}
                </div>
            }
            open={open}
            onCancel={onClose}
            width={760}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                        {parsedLines.length > 200
                            ? `当前 ${parsedLines.length} 句，单次最多支持 200 句`
                            : "写法示例：旁白：夜里下着雨。 / 林小满（低声）：别出声。"}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={!ready}
                            onClick={() => {
                                if (!ready) return;
                                onConfirm({ script: script.trim(), sourceNodeIds: pickedNodeIds });
                            }}
                        >
                            开始配全本
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-3.5">
                {/* 本地文件导入 + 画布文字快速选择 */}
                <div
                    onDragOver={(event) => {
                        event.preventDefault();
                        setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={(event) => {
                        event.preventDefault();
                        setDragOver(false);
                        loadLocalTextFile(event.dataTransfer.files?.[0]);
                    }}
                    className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-dashed px-3.5 py-2.5 transition ${
                        dragOver
                            ? "border-blue-500 bg-blue-500/10"
                            : "border-stone-300 bg-stone-50/70 dark:border-stone-700 dark:bg-stone-900/50"
                    }`}
                >
                    <div className="flex items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
                        <FolderUp className="size-4 shrink-0 text-blue-500" />
                        <span>支持直接输入/粘贴剧本、拖入本地 TXT/MD 文件，或点选下方画布文字节点</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".txt,.md,.srt,text/plain,text/markdown"
                            className="hidden"
                            onChange={(event) => {
                                loadLocalTextFile(event.target.files?.[0]);
                                event.target.value = "";
                            }}
                        />
                        <Button size="small" type="primary" ghost icon={<FileText className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>
                            从本地导入文稿
                        </Button>
                        {script.trim() ? (
                            <Button
                                size="small"
                                onClick={() => {
                                    setScript("");
                                    setPickedNodeIds([]);
                                }}
                            >
                                清空
                            </Button>
                        ) : null}
                    </div>
                </div>

                {canvasTexts.length > 0 ? (
                    <div>
                        <div className="mb-1.5 text-xs font-medium text-stone-600 dark:text-stone-300">
                            从当前画布选文字节点（点击加入 / 取消，可多选拼接）
                        </div>
                        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto pr-1">
                            {canvasTexts.map((node, index) => {
                                const active = pickedNodeIds.includes(node.id);
                                const preview = (node.metadata?.content || "").trim().replace(/\s+/g, " ").slice(0, 26);
                                return (
                                    <button
                                        key={node.id}
                                        type="button"
                                        onClick={() => toggleCanvasText(node)}
                                        className={`flex max-w-[240px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-xs transition ${
                                            active
                                                ? "border-blue-500 bg-blue-500/10 text-blue-600 dark:text-blue-300"
                                                : "border-stone-200 bg-white text-stone-600 hover:border-stone-400 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                                        }`}
                                    >
                                        {active ? <Check className="size-3 shrink-0" /> : <FileText className="size-3 shrink-0 opacity-60" />}
                                        <span className="truncate">{node.title && node.title !== "文字" ? `${node.title}：${preview}` : preview || `文字 ${index + 1}`}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ) : null}

                <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-stone-700 dark:text-stone-200">
                        <span>配音剧本（每行一句「角色：台词」，括号写语气，纯括号行自动跳过）</span>
                        <span className="text-stone-400">{script.trim().length} 字</span>
                    </div>
                    <Input.TextArea
                        rows={8}
                        value={script}
                        onChange={(event) => setScript(event.target.value)}
                        placeholder={"旁白：雨夜老街，霓虹倒映在积水里。\n林小满（低声）：东西带来了吗？\n陈队（冷笑）：先看一眼箱子里的东西。"}
                    />
                </div>
            </div>
        </Modal>
    );
}

/* ─────────────────────────── 字幕片弹窗 ─────────────────────────── */

export type CaptionAudioSource =
    | { source: "canvas"; nodeId: string; title: string; storageKey?: string; contentUrl?: string }
    | { source: "file"; file: File; title: string };

export type CaptionConfirmPayload = {
    audio: CaptionAudioSource;
    script: string;
    timings: Array<{ text: string; start: number; end: number }>;
    textNodeId?: string;
};

type CaptionFilmDialogProps = {
    open: boolean;
    canvasAudios: CanvasNodeData[];
    canvasTexts: CanvasNodeData[];
    initialAudioNodeId?: string;
    initialTextNodeId?: string;
    onClose: () => void;
    onConfirm: (payload: CaptionConfirmPayload) => void;
};

export function CaptionFilmDialog({
    open,
    canvasAudios,
    canvasTexts,
    initialAudioNodeId,
    initialTextNodeId,
    onClose,
    onConfirm,
}: CaptionFilmDialogProps) {
    const [audio, setAudio] = useState<CaptionAudioSource | null>(null);
    const [script, setScript] = useState("");
    const [textNodeId, setTextNodeId] = useState<string | undefined>(undefined);
    const [audioDragOver, setAudioDragOver] = useState(false);
    const audioInputRef = useRef<HTMLInputElement | null>(null);
    const textInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (!open) return;
        const initAudio = canvasAudios.find((node) => node.id === initialAudioNodeId) || (canvasAudios.length === 1 ? canvasAudios[0] : undefined);
        setAudio(
            initAudio
                ? {
                    source: "canvas",
                    nodeId: initAudio.id,
                    title: initAudio.title || "音频节点",
                    storageKey: initAudio.metadata?.storageKey,
                    contentUrl: initAudio.metadata?.content,
                }
                : null,
        );
        const initText = canvasTexts.find((node) => node.id === initialTextNodeId);
        setTextNodeId(initText?.id);
        setScript((initText?.metadata?.content || "").trim());
    }, [open, canvasAudios, canvasTexts, initialAudioNodeId, initialTextNodeId]);

    const parsedTimings = useMemo(
        () => parseTimelineSheet(script).map((cue) => ({ text: cue.text, start: cue.start, end: cue.end })),
        [script],
    );

    const effectiveScript = useMemo(
        () => (parsedTimings.length ? parsedTimings.map((item) => item.text).join("\n") : script).trim(),
        [parsedTimings, script],
    );

    const pickLocalAudio = (file: File | undefined) => {
        if (!file) return;
        if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|ogg|flac|aac|webm)$/i.test(file.name)) {
            message.warning("请选择音频文件（MP3 / WAV / M4A / OGG 等）");
            return;
        }
        setAudio({ source: "file", file, title: file.name });
    };

    const pickLocalText = (file: File | undefined) => {
        if (!file) return;
        void file.text().then((content) => {
            const trimmed = content.trim();
            if (!trimmed) {
                message.warning("这个文本文件是空的");
                return;
            }
            setScript(trimmed);
            setTextNodeId(undefined);
            message.success(`已导入文稿「${file.name}」`);
        }).catch(() => {
            message.error("读取文件失败");
        });
    };

    const ready = Boolean(audio) && effectiveScript.length > 0 && effectiveScript.length <= 3000;

    return (
        <Modal
            title={
                <div className="flex items-center gap-2.5">
                    <span>制作竖版字幕片</span>
                    {parsedTimings.length > 0 ? (
                        <Tag color="success" className="m-0">已识别 {parsedTimings.length} 条精确时间轴</Tag>
                    ) : null}
                </div>
            }
            open={open}
            onCancel={onClose}
            width={780}
            destroyOnHidden
            footer={
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-stone-500 dark:text-stone-400">
                        {!audio
                            ? "还缺一条音频：可从本地上传音频，或在上方点选画布音频节点"
                            : !effectiveScript
                                ? "还缺文稿：可点选画布文字/时间轴、导入本地文本，或直接粘贴"
                                : effectiveScript.length > 3000
                                    ? `文稿超出限制（${effectiveScript.length} / 3000 字）`
                                    : parsedTimings.length
                                        ? "已就绪，将按配音时间轴逐字精确对齐渲染"
                                        : "已就绪，将按所选音频自动排布竖版逐字字幕"}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        <Button
                            type="primary"
                            disabled={!ready}
                            onClick={() => {
                                if (!ready || !audio) return;
                                onConfirm({
                                    audio,
                                    script: effectiveScript,
                                    timings: parsedTimings,
                                    textNodeId,
                                });
                            }}
                        >
                            开始生成字幕片
                        </Button>
                    </div>
                </div>
            }
        >
            <div className="space-y-4">
                {/* 1. 音频选择区 */}
                <div
                    onDragOver={(event) => {
                        event.preventDefault();
                        setAudioDragOver(true);
                    }}
                    onDragLeave={() => setAudioDragOver(false)}
                    onDrop={(event) => {
                        event.preventDefault();
                        setAudioDragOver(false);
                        pickLocalAudio(event.dataTransfer.files?.[0]);
                    }}
                    className={`space-y-2.5 rounded-xl border border-dashed p-3.5 transition ${
                        audioDragOver
                            ? "border-blue-500 bg-blue-500/10"
                            : "border-stone-300 bg-stone-50/70 dark:border-stone-700 dark:bg-stone-900/50"
                    }`}
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-stone-700 dark:text-stone-200">
                            <Music className="size-4 text-blue-500" />
                            <span>第一步：选择配音音频（支持本地音频文件或画布音频节点）</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <input
                                ref={audioInputRef}
                                type="file"
                                accept="audio/*"
                                className="hidden"
                                onChange={(event) => {
                                    pickLocalAudio(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button size="small" type="primary" ghost icon={<FolderUp className="size-3.5" />} onClick={() => audioInputRef.current?.click()}>
                                从本地选音频
                            </Button>
                        </div>
                    </div>

                    {audio ? (
                        <div className="flex items-center justify-between rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-1.5 text-xs text-blue-700 dark:text-blue-200">
                            <div className="flex items-center gap-2 truncate">
                                <Check className="size-3.5 shrink-0" />
                                <Tag color="blue" className="m-0 text-[10px]">{audio.source === "file" ? "本地音频" : "画布音频"}</Tag>
                                <span className="truncate font-medium">{audio.title}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setAudio(null)}
                                className="ml-2 cursor-pointer text-stone-400 hover:text-red-500"
                                title="清除音频"
                            >
                                <X className="size-3.5" />
                            </button>
                        </div>
                    ) : null}

                    {canvasAudios.length > 0 ? (
                        <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
                            {canvasAudios.map((node, index) => {
                                const active = audio?.source === "canvas" && audio.nodeId === node.id;
                                return (
                                    <button
                                        key={node.id}
                                        type="button"
                                        onClick={() =>
                                            setAudio({
                                                source: "canvas",
                                                nodeId: node.id,
                                                title: node.title || `音频 ${index + 1}`,
                                                storageKey: node.metadata?.storageKey,
                                                contentUrl: node.metadata?.content,
                                            })
                                        }
                                        className={`flex max-w-[220px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                                            active
                                                ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300"
                                                : "border-stone-200 bg-white text-stone-600 hover:border-stone-400 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                                        }`}
                                    >
                                        <Music className="size-3 shrink-0 opacity-70" />
                                        <span className="truncate">{node.title || `音频 ${index + 1}`}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="text-[11px] text-stone-400">当前画布还没有音频节点，可直接点上方「从本地选音频」或拖入音频文件</div>
                    )}
                </div>

                {/* 2. 文稿 / 时间轴区 */}
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-stone-700 dark:text-stone-200">
                            第二步：字幕文稿或配音时间轴（最多 3000 字）
                        </span>
                        <div className="flex items-center gap-2">
                            <input
                                ref={textInputRef}
                                type="file"
                                accept=".txt,.md,.srt,text/plain,text/markdown"
                                className="hidden"
                                onChange={(event) => {
                                    pickLocalText(event.target.files?.[0]);
                                    event.target.value = "";
                                }}
                            />
                            <Button size="small" icon={<FileText className="size-3.5" />} onClick={() => textInputRef.current?.click()}>
                                从本地导入文稿
                            </Button>
                            <span className="text-xs text-stone-400">{effectiveScript.length} / 3000 字</span>
                        </div>
                    </div>

                    {canvasTexts.length > 0 ? (
                        <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
                            {canvasTexts.map((node, index) => {
                                const hasTimeline = parseTimelineSheet(node.metadata?.content || "").length > 0;
                                const active = textNodeId === node.id;
                                const preview = (node.metadata?.content || "").trim().replace(/\s+/g, " ").slice(0, 22);
                                return (
                                    <button
                                        key={node.id}
                                        type="button"
                                        onClick={() => {
                                            setTextNodeId(node.id);
                                            setScript((node.metadata?.content || "").trim());
                                        }}
                                        className={`flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition ${
                                            active
                                                ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-300"
                                                : "border-stone-200 bg-white text-stone-600 hover:border-stone-400 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                                        }`}
                                    >
                                        {hasTimeline ? <Tag color="green" className="m-0 text-[10px]">时间轴</Tag> : null}
                                        <span className="truncate">{node.title && node.title !== "文字" ? node.title : preview || `文字 ${index + 1}`}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ) : null}

                    <Input.TextArea
                        rows={6}
                        value={script}
                        onChange={(event) => {
                            setScript(event.target.value);
                            setTextNodeId(undefined);
                        }}
                        placeholder="直接输入/粘贴口播文稿，或点选上方「配音时间轴」节点以精确对齐逐字时间…"
                    />
                </div>
            </div>
        </Modal>
    );
}
