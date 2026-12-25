import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Dropdown, Select as AntSelect, Tooltip } from "antd";
import { ArrowUp, Check, ChevronUp, Cpu, FileText, Gauge, Hand, LoaderCircle, Mic, RefreshCw, ShieldAlert, ShieldCheck, ShieldOff, SlidersHorizontal, Sparkles, Square, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { canvasThemes } from "@/lib/canvas-theme";
import { warmLocalDictation } from "@/services/api/local-asr";
import { ModelPicker } from "@/components/model-picker";
import { normalizeVideoShotValue, videoResolutionOptions, videoShotOptions } from "@/components/video-settings-panel";
import { clampVideoSeconds, computeMediaSize, inferMediaRatio, inferMediaScale, mediaScaleOptions, parseVideoResolution, VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN } from "@/lib/media-size";
import { useConfigStore } from "@/stores/use-config-store";
import { useAgentStore, type AgentModel, type AgentPermissionMode, type AgentReasoningEffort } from "@/stores/use-agent-store";
import type { AgentChatAttachment } from "./agent-chat-message";
import { AgentChatPromptInput } from "./agent-chat-prompt-input";

/**
 * 浏览器自带的语音识别（Chrome / Edge）。
 *
 * 以前这里走 `/muse/v1/audio/transcriptions`，指望本地 Muse 服务转写；
 * 但随包的 Muse2API 没有 whisper 接口，点麦克风只会报「请检查本地 Muse 服务」。
 * 现在优先用浏览器能力：不依赖任何后端，Edge/Chrome 上中文识别都可用。
 */
type SpeechRecognitionAlternativeLike = { transcript: string };
type SpeechRecognitionResultLike = ArrayLike<SpeechRecognitionAlternativeLike> & { isFinal: boolean };
type SpeechRecognitionEventArgs = { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> };
type SpeechRecognitionLike = {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    start: () => void;
    stop: () => void;
    abort: () => void;
    onresult: ((event: SpeechRecognitionEventArgs) => void) | null;
    onerror: ((event: { error?: string }) => void) | null;
    onend: (() => void) | null;
};
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
    if (typeof window === "undefined") return null;
    const scope = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
    return scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
}

function speechErrorMessage(code: string | undefined, t: (key: string) => string) {
    switch (code) {
        case "aborted":
            return "";
        case "not-allowed":
        case "service-not-allowed":
            return t("agent.composer.speech.permission");
        case "audio-capture":
            return t("agent.composer.speech.noMic");
        case "network":
            return t("agent.composer.speech.network");
        case "no-speech":
            return t("agent.composer.speech.noSpeech");
        default:
            return t("agent.composer.speech.failed");
    }
}

