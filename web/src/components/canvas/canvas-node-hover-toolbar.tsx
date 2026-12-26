import { useEffect, useMemo, useState, type ReactNode } from "react";
import { App, Dropdown, Modal, Segmented, Tooltip, type MenuProps } from "antd";
import { AudioLines, Captions, Download, Ellipsis, FileText, FolderPlus, Image as ImageIcon, Info, Layers, ListChecks, MessageSquare, Minus, Music2, Plus, RefreshCw, Settings2, Sparkles, Trash2, Ungroup, Upload, Video } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { getNodeDefinition } from "@/lib/canvas/node-registry";
import { formatBytes, getDataUrlByteSize } from "@/lib/image-utils";
import { useCopyText } from "@/hooks/use-copy-text";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from "@/types/canvas";
import type { CanvasNodeToolbarItem } from "@/types/canvas-plugin";
import { ImageToolSettingsModal, type ImageToolbarSettingsTool } from "./canvas-image-toolbar-settings-modal";
import { IMAGE_QUICK_TOOLS_STORAGE_KEY, buildImageToolbarTools, defaultImageQuickToolIds, readImageQuickToolsConfig, type ImageQuickToolId } from "./canvas-image-toolbar-tools";

type CanvasNodeHoverToolbarProps = {
    node: CanvasNodeData | null;
    viewport: ViewportTransform;
    onKeep: (nodeId: string) => void;
    onLeave: () => void;
    onInfo: (node: CanvasNodeData) => void;
    onDecreaseFont: (node: CanvasNodeData) => void;
    onIncreaseFont: (node: CanvasNodeData) => void;
    onToggleDialog: (node: CanvasNodeData) => void;
    onGenerateImage: (node: CanvasNodeData) => void;
    onSpeakText?: (node: CanvasNodeData) => void;
    onRunStoryboard?: (node: CanvasNodeData) => void;
    onUpload: (node: CanvasNodeData) => void;
    onDownload: (node: CanvasNodeData) => void;
    onSaveAsset: (node: CanvasNodeData) => void;
    onMaskEdit: (node: CanvasNodeData) => void;
    onCrop: (node: CanvasNodeData) => void;
    onSplit: (node: CanvasNodeData) => void;
    onUpscale: (node: CanvasNodeData) => void;
    onSuperResolve: (node: CanvasNodeData) => void;
    onAngle: (node: CanvasNodeData) => void;
    onViewImage: (node: CanvasNodeData) => void;
    onReversePrompt: (node: CanvasNodeData) => void;
    onReverseVideoPrompt: (node: CanvasNodeData) => void;
    onRetry: (node: CanvasNodeData) => void;
    onContinueVideo: (node: CanvasNodeData) => void;
    onAddSubtitle: (node: CanvasNodeData) => void;
    onAutoBgmVideo?: (node: CanvasNodeData) => void;
    onAudioToText?: (node: CanvasNodeData) => void;
    onDepthVideo: (node: CanvasNodeData) => void;
    onPublishVideo: (node: CanvasNodeData) => void;
    onUpscaleVideo: (node: CanvasNodeData) => void;
    onSplitScenes: (node: CanvasNodeData) => void;
    onRemakeVideo: (node: CanvasNodeData) => void;
    onToggleFreeResize: (node: CanvasNodeData) => void;
    onDelete: (node: CanvasNodeData) => void;
    onUngroup?: (node: CanvasNodeData) => void;
    extraTools?: CanvasNodeToolbarItem[];
};

type ToolbarTool = CanvasNodeToolbarItem;

const videoShortcuts = new Set(["info", "retry", "edit", "saveAsset", "download", "continueVideo"]);