export function AgentChatComposer({
    prompt,
    attachments = [],
    external = false,
    blockSubmit = false,
    disabled,
    sending,
    placeholder,
    runningHint,
    theme,
    onPromptChange,
    onSubmit,
    onStop,
    allowWhileSending = false,
    onAddFiles,
    onRemoveAttachment,
    confirmTools,
    onConfirmToolsChange,
    permissionMode,
    onPermissionModeChange,
    models,
    model,
    reasoningEffort,
    onModelChange,
    onReasoningEffortChange,
    left,
}: {
    prompt: string;
    external?: boolean;
    blockSubmit?: boolean;
    attachments?: AgentChatAttachment[];
    disabled?: boolean;
    sending?: boolean;
    placeholder: string;
    runningHint?: string | null;
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    onPromptChange: (value: string) => void;
    onSubmit: () => void;
    onStop?: () => void;
    allowWhileSending?: boolean;
    onAddFiles?: (files: FileList | File[] | null) => void | Promise<void>;
    onRemoveAttachment?: (id: string) => void;
    confirmTools?: boolean;
    onConfirmToolsChange?: (confirmTools: boolean) => void;
    permissionMode?: AgentPermissionMode;
    onPermissionModeChange?: (permissionMode: AgentPermissionMode) => void;
    models?: AgentModel[];
    model?: string;
    reasoningEffort?: AgentReasoningEffort | "";
    onModelChange?: (model: string) => void;
    onReasoningEffortChange?: (effort: AgentReasoningEffort) => void;
    left?: ReactNode;
}) {
    const { t } = useTranslation();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const promptRef = useRef(prompt);
    promptRef.current = prompt;
    const [recording, setRecording] = useState(false);
    const [transcribing, setTranscribing] = useState(false);
    const [voiceError, setVoiceError] = useState("");
    const speechRef = useRef<SpeechRecognitionLike | null>(null);
    const speechFailedRef = useRef(false);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const [asrReady, setAsrReady] = useState(false);
    useEffect(() => {
        let stopped = false;
        let timer = 0;
        const check = () => {
            void fetch("/local-asr/status", { cache: "no-store" })
                .then((response) => (response.ok ? response.json() : null))
                .then((data: { ready?: boolean } | null) => {
                    if (stopped) return;
                    setAsrReady(Boolean(data?.ready));
                    // 后台还在装模型：每 5 秒看一次，装好就不用重开页面
                    if (!data?.ready) timer = window.setTimeout(check, 5000);
                })
                .catch(() => {
                    if (!stopped) timer = window.setTimeout(check, 15000);
                });
        };
        check();
        return () => { stopped = true; window.clearTimeout(timer); };
    }, []);
    useEffect(() => () => {
        try { speechRef.current?.abort(); } catch { }
        speechRef.current = null;
        if (recorderRef.current?.state === "recording") { recorderRef.current.onstop = null; recorderRef.current.stop(); }
        streamRef.current?.getTracks().forEach((track) => track.stop());
    }, []);

    const appendTranscript = (text: string) => {
        const clean = text.trim();
        if (!clean) return false;
        onPromptChange(`${promptRef.current}${promptRef.current.trim() ? "\n" : ""}${clean}`);
        return true;
    };

    const startBrowserSpeech = (Ctor: SpeechRecognitionCtor) => {
        const recognition = new Ctor();
        speechRef.current = recognition;
        speechFailedRef.current = false;
        recognition.lang = "zh-CN";
        recognition.continuous = true;
        recognition.interimResults = true;
        let finalText = "";
        recognition.onresult = (event) => {
            for (let index = event.resultIndex; index < event.results.length; index += 1) {
                const result = event.results[index];
                if (result?.isFinal) finalText += result[0]?.transcript || "";
            }
        };
        recognition.onerror = (event) => {
            speechFailedRef.current = true;
            const message = speechErrorMessage(event?.error, t);
            if (message) setVoiceError(message);
        };
        recognition.onend = () => {
            speechRef.current = null;
            setRecording(false);
            setTranscribing(false);
            if (appendTranscript(finalText)) return;
            if (!speechFailedRef.current) setVoiceError(t("agent.composer.speech.noText"));
        };
        try {
            recognition.start();
            setRecording(true);
            setTranscribing(false);
            setVoiceError("");
        } catch {
            speechRef.current = null;
            setVoiceError(t("agent.composer.speech.startFailed"));
        }
    };

    const startLocalRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            streamRef.current = stream;
            const recorder = new MediaRecorder(stream);
            recorderRef.current = recorder;
            const chunks: Blob[] = [];
            recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
            recorder.onstop = async () => {
                stream.getTracks().forEach((track) => track.stop());
                streamRef.current = null;
                recorderRef.current = null;
                setRecording(false);
                if (!chunks.length) { setVoiceError(t("agent.composer.speech.noRecording")); return; }
                setTranscribing(true);
                try {
                    const type = chunks[0]?.type || "audio/webm";
                    const response = await fetch("/local-asr", { method: "POST", headers: { "Content-Type": type, "X-Canvas-Local": "1" }, body: new Blob(chunks, { type }) });
                    const result = await response.json().catch(() => ({}));
                    if (!response.ok) throw new Error(result.error || t("agent.composer.speech.localFailed"));
                    const text = String(result.text || "").trim();
                    if (!text) throw new Error(t("agent.composer.speech.noTextCloser"));
                    appendTranscript(text);
                } catch (error) {
                    setVoiceError(error instanceof Error ? error.message : t("agent.composer.speech.failed"));
                } finally {
                    setTranscribing(false);
                }
            };
            recorder.start();
            warmLocalDictation();
            setRecording(true);
            setTranscribing(false);
            setVoiceError("");
        } catch {
            streamRef.current = null;
            setVoiceError(t("agent.composer.speech.micDenied"));
        }
    };

    const toggleVoice = async () => {
        if (recorderRef.current) {
            recorderRef.current.stop();
            return;
        }
        if (speechRef.current) {
            try { speechRef.current.stop(); } catch { }
            return;
        }
        setVoiceError("");
        // 本地模型优先：Chrome 的在线识别在国内基本连不上，离线转写不依赖网络。
        if (asrReady) {
            await startLocalRecording();
            return;
        }
        const Ctor = getSpeechRecognitionCtor();
        if (!Ctor) {
            setVoiceError(t("agent.composer.speech.noModel"));
            return;
        }
        startBrowserSpeech(Ctor);
    };
    const canvasReferences = useAgentStore((state) => state.canvasReferences);
    const selectionKey = useAgentStore((state) => (state.canvasContext?.snapshot.selectedNodeIds || []).join("|"));
    // 直接按画布当前选区取节点，选什么就显示什么（含文本/配置节点）
    const selectionNodes = useMemo(() => {
        if (!selectionKey) return [];
        const snapshot = useAgentStore.getState().canvasContext?.snapshot;
        if (!snapshot) return [];
        const ids = new Set(selectionKey.split("|"));
        return snapshot.nodes
            .filter((node) => ids.has(node.id))
            .map((node) => ({ id: node.id, title: selectionNodeTitle(node, t("agent.composer.nodeFallback")) }));
    }, [selectionKey]);
    const config = useConfigStore((state) => state.config);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    // Agent 侧媒体生成参数：分辨率/时长/镜头/画质/张数，与生图·视频工作台保持同一套配置项
    const secondsOptions = useMemo(() => {
        const list: { value: string; label: string }[] = [];
        for (let s = VIDEO_SECONDS_MIN; s <= VIDEO_SECONDS_MAX; s += 1) list.push({ value: String(s), label: `${s}s` });
        return list;
    }, []);
    const imageResolutionOptions = useMemo(() => mediaScaleOptions.map((value) => ({ value, label: value === "auto" ? t("settingsPanels.common.auto") : value.toUpperCase() })), [t]);
    const imageQualityOptions = useMemo(
        () => [
            { value: "auto", label: t("settingsPanels.common.auto") },
            { value: "low", label: t("settingsPanels.common.low") },
            { value: "medium", label: t("settingsPanels.common.medium") },
            { value: "high", label: t("settingsPanels.common.high") },
        ],
        [t],
    );
    const imageCountOptions = useMemo(() => Array.from({ length: 8 }, (_, i) => ({ value: String(i + 1), label: `${i + 1}` })), []);
    const [compact, setCompact] = useState(true);
    const canSubmit = !blockSubmit && !disabled && (!sending || allowWhileSending) && Boolean(prompt.trim() || attachments.length || (!external && canvasReferences.length));
    return (
        <div className="px-2 pb-2 pt-2" onWheelCapture={(event) => event.stopPropagation()} onDragOver={(event) => {
            if (!onAddFiles || !event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
        }} onDrop={(event) => {
            if (!onAddFiles || !event.dataTransfer.files.length) return;
            event.preventDefault();
            void onAddFiles(event.dataTransfer.files);
        }}>
            <button
                type="button"
                className="mb-1 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 !text-xs hover:bg-black/5 dark:hover:bg-white/10"
                style={{ color: theme.node.muted }}
                aria-expanded={!compact}
                onClick={() => setCompact(!compact)}
            >
                <SlidersHorizontal className="size-3.5 shrink-0" />
                <span className="shrink-0" style={{ color: theme.node.text }}>生成参数</span>
                <span className="min-w-0 truncate tabular-nums">{parseVideoResolution(config.vquality)}p · {clampVideoSeconds(config.videoSeconds || "6")} 秒 · 图片 {config.canvasImageCount || "1"} 张</span>
                <span className="ml-auto shrink-0">{compact ? "展开" : "收起"}</span>
                <ChevronUp className={`size-3.5 shrink-0 transition-transform ${compact ? "rotate-180" : ""}`} />
            </button>
            {!compact && <div className="mb-2 space-y-2 rounded-2xl border px-3 py-2.5" style={{ background: theme.node.panel, borderColor: theme.node.stroke }}>
                <div className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-xs" style={{ color: theme.node.muted }}>{t("agent.composer.agentVideo")}</span>
                    <div className="min-w-0 flex-1"><ModelPicker config={config} value={config.videoModel} capability="video" fullWidth onChange={(value) => updateConfig("videoModel", value)} onMissingConfig={(kind) => openConfigDialog(false, kind || "muse")} /></div>
                </div>
                <div className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-xs" style={{ color: theme.node.muted }}>{t("agent.composer.videoSettings")}</span>
                    <AntSelect size="small" className="min-w-0 flex-1" value={parseVideoResolution(config.vquality)} options={videoResolutionOptions} onChange={(value: string) => updateConfig("vquality", value)} popupMatchSelectWidth={false} />
                    <AntSelect size="small" className="min-w-0 flex-1" value={String(clampVideoSeconds(config.videoSeconds || "6"))} options={secondsOptions} onChange={(value: string) => updateConfig("videoSeconds", value)} popupMatchSelectWidth={false} />
                    <AntSelect size="small" className="min-w-0 flex-[1.3]" value={normalizeVideoShotValue(config.videoShot)} options={videoShotOptions(t)} onChange={(value: string) => updateConfig("videoShot", value)} popupMatchSelectWidth={false} />
                </div>
                <div className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-xs" style={{ color: theme.node.muted }}>{t("agent.composer.agentImage")}</span>
                    <div className="min-w-0 flex-1"><ModelPicker config={config} value={config.imageModel} capability="image" fullWidth onChange={(value) => updateConfig("imageModel", value)} onMissingConfig={(kind) => openConfigDialog(false, kind || "muse")} /></div>
                </div>
                <div className="flex items-center gap-2">
                    <span className="w-16 shrink-0 text-xs" style={{ color: theme.node.muted }}>{t("agent.composer.imageSettings")}</span>
                    <AntSelect size="small" className="min-w-0 flex-1" value={inferMediaScale(config.size)} options={imageResolutionOptions} onChange={(scale: string) => updateConfig("size", computeMediaSize(scale, inferMediaRatio(config.size)))} popupMatchSelectWidth={false} />
                    <AntSelect size="small" className="min-w-0 flex-1" value={config.quality || "auto"} options={imageQualityOptions} onChange={(value: string) => updateConfig("quality", value)} popupMatchSelectWidth={false} />
                    <AntSelect size="small" className="min-w-0 flex-1" value={config.canvasImageCount || "1"} options={imageCountOptions} onChange={(value: string) => updateConfig("canvasImageCount", value)} popupMatchSelectWidth={false} />
                </div>
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>{external ? "与画布共用模型设置，提示词中指定的时长优先。" : t("agent.composer.agentMediaNote")}</p>
            </div>}
            <div className="rounded-[24px] border px-3 pb-3 pt-3 shadow-lg" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke }}>
                {!external && selectionNodes.length ? (
                    <div className="mb-2" data-canvas-no-zoom>
                        <div className="mb-1.5 flex items-center gap-1 text-xs" style={{ color: theme.node.muted }}>
                            <Sparkles className="size-3.5" />
                            {t("agent.composer.selectionCount", { count: selectionNodes.length })}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                            {selectionNodes.slice(0, 8).map((item) => (
                                <span key={item.id} className="inline-flex max-w-[11rem] items-center gap-1 rounded-full border pl-2 pr-1 py-0.5 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.text }} title={item.title}>
                                    <button type="button" className="truncate" onClick={() => onPromptChange(`${prompt}${prompt.trim() ? " " : ""}@${item.title}`)}>@{item.title}</button>
                                    <button
                                        type="button"
                                        className="grid size-4 shrink-0 place-items-center rounded-full opacity-60 hover:opacity-100"
                                        aria-label={t("agent.composer.removeSelection", { title: item.title })}
                                        onClick={() => {
                                            const remaining = selectionNodes.filter((node) => node.id !== item.id).map((node) => node.id);
                                            useAgentStore.getState().canvasContext?.applyOps([{ type: "select_nodes", ids: remaining }]);
                                        }}
                                    >
                                        <X className="size-3" />
                                    </button>
                                </span>
                            ))}
                            {selectionNodes.length > 8 ? <span className="rounded-full border px-2 py-0.5 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>+{selectionNodes.length - 8}</span> : null}
                        </div>
                    </div>
                ) : null}
                {attachments.length ? (
                    <div className="thin-scrollbar mb-2 flex gap-2 overflow-x-auto pb-1">
                        {attachments.map((item) => (
                                 <div key={item.id} className="group relative size-14 shrink-0 overflow-hidden rounded-xl border" style={{ borderColor: theme.node.stroke }} title={item.name}>
                                 {(item.type || "").startsWith("image/") ? <img src={item.url} alt={item.name} className="size-full object-cover" /> : (item.type || "").startsWith("video/") ? <video src={item.url} muted className="size-full object-cover" /> : <div className="grid size-full place-items-center p-1 text-center text-[9px]" style={{ color: theme.node.muted }}><FileText className="size-5" /><span className="w-full truncate">{item.name}</span></div>}
                                {onRemoveAttachment ? (
                                    <button type="button" className="absolute right-1 top-1 grid size-5 place-items-center rounded-full border opacity-0 shadow-sm transition group-hover:opacity-100" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text }} onClick={() => onRemoveAttachment(item.id)} aria-label={t("agent.composer.removeImage")}>
                                        <X className="size-3" />
                                    </button>
                                ) : null}
                            </div>
                        ))}
                    </div>
                ) : null}
                {allowWhileSending && sending && runningHint !== null ? (
                    <div className="mb-2 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs leading-5" style={{ borderColor: theme.node.stroke, background: theme.node.panel, color: theme.node.muted }} role="status">
                        <Hand className="size-3.5 shrink-0" />
                        <span>{runningHint || t("agent.composer.runningSteerHint")}</span>
                    </div>
                ) : null}
                <AgentChatPromptInput value={prompt} disabled={disabled || (sending && !allowWhileSending)} placeholder={placeholder} theme={theme} onChange={onPromptChange} onSubmit={() => { if (canSubmit) void onSubmit(); }} onAddFiles={onAddFiles} />
                {voiceError ? <div role="alert" className="mt-2 text-xs text-red-500">{voiceError}</div> : null}
                <div className="@container mt-2 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1">
                        {onAddFiles ? (
                            <>
                                 <input ref={fileInputRef} hidden type="file" accept="*/*" multiple onChange={(event) => {
                                    void onAddFiles(event.target.files);
                                    event.target.value = "";
                                }} />
                                 <Tooltip title={t("agent.composer.uploadAttachment")}>
                                     <Button type="text" shape="circle" className="!h-9 !w-9 !min-w-9" disabled={disabled || (sending && !allowWhileSending)} style={{ color: theme.node.muted }} icon={<FileText className="size-4" />} onClick={() => fileInputRef.current?.click()} aria-label={t("agent.composer.uploadAttachment")} />
                                </Tooltip>
                            </>
                        ) : null}
                        {onConfirmToolsChange ? <ToolConfirmationMenu confirmTools={Boolean(confirmTools)} theme={theme} onChange={onConfirmToolsChange} /> : null}
                        {permissionMode && onPermissionModeChange ? <PermissionModeMenu permissionMode={permissionMode} theme={theme} onChange={onPermissionModeChange} /> : null}
                        {models?.length && model && onModelChange ? <AgentModelControls models={models} model={model} reasoningEffort={reasoningEffort} onModelChange={onModelChange} onReasoningEffortChange={onReasoningEffortChange} /> : null}
                        {left}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                        <Tooltip title={recording ? t("agent.composer.voiceRecording") : transcribing ? t("agent.composer.voiceTranscribing") : t("agent.composer.voice")}><Button type="text" shape="circle" disabled={disabled || sending || transcribing} loading={transcribing} danger={recording} icon={recording ? <Square className="size-4" /> : <Mic className="size-4" />} onClick={() => void toggleVoice()} aria-label={recording ? t("agent.composer.voiceRecording") : t("agent.composer.voice")} /></Tooltip>
                        {sending && onStop ? (
                            <Tooltip title={t("agent.composer.stop")} placement="top"><Button danger shape="circle" className="!h-10 !w-10 !min-w-10" icon={<Square className="size-4" />} onClick={() => void onStop()} aria-label={t("agent.composer.stop")} /></Tooltip>
                        ) : null}
                        {!sending || allowWhileSending || !onStop ? (
                            <Tooltip title={allowWhileSending && sending ? t("agent.composer.sendSteer") : t("agent.composer.send")} placement="top"><Button type="primary" shape="circle" className="!h-10 !w-10 !min-w-10" disabled={!canSubmit} icon={sending && !allowWhileSending ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />} onClick={() => void onSubmit()} aria-label={allowWhileSending && sending ? t("agent.composer.sendSteer") : t("agent.composer.send")} /></Tooltip>
                        ) : null}
                    </div>
                </div>
            </div>
        </div>
    );
}