function videoMenu(tools: ToolbarTool[]): MenuProps {
    const groups = [
        { label: "镜头与画面", ids: ["splitScenes", "remakeVideo", "upscaleVideo", "depthVideo", "reverseVideoPrompt"] },
        { label: "声音与字幕", ids: ["addSubtitle", "autoBgmVideo", "audioToText"] },
        { label: "文件与发布", ids: ["uploadVideo", "publishVideo"] },
    ];
    const remaining = new Map(tools.filter((tool) => !videoShortcuts.has(tool.id)).map((tool) => [tool.id, tool]));
    const items: MenuProps["items"] = [];
    for (const { label, ids } of [...groups, { label: "其他工具", ids: [] }]) {
        const children = [];
        for (const id of ids.length ? ids : remaining.keys()) {
            const tool = remaining.get(id);
            if (!tool) continue;
            remaining.delete(id);
            children.push({ key: id, label: tool.label, icon: tool.icon, title: tool.title, danger: tool.danger, onClick: tool.onClick });
        }
        if (children.length) items.push({ type: "group", label, children });
    }
    return { items, style: { maxHeight: "65vh", overflowY: "auto" } };
}

export function CanvasNodeHoverToolbar({
    node,
    viewport,
    onKeep,
    onLeave,
    onInfo,
    onDecreaseFont,
    onIncreaseFont,
    onToggleDialog,
    onGenerateImage,
    onSpeakText,
    onRunStoryboard,
    onUpload,
    onDownload,
    onSaveAsset,
    onMaskEdit,
    onCrop,
    onSplit,
    onUpscale,
    onSuperResolve,
    onAngle,
    onViewImage,
    onReversePrompt,
    onReverseVideoPrompt,
    onRetry,
    onContinueVideo,
    onAddSubtitle,
    onAutoBgmVideo,
    onAudioToText,
    onDepthVideo,
    onPublishVideo,
    onUpscaleVideo,
    onSplitScenes,
    onRemakeVideo,
    onToggleFreeResize,
    onDelete,
    onUngroup,
    extraTools = [],
}: CanvasNodeHoverToolbarProps) {
    const [quickImageToolIds, setQuickImageToolIds] = useState<ImageQuickToolId[]>(defaultImageQuickToolIds);
    const [showImageToolLabels, setShowImageToolLabels] = useState(false);
    const [draftImageToolIds, setDraftImageToolIds] = useState<ImageQuickToolId[]>(defaultImageQuickToolIds);
    const [draftShowImageToolLabels, setDraftShowImageToolLabels] = useState(false);
    const [imageToolSettingsOpen, setImageToolSettingsOpen] = useState(false);
    const { message } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const copyText = useCopyText();

    useEffect(() => {
        try {
            const stored = window.localStorage.getItem(IMAGE_QUICK_TOOLS_STORAGE_KEY);
            if (!stored) return;
            const parsed = JSON.parse(stored) as unknown;
            const config = readImageQuickToolsConfig(parsed);
            setQuickImageToolIds(config.ids);
            setShowImageToolLabels(config.showLabels);
        } catch {
            window.localStorage.removeItem(IMAGE_QUICK_TOOLS_STORAGE_KEY);
        }
    }, []);

    useEffect(() => {
        setImageToolSettingsOpen(false);
    }, [node?.id]);

    if (!node) return null;

    const activeNode = node;
    const left = viewport.x + (node.position.x + node.width / 2) * viewport.k;
    const top = viewport.y + node.position.y * viewport.k - 14;
    const isImage = node.type === CanvasNodeType.Image;
    const isVideo = node.type === CanvasNodeType.Video;
    const isAudio = node.type === CanvasNodeType.Audio;
    const hasImage = isImage && Boolean(node.metadata?.content);
    const hasVideo = isVideo && Boolean(node.metadata?.content);
    const hasAudio = isAudio && Boolean(node.metadata?.content);
    const isText = node.type === CanvasNodeType.Text;
    const isConfig = node.type === CanvasNodeType.Config;
    const canRetry = node.metadata?.status === "error" && !(isVideo && Boolean(node.metadata?.videoTaskId) && !hasVideo);
    const canQueryVideoTask = isVideo && Boolean(node.metadata?.videoTaskId) && !hasVideo && node.metadata?.status !== "loading";
    const quickImageToolIdSet = new Set(quickImageToolIds);
    const copyImagePrompt = (target: CanvasNodeData) => {
        const prompt = target.metadata?.prompt?.trim();
        if (!prompt) {
            message.warning(t("canvas.nodeToolbar.noPrompt"));
            return;
        }
        copyText(prompt, t("common.promptCopied"));
    };
    const imageTools = buildImageToolbarTools(node, { onUpload, onToggleFreeResize, onMaskEdit, onCrop, onSplit, onUpscale, onSuperResolve, onAngle, onViewImage, onCopyPrompt: copyImagePrompt, onReversePrompt });

    function openImageToolSettings() {
        onKeep(activeNode.id);
        setDraftImageToolIds(quickImageToolIds);
        setDraftShowImageToolLabels(showImageToolLabels);
        setImageToolSettingsOpen(true);
    }

    const hasGenerationDetails = isVideo && Boolean(node.metadata?.generationAccountLabel || node.metadata?.generationAccountId || node.metadata?.generationSteps?.length);
    const deleteTool = { id: "delete", title: t("canvas.nodeToolbar.removeTitle"), label: t("common.delete"), icon: <Trash2 className="size-4" />, onClick: () => onDelete(node), danger: true };
    const baseToolbarTools: ToolbarTool[] = [
        { id: "info", title: hasVideo && hasGenerationDetails ? "视频信息 · 查看生成账号与步骤" : t("canvas.nodeToolbar.infoTitle"), label: t("canvas.nodeToolbar.info"), icon: <Info className="size-4" />, onClick: () => onInfo(node) },
        ...(node.type === CanvasNodeType.Group && onUngroup ? [{ id: "ungroup", title: t("canvas.nodeToolbar.ungroupTitle"), label: t("canvas.nodeToolbar.ungroup"), icon: <Ungroup className="size-4" />, onClick: () => onUngroup(node) }] : []),
        ...(!hasVideo ? [deleteTool] : []),
    ];
    const nodeToolbarTools: ToolbarTool[] = [
        ...(!hasVideo && hasGenerationDetails
            ? [{ id: "generationDetails", title: "查看生成账号与步骤", label: "生成详情", icon: <ListChecks className="size-4" />, onClick: () => onInfo(node) }]
            : []),
        ...(canQueryVideoTask ? [{ id: "queryVideoTask", title: t("canvas.nodeToolbar.queryVideoTaskTitle"), label: t("canvas.nodeToolbar.queryVideoTask"), icon: <RefreshCw className="size-4" />, onClick: () => onRetry(node) }] : []),
        ...(canRetry ? [{ id: "retry", title: t("canvas.nodeToolbar.retryTitle"), label: t("canvas.node.retry"), icon: <RefreshCw className="size-4" />, onClick: () => onRetry(node) }] : []),
        ...(hasImage || hasVideo || isText ? [{ id: "saveAsset", title: t("common.addToAssets"), label: t("canvas.nodeToolbar.saveAsset"), icon: <FolderPlus className="size-4" />, onClick: () => onSaveAsset(node) }] : []),
        ...(hasImage || hasVideo || hasAudio ? [{ id: "download", title: t(hasAudio ? "canvas.nodeToolbar.downloadAudio" : hasVideo ? "canvas.nodeToolbar.downloadVideo" : "canvas.nodeToolbar.downloadImage"), label: t("common.download"), icon: <Download className="size-4" />, onClick: () => onDownload(node) }] : []),
        ...(isVideo ? [{ id: "edit", title: t("common.edit"), label: t("common.edit"), icon: <MessageSquare className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(hasVideo ? [{ id: "publishVideo", title: "预览作品并准备三平台发布文案", label: "作品发布", icon: <Upload className="size-4" />, onClick: () => onPublishVideo(node) }] : []),
        ...(hasVideo ? [{ id: "reverseVideoPrompt", title: "抽关键帧反推视频提示词", label: "反推提示词", icon: <Sparkles className="size-4" />, onClick: () => void onReverseVideoPrompt(node) }] : []),
        ...(hasVideo ? [{ id: "continueVideo", title: "截取尾帧并创建后续视频配置", label: "尾帧续接", icon: <Video className="size-4" />, onClick: () => onContinueVideo(node) }] : []),
        ...(hasVideo ? [{ id: "addSubtitle", title: node.metadata?.subtitleTrack ? "校对字幕文字并从原片重新烧录" : "识别、翻译并烧录字幕", label: node.metadata?.subtitleTrack ? "编辑字幕" : "加字幕", icon: <Captions className="size-4" />, onClick: () => onAddSubtitle(node) }] : []),
        ...(hasVideo && onAutoBgmVideo ? [{ id: "autoBgmVideo", title: "智能看片配乐：根据当前视频画面、氛围与时长自动选曲并混音（说话自动压低音乐）", label: "智能配乐", icon: <Music2 className="size-4" />, onClick: () => onAutoBgmVideo(node) }] : []),
        ...(onAudioToText && (hasVideo || hasAudio) ? [{ id: "audioToText", title: "本地离线识别语音，把说话内容转成文字节点（可做脚本/配音稿/复用）", label: "音频转文字", icon: <FileText className="size-4" />, onClick: () => onAudioToText(node) }] : []),
        ...(hasVideo ? [{ id: "depthVideo", title: "生成黑白深度视频", label: "深度解析", icon: <Layers className="size-4" />, onClick: () => onDepthVideo(node) }] : []),
        ...(hasVideo ? [{ id: "upscaleVideo", title: "视频 AI 超分", label: "视频超分", icon: <ImageIcon className="size-4" />, onClick: () => onUpscaleVideo(node) }] : []),
        ...(hasVideo ? [{ id: "splitScenes", title: "检测切点并拆分视频", label: "镜头拆分", icon: <Video className="size-4" />, onClick: () => onSplitScenes(node) }] : []),
        ...(hasVideo ? [{ id: "remakeVideo", title: "按 10 秒拆分并复刻", label: "拆段复刻", icon: <Video className="size-4" />, onClick: () => onRemakeVideo(node) }] : []),
        ...(isText ? [{ id: "generateImage", title: t("canvas.node.generateImage"), label: t("canvas.node.generate"), icon: <ImageIcon className="size-4" />, onClick: () => onGenerateImage(node) }] : []),
        ...(isText && onSpeakText && (node.metadata?.content || "").trim()
            ? [{ id: "speakText", title: "开口：用本地真人音色把这段文字念出来，生成一个音频节点（本机合成，不联网、不花额度）", label: "开口", icon: <AudioLines className="size-4" />, onClick: () => onSpeakText(node) }]
            : []),
        ...(isText && onRunStoryboard && /\|/.test(node.metadata?.content || "") && (node.metadata?.content || "").includes("画面内容")
            ? [{ id: "runStoryboard", title: "按分镜表逐镜生成首帧（串行，失败会跳过继续）", label: "按表跑全片", icon: <Layers className="size-4" />, onClick: () => onRunStoryboard(node) }]
            : []),
        ...(isConfig ? [{ id: "config", title: t("canvas.configNode.title"), label: t("canvas.configNode.title"), icon: <Settings2 className="size-4" />, onClick: () => onToggleDialog(node) }] : []),
        ...(isText ? [{ id: "decreaseFont", title: t("canvas.nodeToolbar.decreaseFont"), label: t("canvas.nodeToolbar.zoomOut"), icon: <Minus className="size-4" />, onClick: () => onDecreaseFont(node) }] : []),
        ...(isText ? [{ id: "increaseFont", title: t("canvas.nodeToolbar.increaseFont"), label: t("canvas.nodeToolbar.zoomIn"), icon: <Plus className="size-4" />, onClick: () => onIncreaseFont(node) }] : []),
        ...(isImage && !hasImage ? [{ id: "uploadImage", title: t("canvas.nodeToolbar.uploadImage"), label: t("canvas.nodeToolbar.uploadImage"), icon: <Upload className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isVideo ? [{ id: "uploadVideo", title: t(hasVideo ? "canvas.nodeToolbar.replaceVideo" : "canvas.nodeToolbar.uploadVideo"), label: t(hasVideo ? "canvas.nodeToolbar.replaceVideo" : "canvas.nodeToolbar.uploadVideo"), icon: <Video className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(isAudio ? [{ id: "uploadAudio", title: t(hasAudio ? "canvas.nodeToolbar.replaceAudio" : "canvas.nodeToolbar.uploadAudio"), label: t(hasAudio ? "canvas.nodeToolbar.replaceAudio" : "canvas.nodeToolbar.uploadAudio"), icon: <Music2 className="size-4" />, onClick: () => onUpload(node) }] : []),
        ...(hasImage ? imageTools.map((tool) => ({ id: tool.id, title: tool.title, label: tool.label, icon: tool.icon, active: tool.active, onClick: tool.onClick })) : []),
    ];
    const toolbarTools = hasImage ? [...baseToolbarTools, ...nodeToolbarTools].filter((tool) => quickImageToolIdSet.has(tool.id as ImageQuickToolId)) : [...baseToolbarTools, ...nodeToolbarTools, ...extraTools];
    const visibleTools = hasVideo ? toolbarTools.filter((tool) => videoShortcuts.has(tool.id)) : toolbarTools;
    const selectableImageToolbarTools = [...baseToolbarTools, ...nodeToolbarTools].filter((tool) => tool.id !== "retry") as ImageToolbarSettingsTool[];

    const closeImageToolSettings = () => {
        setImageToolSettingsOpen(false);
        onLeave();
    };

    const setDraftImageToolVisible = (id: ImageQuickToolId, visible: boolean) => {
        setDraftImageToolIds((current) => {
            const selected = new Set(current);
            if (visible) selected.add(id);
            else selected.delete(id);
            return selectableImageToolbarTools.filter((tool) => selected.has(tool.id)).map((tool) => tool.id);
        });
    };

    const saveImageToolSettings = () => {
        const config = { ids: draftImageToolIds, showLabels: draftShowImageToolLabels };
        setQuickImageToolIds(config.ids);
        setShowImageToolLabels(config.showLabels);
        window.localStorage.setItem(IMAGE_QUICK_TOOLS_STORAGE_KEY, JSON.stringify(config));
        closeImageToolSettings();
    };

    return (
        <>
            <div
                className={`absolute z-[70] flex -translate-x-1/2 -translate-y-full items-center rounded-2xl border shadow-lg ${hasVideo ? "h-11 max-w-full px-1 text-sm" : "h-12 text-[15px]"}`}
                data-node-toolbar={node.id}
                style={{
                    left: hasVideo ? `clamp(min(50%, 11rem), ${left}px, max(50%, 100% - 11rem))` : left,
                    top, background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item,
                }}
                onMouseEnter={() => onKeep(node.id)}
                onMouseLeave={() => {
                    if (!imageToolSettingsOpen) onLeave();
                }}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
            >
                {visibleTools.map((tool) => (
                    <ToolbarAction key={tool.id} {...tool} compact={hasVideo} showLabel={!hasVideo && (!isImage || showImageToolLabels)} />
                ))}
                {hasVideo ? (
                    <>
                        <span className="mx-1 h-4 w-px" style={{ background: theme.toolbar.border }} />
                        <Dropdown key={node.id} trigger={["click"]} placement="bottomRight" menu={videoMenu(toolbarTools)}>
                            <button type="button" data-canvas-shortcuts-ignore aria-label="更多视频操作" className="flex h-9 items-center gap-1 whitespace-nowrap rounded-lg px-2 hover:bg-black/5 dark:hover:bg-white/10">
                                <Ellipsis className="size-4" />更多
                            </button>
                        </Dropdown>
                        <ToolbarAction {...deleteTool} compact showLabel={false} />
                    </>
                ) : null}
                {hasImage ? <ToolbarAction id="more" title={t("canvas.imageTools.configure")} label={t("canvas.imageTools.more")} icon={<Ellipsis className="size-4" />} active={imageToolSettingsOpen} onClick={openImageToolSettings} showLabel={showImageToolLabels} /> : null}
            </div>
            {hasImage ? (
                <ImageToolSettingsModal
                    open={imageToolSettingsOpen}
                    tools={selectableImageToolbarTools}
                    selectedIds={draftImageToolIds}
                    showLabels={draftShowImageToolLabels}
                    onToggle={setDraftImageToolVisible}
                    onShowLabelsChange={setDraftShowImageToolLabels}
                    onCancel={closeImageToolSettings}
                    onSave={saveImageToolSettings}
                />
            ) : null}
        </>
    );
}

export function CanvasNodeInfoModal({ node, open, onClose }: { node: CanvasNodeData | null; open: boolean; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const { t } = useTranslation();
    const [view, setView] = useState<"info" | "json">("info");
    const imageBytes = node?.type === CanvasNodeType.Image && node.metadata?.content ? getDataUrlByteSize(node.metadata.content) : 0;
    const batchCount = node?.type === CanvasNodeType.Image ? node.metadata?.images?.length || 0 : 0;
    const json = useMemo(() => {
        if (!node) return "";
        return JSON.stringify(
            node,
            (key, value) => {
                if (key === "content" && typeof value === "string" && value.startsWith("data:image/")) {
                    return "[base64 image]";
                }
                return value;
            },
            2,
        );
    }, [node]);

    useEffect(() => {
        if (open) setView("info");
    }, [node?.id, open]);

    const title = (
        <div className="flex items-center justify-between gap-4 pr-12">
            <span>{t("canvas.nodeToolbar.nodeInfo")}</span>
            <Segmented
                size="small"
                value={view}
                onChange={(value) => setView(value as "info" | "json")}
                options={[
                    { label: t("canvas.nodeToolbar.info"), value: "info" },
                    { label: "JSON", value: "json" },
                ]}
            />
        </div>
    );

    return (
        <Modal className="canvas-node-info-modal" title={title} open={open && Boolean(node)} centered footer={null} onCancel={onClose}>
            {node ? (
                <div className="h-[56vh] min-h-[360px] select-text text-sm" data-canvas-shortcuts-ignore>
                    {view === "info" ? (
                        <div className="thin-scrollbar h-full space-y-3 overflow-auto pr-1">
                            <InfoRow label="ID" value={node.id} />
                            <InfoRow label={t("canvas.nodeToolbar.name")} value={node.title || t("canvas.node.untitled")} />
                            <InfoRow label={t("canvas.nodeToolbar.type")} value={node.type === CanvasNodeType.Group ? t("canvas.node.group") : node.type === CanvasNodeType.Config ? t("canvas.configNode.title") : [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text].includes(node.type as CanvasNodeType) ? t(`assets.kinds.${node.type}`) : getNodeDefinition(node.type)?.title || node.type} />
                            <InfoRow label={t("canvas.nodeToolbar.size")} value={`${Math.round(node.width)} x ${Math.round(node.height)}`} />
                            {node.type === CanvasNodeType.Video ? <InfoRow label="视频分辨率" value={node.metadata?.naturalWidth && node.metadata?.naturalHeight ? `${node.metadata.naturalWidth} × ${node.metadata.naturalHeight}` : "未读取到"} /> : null}
                            <InfoRow label={t("canvas.nodeToolbar.position")} value={`${Math.round(node.position.x)}, ${Math.round(node.position.y)}`} />
                            <InfoRow label={t("canvas.nodeToolbar.status")} value={node.metadata?.status || "idle"} />
                            {batchCount > 1 ? <InfoRow label={t("canvas.nodeToolbar.imageGroup")} value={t("canvas.configNode.images", { count: batchCount })} /> : null}
                            {node.metadata?.prompt ? <InfoRow label={t("canvas.configNode.prompt")} value={node.metadata.prompt} /> : null}
                            {node.metadata?.videoTaskId ? <InfoRow label={t("canvas.nodeToolbar.videoTaskId")} value={node.metadata.videoTaskId} /> : null}
                            {node.type === CanvasNodeType.Video && node.metadata?.videoRatio ? <InfoRow label="输出比例" value={node.metadata.videoRatio} /> : null}
                            {node.type === CanvasNodeType.Video && (node.metadata?.generationAccountLabel || node.metadata?.generationAccountId) ? (
                                <InfoRow
                                    label="生成账号"
                                    value={node.metadata.generationAccountLabel && node.metadata.generationAccountId
                                        ? `${node.metadata.generationAccountLabel} · ${node.metadata.generationAccountId.slice(0, 8)}`
                                        : node.metadata.generationAccountLabel || node.metadata.generationAccountId || "未记录"}
                                />
                            ) : null}
                            {node.type === CanvasNodeType.Video && node.metadata?.generationAttempt && node.metadata.generationAttempt > 1 ? <InfoRow label="尝试次数" value={`第 ${node.metadata.generationAttempt} 次`} /> : null}
                            {node.type === CanvasNodeType.Video && node.metadata?.generationSteps?.length ? (
                                <div className="rounded-lg border p-3" style={{ borderColor: theme.node.stroke }}>
                                    <div className="mb-2 font-medium">生成步骤</div>
                                    <ol className="space-y-2">
                                        {node.metadata.generationSteps.map((step, index) => (
                                            <li key={`${step.key}-${step.at || index}-${index}`} className="flex gap-2 text-xs">
                                                <span className={`mt-1 size-1.5 shrink-0 rounded-full ${step.status === "error" ? "bg-red-500" : step.status === "process" ? "bg-blue-500" : "bg-emerald-500"}`} />
                                                <div className="min-w-0">
                                                    <div className="font-medium">{step.label}</div>
                                                    {step.detail ? <div className="mt-0.5 break-words opacity-70">{step.detail}</div> : null}
                                                </div>
                                            </li>
                                        ))}
                                    </ol>
                                </div>
                            ) : null}
                            {imageBytes ? <InfoRow label={t("canvas.nodeToolbar.imageSize")} value={formatBytes(imageBytes)} /> : null}
                            {node.metadata?.errorDetails ? (
                                <div className="rounded-lg border p-3 text-red-400" style={{ borderColor: theme.node.stroke }}>
                                    {node.metadata.errorDetails}
                                </div>
                            ) : null}
                        </div>
                    ) : (
                        <pre className="thin-scrollbar h-full overflow-auto rounded-lg border p-3 text-xs leading-5" style={{ background: theme.node.fill, borderColor: theme.node.stroke, color: theme.node.text }}>
                            {json}
                        </pre>
                    )}
                </div>
            ) : null}
        </Modal>
    );
}

function ToolbarAction({ title, label, icon, onClick, showLabel, compact, active = false, danger = false }: ToolbarTool & { showLabel: boolean; compact?: boolean }) {
    const hasText = showLabel && Boolean(label);
    return (
        <Tooltip title={title} placement="top" mouseEnterDelay={0.2}>
            <button type="button" className={`group relative flex items-center justify-center whitespace-nowrap ${compact ? "size-9" : "h-12 px-1.5"} ${danger ? "text-red-500" : ""}`} onClick={onClick} aria-label={title}>
                <span className={`flex h-9 items-center ${hasText ? "gap-2 px-2.5" : "justify-center px-2"} rounded-lg transition group-hover:bg-black/5 dark:group-hover:bg-white/10 ${active ? "bg-black/5 dark:bg-white/10" : ""}`}>
                    {icon}
                    {hasText ? <span>{label}</span> : null}
                </span>
            </button>
        </Tooltip>
    );
}

function InfoRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-3">
            <span className="opacity-50">{label}</span>
            <span className="min-w-0 whitespace-pre-wrap break-words">{value}</span>
        </div>
    );
}