function AgentModelControls({ models, model, reasoningEffort, onModelChange, onReasoningEffortChange }: { models: AgentModel[]; model: string; reasoningEffort?: AgentReasoningEffort | ""; onModelChange: (model: string) => void; onReasoningEffortChange?: (effort: AgentReasoningEffort) => void }) {
    const { t } = useTranslation();
    const current = models.find((item) => item.model === model) || models[0];
    const efforts = current.supportedReasoningEfforts || [];
    const showReasoning = Boolean(reasoningEffort && efforts.length && onReasoningEffortChange);
    const effortLabel = (effort: AgentReasoningEffort) => t(`agent.composer.effort.${effort}`);
    const [modelOpen, setModelOpen] = useState(false);
    const [reasoningOpen, setReasoningOpen] = useState(false);
    return (
        <div className="flex min-w-0 items-center gap-1">
            <Tooltip title={t("agent.composer.model", { model: current.displayName || current.model })} placement="top" open={modelOpen ? false : undefined}>
                <span className="inline-flex shrink-0">
                    <Select value={model} open={modelOpen} onOpenChange={setModelOpen} onValueChange={onModelChange}>
                        <SelectTrigger hideChevron className="h-9 w-9 min-w-9 justify-center gap-0 rounded-full border-0 bg-transparent px-0 text-xs font-medium shadow-none hover:bg-black/5 focus:ring-0 @min-[660px]:w-auto @min-[660px]:min-w-36 @min-[660px]:max-w-36 @min-[660px]:justify-start @min-[660px]:gap-1.5 @min-[660px]:px-2.5 dark:bg-transparent dark:hover:bg-white/10" aria-label={t("agent.composer.selectModel", { model: current.displayName || current.model })}>
                            <Cpu className="size-3.5 shrink-0 opacity-70" />
                            <span className="hidden min-w-0 flex-1 truncate text-left @min-[660px]:inline">{current.displayName || current.model}</span>
                            <ChevronUp className="hidden size-3 opacity-50 @min-[660px]:block" />
                        </SelectTrigger>
                        <SelectContent data-canvas-no-zoom position="popper" side="top" align="start" sideOffset={6} className="z-[1200] w-64 rounded-xl border border-border/70 bg-popover p-1 shadow-xl">
                            {models.map((item) => <SelectItem key={item.model} value={item.model}>{item.displayName || item.model}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </span>
            </Tooltip>
            {showReasoning ? (
            <Tooltip title={t("agent.composer.reasoning", { effort: effortLabel(reasoningEffort as AgentReasoningEffort) })} placement="top" open={reasoningOpen ? false : undefined}>
                <span className="inline-flex shrink-0">
                    <Select value={reasoningEffort as string} open={reasoningOpen} onOpenChange={setReasoningOpen} onValueChange={(value) => onReasoningEffortChange?.(value as AgentReasoningEffort)}>
                        <SelectTrigger hideChevron className="h-9 w-9 min-w-9 justify-center gap-0 rounded-full border-0 bg-transparent px-0 text-xs font-medium shadow-none hover:bg-black/5 focus:ring-0 @min-[660px]:w-auto @min-[660px]:min-w-[4.5rem] @min-[660px]:justify-start @min-[660px]:gap-1.5 @min-[660px]:px-2.5 dark:bg-transparent dark:hover:bg-white/10" aria-label={t("agent.composer.selectReasoning", { effort: effortLabel(reasoningEffort as AgentReasoningEffort) })}>
                            <Gauge className="size-3.5 opacity-70" />
                            <span className="hidden @min-[660px]:inline">{effortLabel(reasoningEffort as AgentReasoningEffort)}</span>
                            <ChevronUp className="hidden size-3 opacity-50 @min-[660px]:block" />
                        </SelectTrigger>
                        <SelectContent data-canvas-no-zoom position="popper" side="top" align="start" sideOffset={6} className="z-[1200] min-w-32 rounded-xl border border-border/70 bg-popover p-1 shadow-xl">
                            {efforts.map((item) => <SelectItem key={item.reasoningEffort} value={item.reasoningEffort}>{effortLabel(item.reasoningEffort)}</SelectItem>)}
                        </SelectContent>
                    </Select>
                </span>
            </Tooltip>
            ) : null}
        </div>
    );
}

function PermissionModeMenu({ permissionMode, theme, onChange }: { permissionMode: AgentPermissionMode; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onChange: (permissionMode: AgentPermissionMode) => void }) {
    const { t } = useTranslation();
    const permissionOptions: Array<{ key: AgentPermissionMode; title: string; shortTitle: string; description: string; icon: ReactNode }> = [
        { key: "request", title: t("agent.composer.permission.request"), shortTitle: t("agent.composer.permission.request"), description: t("agent.composer.permission.requestDescription"), icon: <ShieldAlert className="size-3.5" /> },
        { key: "automatic", title: t("agent.composer.permission.automatic"), shortTitle: t("agent.composer.permission.automatic"), description: t("agent.composer.permission.automaticDescription"), icon: <ShieldCheck className="size-3.5" /> },
        { key: "full", title: t("agent.composer.permission.full"), shortTitle: t("agent.composer.permission.fullShort"), description: t("agent.composer.permission.fullDescription"), icon: <ShieldOff className="size-3.5" /> },
    ];
    const current = permissionOptions.find((item) => item.key === permissionMode) || permissionOptions[0];
    const [open, setOpen] = useState(false);
    return (
        <Tooltip title={t("agent.composer.permissionLabel", { mode: current.shortTitle })} placement="top" open={open ? false : undefined}>
            <span className="inline-flex shrink-0">
                <Dropdown
                    trigger={["click"]}
                    placement="topLeft"
                    open={open}
                    onOpenChange={setOpen}
                    menu={{
                        items: permissionOptions.map((item) => ({
                            key: item.key,
                            label: <ConfirmationOption icon={item.icon} title={item.title} description={item.description} selected={permissionMode === item.key} />,
                            onClick: () => onChange(item.key),
                        })),
                    }}
                >
                    <button type="button" className="flex h-9 w-9 min-w-9 shrink-0 items-center justify-center gap-0 rounded-full px-0 text-xs font-medium transition hover:bg-black/5 @min-[660px]:h-9 @min-[660px]:w-auto @min-[660px]:min-w-0 @min-[660px]:justify-start @min-[660px]:gap-1.5 @min-[660px]:px-2.5 dark:hover:bg-white/10" style={{ color: permissionMode === "full" ? "#ea580c" : theme.node.text }} aria-label={t("agent.composer.selectPermission", { mode: current.title })}>
                        {current.icon}
                        <span className="hidden @min-[660px]:inline">{current.shortTitle}</span>
                        <ChevronUp className="hidden size-3 opacity-50 @min-[660px]:block" />
                    </button>
                </Dropdown>
            </span>
        </Tooltip>
    );
}

function ToolConfirmationMenu({ confirmTools, theme, onChange }: { confirmTools: boolean; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onChange: (confirmTools: boolean) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const mode = t(confirmTools ? "agent.composer.tools.manual" : "agent.composer.tools.automatic");
    return (
        <Tooltip title={t("agent.composer.tools.label", { mode })} placement="top" open={open ? false : undefined}>
            <span className="inline-flex shrink-0">
                <Dropdown
                    trigger={["click"]}
                    placement="topLeft"
                    open={open}
                    onOpenChange={setOpen}
                    menu={{
                        items: [
                            {
                                key: "manual",
                                label: <ConfirmationOption icon={<Hand className="size-4" />} title={t("agent.composer.tools.manual")} description={t("agent.composer.tools.manualDescription")} selected={confirmTools} />,
                                onClick: () => onChange(true),
                            },
                            {
                                key: "automatic",
                                label: <ConfirmationOption icon={<RefreshCw className="size-4" />} title={t("agent.composer.tools.automatic")} description={t("agent.composer.tools.automaticDescription")} selected={!confirmTools} />,
                                onClick: () => onChange(false),
                            },
                        ],
                    }}
                >
                    <button type="button" className="flex h-9 w-9 min-w-9 shrink-0 items-center justify-center gap-0 rounded-full px-0 text-xs font-medium transition hover:bg-black/5 @min-[660px]:w-auto @min-[660px]:min-w-0 @min-[660px]:justify-start @min-[660px]:gap-1.5 @min-[660px]:px-2.5 dark:hover:bg-white/10" style={{ color: theme.node.text }} aria-label={t("agent.composer.tools.select", { mode })}>
                        {confirmTools ? <Hand className="size-3.5" /> : <RefreshCw className="size-3.5" />}
                        <span className="hidden @min-[660px]:inline">{mode}</span>
                        <ChevronUp className="hidden size-3 opacity-50 @min-[660px]:block" />
                    </button>
                </Dropdown>
            </span>
        </Tooltip>
    );
}

function ConfirmationOption({ icon, title, description, selected }: { icon: ReactNode; title: string; description: string; selected: boolean }) {
    return (
        <div className="flex min-w-64 items-start gap-3 py-1">
            <span className="mt-0.5 shrink-0">{icon}</span>
            <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{title}</span>
                <span className="mt-0.5 block text-xs leading-5 opacity-60">{description}</span>
            </span>
            {selected ? <Check className="mt-0.5 size-4 shrink-0" /> : null}
        </div>
    );
}

/** 选区节点在「会带上…」一栏里的显示名：标题优先，其次内容片段，最后退回类型名。 */
function selectionNodeTitle(node: { type?: string; title?: string; metadata?: Record<string, unknown> }, fallback: string) {
    const title = String(node.title || "").trim();
    if (title) return title.split("\n")[0].trim().slice(0, 24);
    const content = String(node.metadata?.content || "").trim();
    if (content) return content.split("\n")[0].trim().slice(0, 24);
    return node.type || fallback;
}
