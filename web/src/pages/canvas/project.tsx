import { videoCapacity } from "@/lib/muse-account-health";
import { shotWarnings } from "@/lib/canvas/direction-brief";
import { StudioRail, StartStudio, type Mode as StudioMode } from "./director-studio";
import { museMotion } from "@/lib/canvas/muse-motion";
import { inspectFrames } from "@/lib/canvas/frame-check";
import { readAgentEngine, type AgentEngine } from "@/lib/agent/agent-engine";
import { creatorBrief, creatorMemoryKey, reviewProductClip } from "@/lib/canvas/product-creator";
import { compareShots, computeShotSignature } from "@/lib/canvas/shot-consistency";

import type { CanvasSubtitleRequest } from "@/lib/canvas/canvas-agent-ops";

type SubtitleRatio = "keep" | "9:16" | "1:1" | "16:9";
import { SubtitleAppearancePanel } from "@/components/canvas/subtitle-appearance-panel";
import { SubtitleEditor } from "@/components/canvas/subtitle-editor";
import { applySubtitleTextEdits, prepareEditableSubtitleCues, renderEditableSubtitleTrack, validateEditableSubtitleCues, type EditableSubtitleCue, type EditableSubtitleTrack } from "@/lib/subtitle-track";
import { DEFAULT_SUBTITLE_APPEARANCE, normalizeSubtitleAppearance, type SubtitleAppearance, type SubtitleStyleKey } from "@/lib/subtitle-appearance";
type SubtitleMode = "original" | "translate" | "burn" | "originalBurn";

function localVoiceLabel(name: string, customLabels: Record<string, string> = {}) {
    const labels: Record<string, string> = {
        xiaoni: "晓妮 · 本地女声",
        "ref-05": "本地真人 05 · 清亮",
        "ref-11": "本地真人 11 · 沉稳",
        "ref-12": "本地真人 12 · 低柔",
    };
    return customLabels[name] || labels[name] || `本地音色 · ${name.replace(/^local-/, "")}`;
}
import { ShotConsistencyModal, type ConsistencyRow } from "@/components/canvas/shot-consistency-modal";
import type { TimelineClip, TimelineExportOptions, TimelineMusic, TimelineRatio, TimelineVoice } from "@/components/canvas/video-composition-types";
import { PublicationDialog } from "./publication-dialog";
import type { PublicationPlatform } from "@/services/api/publication";
import { useBackgroundRemake, remakeCommand, remakeFilm } from "./use-background-remake";
import { computeMediaSize, inferMediaScale, computeVideoSize, inferVideoRatio, videoRatioOptions } from "@/lib/media-size";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Group, Video } from "lucide-react";
import { saveAs } from "file-saver";
import { useTranslation } from "react-i18next";

import { requestEdit, requestGeneration, requestImageQuestion, resumeImageTask } from "@/services/api/image";
import { toChineseErrorMessage } from "@/services/api/api-error";
import { requestAudioGeneration, storeGeneratedAudio } from "@/services/api/audio";
import { warmLocalDictation } from "@/services/api/local-asr";
import { extractLocalSubtitles, formatSubtitleSrt, translateSubtitleCues, translateBilingualSubtitleCues, type SubtitleCue } from "@/services/api/subtitle-translation";
import { createVideoGenerationTask, isVideoTaskFailed, storeGeneratedVideo, waitForVideoGenerationTask, type StoredVideoFile } from "@/services/api/video";
import { defaultConfig, useConfigStore, useEffectiveConfig, resolveModelRequestConfig, resolveModelScript, boolConfig, modelCapabilityOf, selectableModelsByCapability } from "@/stores/use-config-store";
import { ensureImagePreview, resolveImageUrl, uploadImage } from "@/services/image-storage";
import { resolveMediaUrl, getMediaBlob, setMediaBlob, uploadMediaFile, type UploadedFile } from "@/services/file-storage";
import { getImageBlob } from "@/services/image-storage";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { blobToRenderDataUrl } from "@/lib/image-data-url";
import { warmLocalVoice } from "@/lib/local-voice-warmup";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { useAssetStore } from "@/stores/use-asset-store";
import { useCanvasSidePanelStore } from "@/stores/use-canvas-side-panel-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "@/lib/canvas/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";
import { avoidResizedResultOverlap, placeGeneratedResult, VIDEO_NODE_MAX_HEIGHT, VIDEO_NODE_MAX_WIDTH } from "@/lib/canvas/generated-layout";
import { captureVideoFrame, type VideoFramePosition } from "@/lib/canvas/canvas-video-frame";
import { App, Button, Input, InputNumber, Modal, Radio, Segmented, Select, Slider, Switch } from "antd";
import { ModelPicker } from "@/components/model-picker";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "@/constant/canvas";
import { ActiveConnectionPath, ConnectionPath } from "@/components/canvas/canvas-connections";
import { RemakeFramesModal } from "@/components/canvas/remake-frames-modal";
import type { RemakeJob } from "../../../local/remake-types";
import { moodInstruction, parseTimelineSheet, type VoicePerformanceStyle } from "../../../local/voice-script";
import { CanvasConfigComposer } from "@/components/canvas/canvas-config-composer";
import { CHARACTER_REFERENCE_TIPS, buildCharacterLockPrompt } from "@/lib/canvas/character-lock-prompt";
import { captureVideoCover, captureVideoGrid, fetchAsDataUrl } from "@/lib/canvas/video-frames";
import { createVideoPosterQueue } from "@/lib/canvas/video-poster-queue";
import { parseStoryboardMarkdown, shotToPrompt } from "@/lib/canvas/storyboard";
import { expandCharacterMentions } from "@/lib/canvas/character-mentions";
import { CanvasConfigNodePanel } from "@/components/canvas/canvas-config-node-panel";
import { CanvasNodeContextMenu } from "@/components/canvas/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "@/components/canvas/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "@/components/canvas/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "@/components/canvas/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "@/components/canvas/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "@/components/canvas/canvas-node-upscale-dialog";
import { buildNodeGenerationContext, buildNodeGenerationInputs, buildNodeResponseMessages, hydrateNodeGenerationContext, type NodeGenerationInput } from "@/components/canvas/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "@/components/canvas/canvas-node-hover-toolbar";
import { CanvasSelectionToolbar } from "@/components/canvas/canvas-selection-toolbar";
import { InfiniteCanvas } from "@/components/canvas/infinite-canvas";
import { Minimap } from "@/components/canvas/canvas-mini-map";
import { CanvasNode } from "@/components/canvas/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode } from "@/components/canvas/canvas-node-prompt-panel";
import { CanvasToolbar } from "@/components/canvas/canvas-toolbar";
import { organizeLayout } from "@/lib/canvas/organize-layout";
import { REMAKE_PROMPT_STORAGE_KEY, REMAKE_VIDEO_PROMPT, resolveRemakePrompt } from "@/lib/canvas/remake-prompt-template";
import { AssetPickerModal, type InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { FlowMusicDialog } from "@/components/canvas/flow-music-dialog";
import { FILM_GENRE_OPTIONS, FILM_PREMISE_PRESETS, FILM_VISUAL_STYLE_OPTIONS, assembleCinemaPrompt, buildCharacterTurnaroundPrompt, buildDirectorPlanPrompt, buildFilmNarration, buildSceneConceptPrompt, buildSegmentShots, buildStoryKeyframePrompt, buildTurnaroundPromptsFromPlan, buildVideoBgmDirectorPrompt, buildVideoBgmProfile, defaultTransitionForGenre, detectFilmGenre, enrichDirectorShots, genreBgmKeyword, parseDirectorPlan, parseVideoBgmDirectorPlan, pickBestBgmTrack, pickRandomFilmPreset, resolvePoolConcurrency, runWithConcurrency, type BgmCandidate, type DirectorPlan, type DirectorShot, type FilmGenre, type FilmGenreChoice, type FilmVisualStyle, type RandomFilmPreset } from "@/lib/canvas/auto-short-film";
import { DirectorStoryboardBoard, type StoryboardCardState } from "@/components/canvas/director-storyboard-board";
import { applyCustomLyricsToSegments, buildMusicDirectorPrompt, buildMusicFallbackPlan, buildMusicKeyframePrompt, buildMusicStitchPlan, pickRandomMvPreset, RANDOM_MV_POOL, type MusicAnalysisData, type MusicCue, type MusicVideoMode } from "@/lib/canvas/music-video";
import { MusicVideoPanel } from "@/components/canvas/music-video-panel";
import {
    buildProductBriefExtras,
    charmCampaign,
    buildProductKeyframePrompt,
    buildProductMotionPrompt,
    buildProductProductionParams,
    productVoiceDirection,
    buildProductRecognizePrompt,
    buildProductTvcDirectorPrompt,
    buildProductTvcFallbackPlan,
    buildProductTvcNarrationPrompt,
    detectProductCategory,
    parseProductRecognition,
    pickRandomTvcPreset,
    randomizeProductBrief,
    type ProductCategory,
    type ProductTvcTone,
} from "@/lib/canvas/product-tvc";
import { ProductTvcPanel } from "@/components/canvas/product-tvc-panel";
import { FilmSelectDialog, type FilmSegmentCandidates } from "@/components/canvas/film-select-dialog";
import { FilmRemixModal, type FilmRemixResult } from "@/components/canvas/film-remix-modal";
import { ViralCloneModal } from "@/components/canvas/viral-clone-modal";
import { buildRoleReplacementPrompt, type RoleReplacementFacePolicy, type RoleReplacementStyle, type RoleReplacementVariation, type ViralCloneTargetType } from "@/lib/canvas/viral-clone";
import { BatchFilmQueueModal } from "@/components/canvas/batch-film-queue-modal";
import { buildEvidenceProductVariants, buildProductMatrixVariants, formatEvidenceSocialDoc, formatMatrixSocialDoc } from "@/lib/canvas/product-matrix";
import {
    buildNextEpisodePremise,
    loadSeriesSnapshots,
    saveSeriesSnapshot,
    type FilmRemixRecipe,
    type SeriesEpisodeSnapshot,
} from "@/lib/canvas/series-continuation";
import { allMuseVideoLimited, createBatchFilmStore, type BatchFilmQueueItem } from "@/stores/use-batch-film-store";
import { museDailyLimit, museWeeklyVideoLimit, takeRounds } from "@/lib/canvas/muse-rounds";
import { productBatches, resumeState } from "@/lib/canvas/product-resume";
import { CanvasJobCapsule } from "@/components/canvas/canvas-job-capsule";
import { FreeBgmDialog } from "@/components/canvas/free-bgm-dialog";
import { PromoFilmDialog, type MediaPickerMode, type MediaPickerResult, type PromoFilmItem } from "@/components/canvas/promo-film-dialog";
import { CaptionFilmDialog, VoiceScriptDialog, type CaptionConfirmPayload, type VoiceScriptConfirmPayload } from "@/components/canvas/script-media-dialogs";
import { DoubaoVoiceDialog } from "@/components/canvas/doubao-voice-dialog";
import { useCanvasJobsStore } from "@/stores/canvas/use-canvas-jobs-store";
import { CanvasSidePanel } from "@/components/canvas/canvas-side-panel";
import { CanvasZoomControls } from "@/components/canvas/canvas-zoom-controls";
import { useAgentStore } from "@/stores/use-agent-store";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useAgentBridge } from "@/pages/canvas/hooks/use-agent-bridge";
import { usePluginHost } from "@/pages/canvas/hooks/use-plugin-host";
import { buildNodeMentionReferences, getGroupResourceNodes, isCanvasReferenceNode, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { exportCanvasProjects } from "@/lib/canvas/canvas-export";
import { applyNodeConfigPatch, audioMetadata, buildAudioGenerationMetadata, buildImageGenerationMetadata, createCanvasNode, imageMetadata, videoMetadata } from "@/lib/canvas/canvas-node-factory";
import { applyGroupSelection, applyUngroupSelection, canGroupSelectedNodes, canUngroupSelectedNodes, collectGroupMemberNodes, findContainingGroupId, findGroupDropTarget, focusViewportForNode, getConnectionTargetAnchor, getGroupWrapRect, nodeBounds, normalizeConnection, snapNodesIntoGroup } from "@/lib/canvas/canvas-node-geometry";
import {
    audioExtension,
    buildAngleLabel,
    buildAnglePrompt,
    buildGenerationConfig,
    findRetrySourceNode,
    generationReferenceUrls,
    getGenerationCount,
    getInputSummary,
    hasResumableVideoTask,
    hydrateAssistantImages,
    hydrateCanvasImages,
    imageExtension,
    isAudioFile,
    isGenerationCanceled,
    resetInterruptedGeneration,
    resolveMetadataReferences,
    sourceNodeReferenceImages,
} from "@/lib/canvas/canvas-generation-helpers";
import { getNodeDefinition, isBuiltinNodeType as isBuiltinType, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { registerBuiltinNodes } from "@/components/canvas/nodes/builtin-nodes";
import { CanvasTasksModal } from "@/components/canvas/canvas-tasks-modal";
import { groupCanvasTasks } from "@/lib/canvas/canvas-tasks";
import { CanvasPluginManagerModal } from "@/components/canvas/canvas-plugin-manager-modal";
import { CanvasRefreshShell } from "@/components/canvas/canvas-refresh-shell";
import { CanvasTopBar } from "@/components/canvas/canvas-top-bar";
import { ConnectionCreateMenu, NodeCreateMenu, type PendingConnectionCreate } from "@/components/canvas/canvas-create-menus";
import {
    CanvasNodeType,
    type CanvasAssistantImage,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasNodeData,
    type CanvasNodeImage,
    type CanvasNodeText,
    type CanvasNodeMetadata,
    type CanvasNodeTypeId,
    type ConnectionHandle,
    type ContextMenuState,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "@/types/canvas";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

// Register built-in nodes in the shared registry once when the module loads.
registerBuiltinNodes();

const CONTINUE_VIDEO_PROMPT = `以上一段视频的最后一帧作为本段首帧，无缝续拍下一段情节。
【衔接】首帧与上一段尾帧完全一致，人物姿态、动作和运动方向连续，不跳帧、不切镜、不突变。
【一致性】人物的长相、发型、妆容、服装、道具，以及场景、光线、色调、画风与上一段保持一致。
【镜头】延续上一段的机位、景别和运镜节奏，可以自然推进，但不做突兀转场。
【内容】情节合理往下发展，不添加新的人物、物品、文字、字幕或水印。
【对白】如有台词、对白或旁白，统一用标准普通话：发音自然清楚，不带任何地方口音或方言腔调，也不要播音腔。`;

/**
 * 从节点上取回二进制。
 *
 * 画布把图片存在 image_files 库、音频视频存在 media_files 库，键前缀分别是 image: / audio: / video:。
 * 混用会拿到 null —— 之前「封面」在真实界面上报「这张图读不出来」就是踩的这里，
 * 单测里给的是 Blob 直传，走不到这段，所以测不出来。
 */
async function readStoredBlob(storageKey?: string, fallbackUrl?: string) {
    if (storageKey) {
        const blob = storageKey.startsWith("image:") ? await getImageBlob(storageKey) : await getMediaBlob(storageKey);
        if (blob) return blob;
    }
    if (!fallbackUrl) return null;
    try {
        const response = await fetch(fallbackUrl);
        return response.ok ? await response.blob() : null;
    } catch {
        return null;
    }
}

/**
 * 尾帧续接分析只看得清构图和人物，不需要原始分辨率。
 * 而且两张图分开传会让模型反复「看图→规划」直到超时（实测 >110 秒）；
 * 拼成一张（左首帧、右尾帧、640px 边）后稳定在 40 秒左右。
 */
async function composeStoryFrame(first: Blob, last: Blob, edge = 640) {
    const [head, tail] = await Promise.all([createImageBitmap(first), createImageBitmap(last)]);
    const fit = (bitmap: ImageBitmap) => {
        const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
        return { width: Math.max(1, Math.round(bitmap.width * scale)), height: Math.max(1, Math.round(bitmap.height * scale)) };
    };
    const a = fit(head), b = fit(tail);
    const canvas = document.createElement("canvas");
    canvas.width = a.width + 16 + b.width;
    canvas.height = Math.max(a.height, b.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("浏览器不支持画布，无法拼合首尾帧");
    context.fillStyle = "#111";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(head, 0, 0, a.width, a.height);
    context.drawImage(tail, a.width + 16, 0, b.width, b.height);
    head.close?.();
    tail.close?.();
    return canvas.toDataURL("image/jpeg", 0.85);
}
/** 隐私模式下 localStorage 可能直接抛错，读不到就按「没存过」处理。 */
function readRemakePromptStorage() {
    try { return localStorage.getItem(REMAKE_PROMPT_STORAGE_KEY); } catch { return null; }
}

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

type CanvasGenerationRequest = {
    targetNodeId: string;
    originNodeId: string;
    runningNodeId: string;
    controller: AbortController;
};

// Stable empty reference array prevents `... || []` from invalidating CanvasNode's React.memo on every render.
const EMPTY_REFERENCES: CanvasResourceReference[] = [];
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const nativeNodeTypes = new Set<string>(Object.values(CanvasNodeType));
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

async function readProductReference(file: File | null, node?: CanvasNodeData) {
    if (file) return blobToRenderDataUrl(file, 960);
    if (node?.metadata?.storageKey) {
        const blob = await getImageBlob(node.metadata.storageKey);
        if (blob) return blobToRenderDataUrl(blob, 960);
    }
    const src = node?.metadata?.content;
    if (src) {
        if (/^data:image\//.test(src)) return src;
        const res = await fetch(src);
        if (res.ok) return blobToRenderDataUrl(await res.blob(), 960);
    }
    throw new Error("未能读取商品图，请返回选择原图");
}

function applyGeneratedVideo(item: CanvasNodeData, video: UploadedFile, extra: CanvasNodeData["metadata"] = {}, nodes: readonly CanvasNodeData[] = []): CanvasNodeData {
    const videoSize = fitNodeSize(video.width || item.width, video.height || item.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
    const traced = video as StoredVideoFile;
    const diagnostics = traced.generationDiagnostics;
    const traceMetadata: CanvasNodeData["metadata"] = diagnostics
        ? {
              ...(traced.videoTaskId ? { videoTaskId: traced.videoTaskId } : {}),
              ...(diagnostics.account ? { generationAccountId: diagnostics.account } : {}),
              ...(diagnostics.accountLabel ? { generationAccountLabel: diagnostics.accountLabel } : {}),
              ...(diagnostics.attempt != null ? { generationAttempt: diagnostics.attempt } : {}),
              ...(diagnostics.queueElapsed != null ? { generationQueueElapsed: diagnostics.queueElapsed } : {}),
              ...(diagnostics.elapsed != null ? { generationElapsed: diagnostics.elapsed } : {}),
              ...(diagnostics.totalElapsed != null ? { generationTotalElapsed: diagnostics.totalElapsed } : {}),
              ...(diagnostics.steps?.length ? { generationSteps: diagnostics.steps } : {}),
          }
        : {};
    const result = {
        ...item,
        width: videoSize.width,
        height: videoSize.height,
        position: { x: item.position.x + item.width / 2 - videoSize.width / 2, y: item.position.y + item.height / 2 - videoSize.height / 2 },
        metadata: { ...item.metadata, ...videoMetadata(video), ...traceMetadata, ...extra },
    };
    return avoidResizedResultOverlap(nodes, result);
}

function filmShotDuration(model: string, seconds: 5 | 6 | 8 | 10 | 15 | 20 | 30) {
    if (!/muse/i.test(model)) return seconds;
    return seconds === 5 ? 6 : seconds === 8 ? 10 : seconds;
}

export default function CanvasPage() {
    const { id } = useParams();
    return <ProjectWorkspace key={id} />;
}

function ProjectWorkspace() {
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage />;
}

function measureFocusFrame(container: HTMLDivElement | null, nodeId: string) {
    if (!container) return {};
    const nodeRect = container.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`)?.getBoundingClientRect();
    const panelRect = container.querySelector<HTMLElement>(`[data-node-id="${nodeId}"] [data-node-panel]`)?.getBoundingClientRect();
    const toolbarRect = document.querySelector<HTMLElement>(`[data-node-toolbar="${nodeId}"]`)?.getBoundingClientRect();
    const dockRect = document.querySelector<HTMLElement>("[data-canvas-bottom-toolbar]")?.getBoundingClientRect();
    const below = nodeRect && panelRect ? panelRect.bottom - nodeRect.bottom : 0;
    const above = nodeRect && toolbarRect ? nodeRect.top - toolbarRect.top : 0;
    return { above, below, bottomInset: dockRect && below > 0 ? Math.max(0, container.getBoundingClientRect().bottom - dockRect.top) : 0 };
}

function InfiniteCanvasPage() {
    const { message, modal } = App.useApp();
    const { t } = useTranslation();
    // Subscribe to the registry version so plugin registration changes rerender the canvas.
    const nodeRegistryVersion = useNodeRegistryVersion((state) => state.version);
    const params = useParams<{ id: string }>();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const projectId = params.id || "";
    // 首页「自动发布」入口：进入画布后直接展开发布面板
    useEffect(() => {
        if (searchParams.get("panel") !== "publish") return;
        useCanvasSidePanelStore.getState().setTab("publish");
        useCanvasSidePanelStore.getState().openPanel();
    }, [searchParams]);
    const localAgentConnected = useAgentStore((state) => state.connected);
    const localAgentActivity = useAgentStore((state) => state.activity);
    const localAgentEnabled = useAgentStore((state) => state.enabled);
    const fragmentBootstrap = useAgentStore((state) => state.fragmentBootstrap);
    const agentPanelOpen = useAgentStore((state) => state.panelOpen);
    const toggleAgentPanel = useAgentStore((state) => state.togglePanel);
    const openAgentPanel = useAgentStore((state) => state.openPanel);
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
const loadedProjectIdRef = useRef<string | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        // Keyed by node id so drag frames look positions up in O(1) instead of scanning the array per node.
        initialSelectedNodes: Map<string, { x: number; y: number }>;
        movedIds: Set<string>;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        startX: 0,
        startY: 0,
        initialSelectedNodes: new Map(),
        movedIds: new Set(),
    });

    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    // 「15 秒片」要用本机的 Guanmo Studio：没装就整个入口都不显示，别给客户一个必然失败的按钮
    const [studioReady, setStudioReady] = useState(false);
    useEffect(() => {
        let alive = true;
        void fetch("/guanmo/health", { cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null))
            .then((health: { ready?: boolean } | null) => {
                if (alive) setStudioReady(Boolean(health?.ready));
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, []);
    const addAsset = useAssetStore((state) => state.addAsset);
    const updateAsset = useAssetStore((state) => state.updateAsset);
    const removeAsset = useAssetStore((state) => state.removeAsset);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    // 画布切换器要的轻量列表：只取标题和节点数。
    // 注意：zustand selector 里绝不能 .map() 出新数组 —— 每次返回新引用会让 useSyncExternalStore
    // 认为状态一直在变，直接触发 "Maximum update depth exceeded" 白屏（v0.22.8 就翻在这）。
    // 先拿稳定引用，再在 useMemo 里派生。
    const allProjects = useCanvasStore((state) => state.projects);
    const projectOptions = useMemo(() => allProjects.map((project) => ({ id: project.id, title: project.title, nodeCount: project.nodes.length })), [allProjects]);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("pan");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [publishVideoNode, setPublishVideoNode] = useState<CanvasNodeData | null>(null);
    const [publishPlatforms, setPublishPlatforms] = useState<PublicationPlatform[] | undefined>(undefined);
    const [tasksOpen, setTasksOpen] = useState(false);
    const [charactersOpen, setCharactersOpen] = useState(false);
    const [flowMusicOpen, setFlowMusicOpen] = useState(false);
    const [freeBgmOpen, setFreeBgmOpen] = useState(false);
    const [mediaPickerMode, setMediaPickerMode] = useState<MediaPickerMode | null>(null);
    const [voiceScriptOpen, setVoiceScriptOpen] = useState(false);
    const [doubaoVoiceOpen, setDoubaoVoiceOpen] = useState(false);
    const [captionDialogOpen, setCaptionDialogOpen] = useState(false);
    const [autoFilmOpen, setAutoFilmOpen] = useState(false);
    const [autoFilmMode, setAutoFilmMode] = useState<"story" | "music" | "product">("story");
    const [tvcProductName, setTvcProductName] = useState("");
    const [tvcSellingPoints, setTvcSellingPoints] = useState("");
    const [tvcScene, setTvcScene] = useState("");
    const [tvcAudience, setTvcAudience] = useState("");
    const [tvcSlogan, setTvcSlogan] = useState("");
    const [tvcAppearance, setTvcAppearance] = useState("");
    const [tvcCategory, setTvcCategory] = useState<ProductCategory>("auto");
    const [tvcTone, setTvcTone] = useState<ProductTvcTone>("luxury");
    const [tvcImageFile, setTvcImageFile] = useState<File | null>(null);
    const [tvcImageNodeId, setTvcImageNodeId] = useState("");
    const [tvcPreviewUrl, setTvcPreviewUrl] = useState("");
    const [ugc, setUgc] = useState(false);
    const [liveCut, setLiveCut] = useState(false);
    const [showStudio,setShowStudio]=useState(true);
    const [inspectProduct,setInspectProduct]=useState(false);
    const [autoReview, setAutoReview] = useState(false);
    const [creatorMemory, setCreatorMemory] = useState(() => localStorage.getItem(creatorMemoryKey) || "");
    const [memoryDraft, setMemoryDraft] = useState(creatorMemory);
    const creatorNotes = creatorBrief(ugc, creatorMemory, liveCut);
    const [showProductAudio, setShowProductAudio] = useState(false);
    function editProductBrief<T>(setter: (value: T) => void, value: T) {
        setter(value);
        setAutoDirectorPlan(null);
        setBoardCards([]);
    }
    const [tvcRecognizing, setTvcRecognizing] = useState(false);
    const [tvcRecognizeNote, setTvcRecognizeNote] = useState("");
    const [mvMode, setMvMode] = useState<MusicVideoMode>("story");
    const [mvTrackName, setMvTrackName] = useState("");
    const [mvTrackFile, setMvTrackFile] = useState<File | null>(null);
    const [mvTrackNodeId, setMvTrackNodeId] = useState("");
    const [mvAnalysis, setMvAnalysis] = useState<MusicAnalysisData | null>(null);
    const [mvStartOffsetSec, setMvStartOffsetSec] = useState(0);
    const [mvAnalyzing, setMvAnalyzing] = useState(false);
    const [mvCustomLyrics, setMvCustomLyrics] = useState("");
    const [mvBurnLyrics, setMvBurnLyrics] = useState(false);
    const [mvGenerateKeyframes, setMvGenerateKeyframes] = useState(true);
    const [museReadyCount, setMuseReadyCount] = useState(0);
    const [museVideoCount, setMuseVideoCount] = useState<number | null>(null);
    const [boardOpen, setBoardOpen] = useState(false);
    const [boardCards, setBoardCards] = useState<StoryboardCardState[]>([]);
    const [boardBatchGenerating, setBoardBatchGenerating] = useState(false);
    const [autoPremise, setAutoPremise] = useState("");
    const [autoImageModel, setAutoImageModel] = useState(effectiveConfig.imageModel || effectiveConfig.model || "");
    const [autoVideoModel, setAutoVideoModel] = useState(effectiveConfig.videoModel || "");
    const [autoSegments, setAutoSegments] = useState(6);
    const [autoShotSeconds, setAutoShotSeconds] = useState<5 | 6 | 8 | 10 | 15 | 20 | 30>(6);
    const [autoTakes, setAutoTakes] = useState(3);
    const [autoPickBeforeStitch, setAutoPickBeforeStitch] = useState(true);
    const [autoRatio, setAutoRatio] = useState<"9:16" | "16:9" | "1:1">("16:9");
    const [autoGenre, setAutoGenre] = useState<FilmGenreChoice>("auto");
    const [autoVisualStyle, setAutoVisualStyle] = useState<FilmVisualStyle>("realistic");
    const [autoTransition, setAutoTransition] = useState<"auto" | "none" | "fade" | "dissolve">("auto");
    const [autoSceneRefMode, setAutoSceneRefMode] = useState<string>("none"); // "none" | "auto" | canvasNodeId
    const [autoSceneLocalFile, setAutoSceneLocalFile] = useState<File | null>(null);
    const autoSceneFileRef = useRef<HTMLInputElement | null>(null);
    const autoScriptFileRef = useRef<HTMLInputElement | null>(null);
    const autoCharFileRef = useRef<HTMLInputElement | null>(null);
    const autoCharUploadTargetRef = useRef<string>("");
    const [autoCharacters, setAutoCharacters] = useState<Array<{ id: string; name: string; desc: string; nodeId: string; localFile?: File }>>([
        { id: "char-1", name: "主角", desc: "", nodeId: "" },
        { id: "char-2", name: "对手", desc: "", nodeId: "" },
    ]);
    const [filmSelectOpen, setFilmSelectOpen] = useState(false);
    const [filmSelectSegments, setFilmSelectSegments] = useState<FilmSegmentCandidates[]>([]);
    const [filmRemixOpen, setFilmRemixOpen] = useState(false);
    const [filmRemixRecipe, setFilmRemixRecipe] = useState<FilmRemixRecipe | null>(null);
    const [viralCloneOpen, setViralCloneOpen] = useState(false);
    const [viralCloneInitialTargetType, setViralCloneInitialTargetType] = useState<ViralCloneTargetType>("product");
    const [batchQueueOpen, setBatchQueueOpen] = useState(false);
    const [seriesSnapshots, setSeriesSnapshots] = useState<SeriesEpisodeSnapshot[]>(() => loadSeriesSnapshots(projectId));
    const batchPausedRef = useRef(false);
    const wakeBatch = useRef<(() => void) | null>(null);
    const useBatchFilmStore = useMemo(() => createBatchFilmStore(projectId), [projectId]);
    useEffect(() => () => { batchPausedRef.current = true; wakeBatch.current?.(); }, []);
    const batchQueueCount = useBatchFilmStore((s) => s.items.filter((i) => i.status === "queued" || i.status === "running" || i.status === "picking" || i.status === "waiting_quota").length);
    const filmSelectContextRef = useRef<{
        batch?: BatchFilmQueueItem;
        sceneText: string;
        shots: DirectorShot[];
        genre: FilmGenre;
        startX: number;
        startY: number;
        imgWidth: number;
        jobId: string;
        directorPlan: DirectorPlan | null;
        musicCtx?: {
            trackFile: File | null;
            trackNodeId: string;
            trackName: string;
            analysis: MusicAnalysisData;
            startOffsetSec: number;
            customCues: MusicCue[];
            burnLyrics: boolean;
            mvMode: MusicVideoMode;
        };
    } | null>(null);
    const [autoMusicNodeId, setAutoMusicNodeId] = useState<string>("");
    const [autoMatchBgm, setAutoMatchBgm] = useState(true);
    const [autoBurnSubtitles, setAutoBurnSubtitles] = useState(true);
    // 配音模式：none=保留视频原生口型对白与环境声；ai=按「角色（语气）：台词」自动分音色合成；custom=复用画布音频或本地上传配音。
    // 配音与电影配乐现已支持三轨同混（原片环境声 + 清晰人声配音 + 自动闪避 BGM），不再互斥。
    const [autoVoiceMode, setAutoVoiceMode] = useState<"none" | "ai" | "custom">("none");
    const [autoVoiceEngine, setAutoVoiceEngine] = useState<"auto" | "cosy" | "edge">("auto");
    const [autoVoiceId, setAutoVoiceId] = useState<string>("");
    const [autoVoiceStyle, setAutoVoiceStyle] = useState<VoicePerformanceStyle>("cinematic");
    const [autoVoiceSpeed, setAutoVoiceSpeed] = useState<number>(1);
    const [autoVoiceAmbient, setAutoVoiceAmbient] = useState<number>(0);
    const [autoVoiceNodeId, setAutoVoiceNodeId] = useState<string>("");
    const [autoVoiceLocalFile, setAutoVoiceLocalFile] = useState<File | null>(null);
    const [autoRoleVoices, setAutoRoleVoices] = useState<Record<string, string>>({});
    const [autoSubtitleStyle, setAutoSubtitleStyle] = useState<string>("outline");
    const [autoIntroTitle, setAutoIntroTitle] = useState<string>("");
    const [autoOutroFade, setAutoOutroFade] = useState<boolean>(true);
    const [autoLetterbox, setAutoLetterbox] = useState<boolean>(false);
    type SmartFilmTemplate = {
        id: string;
        name: string;
        visualStyle: FilmVisualStyle;
        genre: FilmGenreChoice;
        ratio: "9:16" | "1:1" | "16:9";
        segments: number;
        shotSeconds: 5 | 6 | 8 | 10 | 15 | 20 | 30;
        takes: number;
        transition: "auto" | "fade" | "dissolve" | "none";
        sceneRefMode: string;
        characters: Array<{ id: string; name: string; desc: string; nodeId: string }>;
        voiceMode: "none" | "ai" | "custom";
        voiceEngine: "auto" | "cosy" | "edge";
        voiceId: string;
        voiceStyle?: VoicePerformanceStyle;
        roleVoices: Record<string, string>;
        voiceSpeed: number;
        voiceAmbient: number;
        subtitleStyle: string;
        outroFade: boolean;
        letterbox: boolean;
    };
    const [autoTemplates, setAutoTemplates] = useState<SmartFilmTemplate[]>(() => {
        try {
            const raw = localStorage.getItem("lingjing_smart_film_templates_v1");
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    });
    const [autoSelectedTemplateId, setAutoSelectedTemplateId] = useState<string>("");
    const [autoTemplateSaving, setAutoTemplateSaving] = useState(false);
    const [autoTemplateName, setAutoTemplateName] = useState("");
    const saveAutoTemplate = useCallback(() => {
        const name = autoTemplateName.trim() || `系列模板 ${autoTemplates.length + 1}`;
        const entry: SmartFilmTemplate = {
            id: nanoid(),
            name,
            visualStyle: autoVisualStyle,
            genre: autoGenre,
            ratio: autoRatio,
            segments: autoSegments,
            shotSeconds: autoShotSeconds,
            takes: autoTakes,
            transition: autoTransition,
            sceneRefMode: autoSceneRefMode === "local" ? "none" : autoSceneRefMode,
            characters: autoCharacters.map((c) => ({ id: c.id, name: c.name, desc: c.desc, nodeId: c.nodeId })),
            voiceMode: autoVoiceMode,
            voiceEngine: autoVoiceEngine,
            voiceId: autoVoiceId,
            voiceStyle: autoVoiceStyle,
            roleVoices: autoRoleVoices,
            voiceSpeed: autoVoiceSpeed,
            voiceAmbient: autoVoiceAmbient,
            subtitleStyle: autoSubtitleStyle as "outline" | "bar" | "punch" | "yellow" | "minimal",
            outroFade: autoOutroFade,
            letterbox: autoLetterbox,
        };
        const next = [entry, ...autoTemplates.filter((t) => t.name !== name)].slice(0, 20);
        setAutoTemplates(next);
        setAutoSelectedTemplateId(entry.id);
        setAutoTemplateSaving(false);
        setAutoTemplateName("");
        try {
            localStorage.setItem("lingjing_smart_film_templates_v1", JSON.stringify(next));
        } catch {
            /* ignore */
        }
        message.success(`已保存系列剧模板「${name}」`);
    }, [autoTemplateName, autoTemplates, autoVisualStyle, autoGenre, autoRatio, autoSegments, autoShotSeconds, autoTakes, autoTransition, autoSceneRefMode, autoCharacters, autoVoiceMode, autoVoiceEngine, autoVoiceId, autoVoiceStyle, autoRoleVoices, autoVoiceSpeed, autoVoiceAmbient, autoSubtitleStyle, autoOutroFade, autoLetterbox, message]);
    const applyAutoTemplate = useCallback((tplId: string) => {
        const tpl = autoTemplates.find((t) => t.id === tplId);
        if (!tpl) return;
        setAutoSelectedTemplateId(tpl.id);
        setAutoVisualStyle(tpl.visualStyle);
        setAutoGenre(tpl.genre);
        setAutoRatio(tpl.ratio);
        setAutoSegments(tpl.segments);
        setAutoShotSeconds(tpl.shotSeconds);
        setAutoTakes(tpl.takes);
        setAutoTransition(tpl.transition);
        setAutoSceneRefMode(tpl.sceneRefMode || "none");
        setAutoSceneLocalFile(null);
        if (tpl.characters?.length) {
            setAutoCharacters(tpl.characters.map((c) => ({ ...c, localFile: undefined })));
        }
        setAutoVoiceMode(tpl.voiceMode);
        setAutoVoiceEngine(tpl.voiceEngine);
        setAutoVoiceId(tpl.voiceId || "");
        setAutoVoiceStyle(tpl.voiceStyle || "cinematic");
        setAutoRoleVoices(tpl.roleVoices || {});
        setAutoVoiceSpeed(tpl.voiceSpeed || 1);
        setAutoVoiceAmbient(typeof tpl.voiceAmbient === "number" ? tpl.voiceAmbient : 0);
        setAutoSubtitleStyle(tpl.subtitleStyle || "outline");
        setAutoOutroFade(tpl.outroFade ?? true);
        setAutoLetterbox(Boolean(tpl.letterbox));
        setAutoDirectorPlan(null);
        message.success(`已套用系列剧模板「${tpl.name}」`);
    }, [autoTemplates, message]);
    const deleteAutoTemplate = useCallback((tplId: string) => {
        const next = autoTemplates.filter((t) => t.id !== tplId);
        setAutoTemplates(next);
        if (autoSelectedTemplateId === tplId) setAutoSelectedTemplateId("");
        try {
            localStorage.setItem("lingjing_smart_film_templates_v1", JSON.stringify(next));
        } catch {
            /* ignore */
        }
        message.success("已删除模板");
    }, [autoTemplates, autoSelectedTemplateId, message]);
    const [autoVoiceCatalog, setAutoVoiceCatalog] = useState<{ cosyReady: boolean; cosyVoices: string[]; cosyVoiceLabels: Record<string, string>; edgeVoices: Array<{ id: string; label: string }> }>({
        cosyReady: false,
        cosyVoices: [],
        cosyVoiceLabels: {},
        edgeVoices: [
            { id: "zh-CN-XiaoxiaoNeural", label: "晓晓 · 温暖女声（旁白推荐）" },
            { id: "zh-CN-YunxiNeural", label: "云希 · 沉稳男声（主角/解说）" },
            { id: "zh-CN-XiaoyiNeural", label: "晓伊 · 灵动女声" },
            { id: "zh-CN-YunjianNeural", label: "云健 · 磁性男声（古风/动作）" },
        ],
    });
    const [autoDraftOpen, setAutoDraftOpen] = useState(false);
    const [autoPlanning, setAutoPlanning] = useState(false);
    const [autoDirectorPlan, setAutoDirectorPlan] = useState<DirectorPlan | null>(null);
    const [autoDraftShots, setAutoDraftShots] = useState<DirectorShot[]>([]);
    const [autoDraftNarration, setAutoDraftNarration] = useState("");
    const [autoVoicePreviewing, setAutoVoicePreviewing] = useState(false);
    const [autoVoiceImporting, setAutoVoiceImporting] = useState(false);
    const autoVoiceFileRef = useRef<HTMLInputElement | null>(null);
    const autoVoiceReferenceRef = useRef<HTMLInputElement | null>(null);
    const autoVoicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);

    useEffect(() => {
        if (!autoFilmOpen) return;
        let cancelled = false;
        void fetch("/tts/voices", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((data: { cosyReady?: boolean; cosyVoices?: string[]; cosyVoiceLabels?: Record<string, string>; edgeVoices?: Array<{ id: string; label: string }> } | null) => {
                if (cancelled || !data) return;
                setAutoVoiceCatalog({
                    cosyReady: Boolean(data.cosyReady),
                    cosyVoices: Array.isArray(data.cosyVoices) ? data.cosyVoices : [],
                    cosyVoiceLabels: data.cosyVoiceLabels && typeof data.cosyVoiceLabels === "object" ? data.cosyVoiceLabels : {},
                    edgeVoices: Array.isArray(data.edgeVoices) && data.edgeVoices.length ? data.edgeVoices : autoVoiceCatalog.edgeVoices,
                });
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoFilmOpen]);

    const previewAutoVoice = useCallback(async () => {
        if (autoVoicePreviewing) {
            autoVoicePreviewAudioRef.current?.pause();
            autoVoicePreviewAudioRef.current = null;
            setAutoVoicePreviewing(false);
            return;
        }
        const sampleText = (autoDraftNarration.trim().split(/\r?\n/).find((l) => l.trim()) || "雨夜老街霓虹闪烁，故事正从这一刻悄然展开。")
            .replace(/^[^：:]{1,12}[：:]/, "")
            .slice(0, 60);
        const useCosy = autoVoiceEngine === "cosy" || (autoVoiceEngine === "auto" && autoVoiceCatalog.cosyReady);
        const voice = autoVoiceId || (useCosy ? autoVoiceCatalog.cosyVoices[0] || "xiaoni" : autoVoiceCatalog.edgeVoices[0]?.id || "zh-CN-XiaoxiaoNeural");
        setAutoVoicePreviewing(true);
        try {
            const res = await fetch("/tts/audio/speech", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    model: useCosy ? "cosyvoice2" : "edge-tts",
                    input: sampleText,
                    voice,
                    speed: autoVoiceSpeed,
                    instructions: useCosy ? moodInstruction("", autoVoiceStyle) : undefined,
                    response_format: useCosy ? "wav" : "mp3",
                }),
            });
            if (!res.ok) {
                const detail = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
                throw new Error(detail?.error?.message || `试听失败（HTTP ${res.status}）`);
            }
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            autoVoicePreviewAudioRef.current = audio;
            audio.onended = () => {
                URL.revokeObjectURL(url);
                setAutoVoicePreviewing(false);
            };
            audio.onerror = () => {
                URL.revokeObjectURL(url);
                setAutoVoicePreviewing(false);
            };
            await audio.play();
        } catch (error) {
            setAutoVoicePreviewing(false);
            message.error(error instanceof Error ? error.message : "音色试听失败");
        }
    }, [autoVoicePreviewing, autoDraftNarration, autoVoiceEngine, autoVoiceCatalog, autoVoiceId, autoVoiceStyle, autoVoiceSpeed, message]);

    const importLocalVoice = useCallback(async (file: File) => {
        setAutoVoiceImporting(true);
        try {
            const form = new FormData();
            form.append("audio", file);
            form.append("label", file.name.replace(/\.[^.]+$/, "").slice(0, 30));
            const response = await fetch("/tts/voices/import", { method: "POST", body: form });
            const result = (await response.json().catch(() => null)) as { voice?: string; label?: string; error?: { message?: string } } | null;
            if (!response.ok || !result?.voice) throw new Error(result?.error?.message || `导入失败（HTTP ${response.status}）`);
            const catalogResponse = await fetch("/tts/voices", { cache: "no-store" });
            const catalog = (await catalogResponse.json().catch(() => null)) as { cosyReady?: boolean; cosyVoices?: string[]; cosyVoiceLabels?: Record<string, string>; edgeVoices?: Array<{ id: string; label: string }> } | null;
            if (catalog) {
                setAutoVoiceCatalog((previous) => ({
                    cosyReady: Boolean(catalog.cosyReady),
                    cosyVoices: Array.isArray(catalog.cosyVoices) ? catalog.cosyVoices : previous.cosyVoices,
                    cosyVoiceLabels: catalog.cosyVoiceLabels && typeof catalog.cosyVoiceLabels === "object" ? catalog.cosyVoiceLabels : previous.cosyVoiceLabels,
                    edgeVoices: Array.isArray(catalog.edgeVoices) && catalog.edgeVoices.length ? catalog.edgeVoices : previous.edgeVoices,
                }));
            }
            setAutoVoiceEngine("cosy");
            setAutoVoiceId(result.voice);
            message.success(`已加入本地音色「${result.label || result.voice}」，现在可以试听和用于成片`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "本地音色导入失败");
        } finally {
            setAutoVoiceImporting(false);
        }
    }, [message]);
    // 智能成片弹窗「配乐 / 角色参考图」下拉
    const autoAudioNodes = useMemo(() => nodes.filter((node) => node.type === CanvasNodeType.Audio && node.metadata?.content), [nodes]);
    const autoImageNodes = useMemo(() => nodes.filter((node) => node.type === CanvasNodeType.Image && (node.metadata?.content || node.metadata?.storageKey)), [nodes]);
    const [characterName, setCharacterName] = useState("");
    const [characterDescription, setCharacterDescription] = useState("");
    const [editingCharacterId, setEditingCharacterId] = useState<string | null>(null);
    // 角色库支持把图片直接拖进来（或点一下选文件），不用先放到画布再选中
    const [characterDrop, setCharacterDrop] = useState(false);
    const characterFileRef = useRef<HTMLInputElement | null>(null);
    const allAssets = useAssetStore((state) => state.assets);
    const characterAssets = useMemo(() => allAssets.filter((asset) => asset.kind === "image" && asset.metadata?.role === "character"), [allAssets]);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [pluginManagerOpen, setPluginManagerOpen] = useState(false);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [upscaleVideoNode, setUpscaleVideoNode] = useState<CanvasNodeData | null>(null);
    const [upscaleVideoMode, setUpscaleVideoMode] = useState<"natural" | "ai">("natural");
    const [continueVideoNode, setContinueVideoNode] = useState<CanvasNodeData | null>(null);
    const [continueVideoPrompt, setContinueVideoPrompt] = useState(() => localStorage.getItem("canvas-continue-video-prompt") ?? CONTINUE_VIDEO_PROMPT);
    const [continueVideoStory, setContinueVideoStory] = useState("");
    const [continueVideoBusy, setContinueVideoBusy] = useState(false);
    const [continueVideoCount, setContinueVideoCount] = useState("3");
    const [continueVideoProgress, setContinueVideoProgress] = useState("");
    const [continueVideoAnalysisBusy, setContinueVideoAnalysisBusy] = useState(false);
    const [continueVideoAnalysis, setContinueVideoAnalysis] = useState("");
    const [continueVideoAnalysisSeconds, setContinueVideoAnalysisSeconds] = useState(0);
    const [continueBackground, setContinueBackground] = useState<{ total: number; done: number } | null>(null);
    const [continueVideoScripts, setContinueVideoScripts] = useState<string[]>([]);
    const continueVideoStopRef = useRef(false);
    const [remakeVideoNode, setRemakeVideoNode] = useState<CanvasNodeData | null>(null);
    // 模板改版后，没改过提示词的老用户直接用新版六段式；自己写过的原样保留。
    const [remakeVideoPrompt, setRemakeVideoPrompt] = useState(() => resolveRemakePrompt(readRemakePromptStorage()).prompt);
    const [remakePromptOutdated, setRemakePromptOutdated] = useState(() => resolveRemakePrompt(readRemakePromptStorage()).outdated);
    // 抽帧验片：点任务卡上的按钮打开，按需向本地服务取帧。
    const [remakeFramesJob, setRemakeFramesJob] = useState<RemakeJob | null>(null);
    const [remakeVideoBusy, setRemakeVideoBusy] = useState(false);
    const [remakeVideoVisible, setRemakeVideoVisible] = useState(false);
    const [remakeVideoModel, setRemakeVideoModel] = useState(() => localStorage.getItem("canvas-remake-video-model") || "");
    const [remakeVideoRatio, setRemakeVideoRatio] = useState(() => localStorage.getItem("canvas-remake-video-ratio") || "16:9");
    const [remakeVideoProgress, setRemakeVideoProgress] = useState("");
    const backgroundRemake = useBackgroundRemake(projectId, projectLoaded, setNodes, setConnections);
    const canvasTasks = useMemo(() => groupCanvasTasks(nodes, backgroundRemake.jobs), [nodes, backgroundRemake.jobs]);
    const remakeUploadId = useRef<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [hoverPreviewNodeId, setHoverPreviewNodeId] = useState<string | null>(null);
    const [previewImageId, setPreviewImageId] = useState<string | null>(null);
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [consistency, setConsistency] = useState<{ open: boolean; loading: boolean; rows: ConsistencyRow[] }>({ open: false, loading: false, rows: [] });
    /** 一键成片的参数面板：先把选中的视频/音频记下来，确认时再真正导出 */
    const [filmDialog, setFilmDialog] = useState<{
        open: boolean;
        videoIds: string[];
        audioId: string | null;
        audioTitle: string;
        ratio: TimelineRatio;
        transition: number;
        transitionStyle: string;
        burnSubtitles: boolean;
        subtitleStyle: string;
        musicVolume: number;
        duckDepth: number;
        loopMusic: boolean;
        autoBgm: boolean;
        autoBgmStyle: string;
        running: boolean;
    }>({ open: false, videoIds: [], audioId: null, audioTitle: "", ratio: "keep", transition: 0.35, transitionStyle: "dissolve", burnSubtitles: true, subtitleStyle: "outline", musicVolume: 35, duckDepth: 14, loopMusic: true, autoBgm: true, autoBgmStyle: "auto", running: false });
    const [subtitleEditorTarget, setSubtitleEditorTarget] = useState<{nodeId:string; title:string; track:EditableSubtitleTrack}|null>(null);
    /** 加字幕前的比例选择：默认保持原比例 */
    const [subtitleDialog, setSubtitleDialog] = useState<{ open: boolean; node: CanvasNodeData | null; ratio: SubtitleRatio; appearance: SubtitleAppearance; running: boolean; mode: SubtitleMode; targetLanguage: string; source: "auto" | "audio"; languages: string; keepSrt: boolean; pace: "short" | "whole"; bilingual: boolean; secondaryLanguage: string; secondaryCustom: string }>({ open: false, node: null, ratio: "keep", appearance: {...DEFAULT_SUBTITLE_APPEARANCE}, running: false, mode: "burn", targetLanguage: "简体中文", source: "audio", languages: "zh,ko,fr,ja", keepSrt: false, pace: "short", bilingual: false, secondaryLanguage: "source", secondaryCustom: "" });
    const [expandedBatchNodeIds, setExpandedBatchNodeIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [isNodeResizing, setIsNodeResizing] = useState(false);
    const [dragPreview, setDragPreview] = useState<{
        initialPositions: Map<string, Position>; movedIds: Set<string>; dx: number; dy: number;
    } | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const focusAnimRef = useRef<number | null>(null);
    const subtitleNodeRef = useRef<((request: CanvasSubtitleRequest) => Promise<void>) | null>(null);
    const runningSubtitleNodes = useRef(new Set<string>());
    const generateNodeRef = useRef<((nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, options?: { parallelSlot?: string; onVideoError?: (detail:string)=>void }) => Promise<void>) | null>(null);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const generationRequestsRef = useRef(new Map<string, CanvasGenerationRequest>());
    const videoPollIdsRef = useRef(new Set<string>());

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            chatSessions,
            activeChatId,
            backgroundMode,
            showImageInfo,
        }),
        [activeChatId, backgroundMode, chatSessions, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current });
        },
        [cleanupAssetImages],
    );

    const startGenerationRequest = useCallback((targetNodeId: string, originNodeId: string, runningId = originNodeId, controller = new AbortController()) => {
        const previous = generationRequestsRef.current.get(targetNodeId);
        if (previous?.controller !== controller) previous?.controller.abort();
        generationRequestsRef.current.set(targetNodeId, { targetNodeId, originNodeId, runningNodeId: runningId, controller });
        return controller;
    }, []);

    const finishGenerationRequest = useCallback((targetNodeId: string, controller: AbortController) => {
        const request = generationRequestsRef.current.get(targetNodeId);
        if (request?.controller === controller) generationRequestsRef.current.delete(targetNodeId);
    }, []);

    const quotaWaitFor = useCallback((nodeId:string) => (day?:string) => {
        setNodes(prev=>prev.map(n=>n.id===nodeId ? {...n,metadata:{...n.metadata,videoResumeDay:day}} : n));
    }, []);
    const completeVideoNodeTask = useCallback(
        async (nodeId: string, config: Parameters<typeof buildGenerationConfig>[0], prompt: string, images: Parameters<typeof createVideoGenerationTask>[2], signal: AbortSignal, extra: CanvasNodeData["metadata"] = {}, videos: ReferenceVideo[] = [], audios: ReferenceAudio[] = []) => {
            const task = await createVideoGenerationTask(config, prompt, images, { signal, videos, audios });
            if (task.provider !== "plugin") {
                setNodes((prev) => prev.map((item) => (item.id === nodeId ? { ...item, metadata: { ...item.metadata, videoResumeDay: undefined, videoTaskId: task.id, videoTaskProvider: task.provider === "gemini" ? "gemini" : "openai", model: config.model } } : item)));
            }
            const video = await storeGeneratedVideo(await waitForVideoGenerationTask(config, task, { signal, onQuotaWait:quotaWaitFor(nodeId) }));
            setNodes((prev) => prev.map((item) => (item.id === nodeId ? applyGeneratedVideo(item, video, {
                prompt,
                model: config.model,
                size: config.size,
                seconds: config.videoSeconds,
                vquality: config.vquality,
                generateAudio: config.videoGenerateAudio,
                watermark: config.videoWatermark,
                videoMode: config.videoMode,
                videoRatio: inferVideoRatio(config.size || "auto"),
                ...extra,
            }, prev) : item)));
            return video;
        },
        [],
    );

    const pollVideoNodeTask = useCallback(
        async (node: CanvasNodeData, silent = false) => {
            const taskId = node.metadata?.videoTaskId;
            if (!taskId || node.metadata?.content || generationRequestsRef.current.has(node.id) || videoPollIdsRef.current.has(node.id)) return;
            videoPollIdsRef.current.add(node.id);
            let controller: AbortController | undefined;
            try {
                const generationConfig = buildGenerationConfig(effectiveConfig, node, "video");
                if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                    if (silent) {
                        setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: t("workbench.configFirst") } } : item)));
                        return;
                    }
                    openConfigDialog(true);
                    return;
                }
                setRunningNodeId(node.id);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : item)));
                controller = startGenerationRequest(node.id, node.id, node.id);
                const video = await storeGeneratedVideo(await waitForVideoGenerationTask(generationConfig, { id: taskId, provider: node.metadata?.videoTaskProvider === "gemini" ? "gemini" : "openai", model: generationConfig.model }, { signal: controller.signal, onQuotaWait:quotaWaitFor(node.id) }));
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? applyGeneratedVideo(item, video, {
                                  prompt: item.metadata?.prompt,
                                  model: generationConfig.model,
                                  size: generationConfig.size,
                                  seconds: generationConfig.videoSeconds,
                                  vquality: generationConfig.vquality,
                                  generateAudio: generationConfig.videoGenerateAudio,
                                  watermark: generationConfig.videoWatermark,
                                  videoMode: generationConfig.videoMode,
                                  videoRatio: inferVideoRatio(generationConfig.size || "auto"),
                              }, prev)
                            : item,
                    ),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: item.metadata?.content ? undefined : errorDetails,
                                      ...(isVideoTaskFailed(error) ? { videoTaskId: undefined } : {}),
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                videoPollIdsRef.current.delete(node.id);
                if (controller) {
                    finishGenerationRequest(node.id, controller);
                    setRunningNodeId((current) => (current === node.id ? null : current));
                }
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    const stopGenerationByRunningId = useCallback((runningId: string) => {
        const affectedNodeIds = new Set<string>();
        generationRequestsRef.current.forEach((request) => {
            if (request.runningNodeId !== runningId) return;
            request.controller.abort();
            generationRequestsRef.current.delete(request.targetNodeId);
            affectedNodeIds.add(request.targetNodeId);
            affectedNodeIds.add(request.originNodeId);
        });
        setRunningNodeId((current) => (current === runningId ? null : current));
        if (!affectedNodeIds.size) return;
        setNodes((prev) =>
            prev.map((node) =>
                affectedNodeIds.has(node.id) && node.metadata?.status === NODE_STATUS_LOADING
                    ? {
                          ...node,
                          metadata: {
                              ...node.metadata,
                              status: NODE_STATUS_IDLE,
                              errorDetails: undefined,
                              images: node.metadata.images?.map((image) => (image.status === NODE_STATUS_LOADING ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("common.requestCanceled") } : image)),
                              texts: node.metadata.texts?.map((text) => (text.status === NODE_STATUS_LOADING ? { ...text, status: NODE_STATUS_ERROR, errorDetails: t("common.requestCanceled") } : text)),
                          },
                      }
                    : node,
            ),
        );
    }, [t]);

    const confirmStopGeneration = useCallback(
        (nodeId: string) => {
            modal.confirm({
                title: t("canvas.projectPage.stopTitle"),
                content: t("canvas.projectPage.stopDescription"),
                okText: t("canvas.projectPage.stop"),
                cancelText: t("canvas.projectPage.continue"),
                okButtonProps: { danger: true },
                onOk: () => stopGenerationByRunningId(nodeId),
            });
        },
        [modal, stopGenerationByRunningId, t],
    );

    useEffect(() => {
        if (!hydrated) return;
        setProjectLoaded(false);
        // 恢复完成前不允许把当前画布写回，否则切换项目时会把上一个项目的内容写进新项目。
        loadedProjectIdRef.current = null;
        const project = openProject(projectId);
        if (!project) {
            navigate("/canvas", { replace: true });
            return;
        }

        const restore = async () => {
            let restoredNodes = resetInterruptedGeneration(project.nodes);
            let restoredSessions = project.chatSessions || [];
            try {
                restoredNodes = await hydrateCanvasImages(restoredNodes);
                restoredSessions = await hydrateAssistantImages(restoredSessions);
            } catch (error) {
                // 图片水合失败（配额/存储异常）时退回未水合的原始数据，不能卡在加载骨架屏。
                console.error(error);
                message.error(t("canvas.projectPage.loadFailed"));
            }
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                chatSessions: restoredSessions,
                activeChatId: project.activeChatId || null,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            loadedProjectIdRef.current = projectId;
            setProjectLoaded(true);
        };
        void restore();
    }, [hydrated, navigate, openProject, projectId]);

    useEffect(() => {
        if (!projectLoaded) return;
        nodesRef.current.filter(hasResumableVideoTask).forEach((node) => void pollVideoNodeTask(node, true));
        // Resume once after the current canvas is restored, not on later config identity changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectLoaded]);

    useEffect(() => {
        if (!projectLoaded) return;
        const controller = new AbortController();
        for (const node of nodesRef.current) {
            for (const image of node.metadata?.images || []) {
                if (image.status !== "loading" || !image.taskId) continue;
                void (async () => {
                    try {
                        const config = buildGenerationConfig(effectiveConfig, node, "image");
                        const result = await resumeImageTask(config, image.taskId!, { signal: controller.signal });
                        const stored = await uploadImage(result[0].dataUrl, { signal: controller.signal });
                        setNodes((prev) => prev.map((item) => {
                            if (item.id !== node.id) return item;
                            const recovered = { ...image, taskId: undefined, status: NODE_STATUS_SUCCESS, content: stored.url, storageKey: stored.storageKey, naturalWidth: stored.width, naturalHeight: stored.height, bytes: stored.bytes, mimeType: stored.mimeType };
                            const images = item.metadata?.images?.map((entry) => entry.id === image.id ? recovered : entry);
                            const primary = item.metadata?.primaryImageId || image.id;
                            return { ...item, metadata: { ...item.metadata, images, primaryImageId: primary, status: NODE_STATUS_SUCCESS, errorDetails: undefined, ...(primary === image.id ? { content: stored.url, storageKey: stored.storageKey, naturalWidth: stored.width, naturalHeight: stored.height, bytes: stored.bytes, mimeType: stored.mimeType } : {}) } };
                        }));
                    } catch (error) {
                        if (!controller.signal.aborted) setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: error instanceof Error ? error.message : "图片任务恢复失败", images: item.metadata?.images?.map((entry) => entry.id === image.id ? { ...entry, status: NODE_STATUS_ERROR, errorDetails: "图片任务恢复失败" } : entry) } } : item));
                    }
                })();
            }
        }
        return () => controller.abort();
    }, [projectLoaded]);

    useEffect(() => {
        if (!projectLoaded || !["new", "recent", "choose"].includes(searchParams.get("mode") || "")) return;
        if (!searchParams.has("agentUrl") && !localAgentEnabled && !fragmentBootstrap) openAgentPanel();
    }, [fragmentBootstrap, localAgentEnabled, openAgentPanel, projectLoaded, searchParams]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (
            previous?.nodes === next.nodes &&
            previous.connections === next.connections &&
            previous.chatSessions === next.chatSessions &&
            previous.activeChatId === next.activeChatId &&
            previous.backgroundMode === next.backgroundMode &&
            previous.showImageInfo === next.showImageInfo
        )
            return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            historyRef.current.past = [...historyRef.current.past.slice(-49), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [activeChatId, backgroundMode, chatSessions, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    useEffect(() => {
        if (!projectLoaded || projectId !== loadedProjectIdRef.current || historyPausedRef.current) return;
        updateProject(projectId, { nodes, connections, chatSessions, activeChatId, backgroundMode, showImageInfo });
    }, [activeChatId, backgroundMode, chatSessions, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded || projectId !== loadedProjectIdRef.current) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        if (!projectLoaded) return;
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, [projectLoaded]);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2, (rect?.top || 0) + (rect?.height || size.height) / 2);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message, t],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Text | CanvasNodeType.Config | CanvasNodeType.Video | CanvasNodeType.Audio, pending: PendingConnectionCreate) => {
            const metadata = type === CanvasNodeType.Config ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count) } : undefined;
            const newNode = createCanvasNode(type, pending.position, metadata);
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning(t("canvas.projectPage.configConnection"));
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, setConnecting, t],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const viewBounds = useMemo(() => {
        const padding = 280;
        // 画布大小已经由 ResizeObserver 更新，无需在每次滚动时同步读取布局。
        const { width, height } = size;
        const left = -viewport.x / viewport.k - padding;
        const top = -viewport.y / viewport.k - padding;
        return { left, top, right: left + width / viewport.k + padding * 2, bottom: top + height / viewport.k + padding * 2 };
    }, [size, viewport]);

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    // 拖动只更新显示位置。保留真实节点供生成任务、引用关系、撤销和自动保存使用，松开时一次提交。
    const displayNodes = useMemo(() => dragPreview ? nodes.map(node => {
        const start = dragPreview.initialPositions.get(node.id);
        return start ? { ...node, position: { x: start.x + dragPreview.dx, y: start.y + dragPreview.dy } } : node;
    }) : nodes, [nodes, dragPreview]);
    const displayById = useMemo(() => displayNodes === nodes ? nodeById : new Map(displayNodes.map(node => [node.id, node])), [displayNodes, nodes, nodeById]);
    const dropTargetGroupId = useMemo(() => dragPreview && findGroupDropTarget(dragPreview.movedIds, displayNodes)?.id, [displayNodes, dragPreview]);
    const visibleNodes = useMemo(
        () => displayNodes.filter((node) => node.position.x + node.width > viewBounds.left && node.position.x < viewBounds.right && node.position.y + node.height > viewBounds.top && node.position.y < viewBounds.bottom),
        [displayNodes, viewBounds],
    );

    /**
     * 视频节点默认尺寸是 420×236（横版），竖屏视频塞进去就会两边出现黑边。
     * 已知真实宽高时，按比例把节点框改成贴合画面的形状；只在比例确实差得多时才改，避免覆盖用户手改的大小。
     *
     * 注意：不能把「还是默认框」也算成需要修 —— 16:9 的视频算出来正好就是 420×236，
     * 修完仍被判为默认框，effect 会一直 setNodes 下去，整页 Maximum update depth。
     */
    const fitVideoNode = useCallback(<T extends CanvasNodeData>(node: T, width?: number, height?: number): T => {
        const w = width || node.metadata?.naturalWidth;
        const h = height || node.metadata?.naturalHeight;
        if (!w || !h) return node;
        const ratio = w / h;
        const currentRatio = node.width / node.height;
        const badlyOff = Math.abs(currentRatio - ratio) / ratio > 0.15;
        if (!badlyOff) return node;
        const base = 420;
        const nextW = ratio >= 1 ? base : Math.round(base * ratio);
        const nextH = ratio >= 1 ? Math.round(base / ratio) : base;
        return { ...node, width: nextW, height: nextH };
    }, []);

    /**
     * 给视频节点补首帧封面（含历史节点）。
     * 放在这里而不是生成回调里：生成、上传、超分、成片、导入五条路都经过 nodes，
     * 一处兜住就不会再漏掉某条路径。只在节点可见时补，每次最多 3 个，避免一次性拖几十 MB。
     */
    /**
     * 只在补封面时顺手修尺寸还不够：封面早就有了的老节点永远轮不到。
     * 这里单独一趟：可见的视频节点如果框比例和画面比例差得多，直接把框改成贴合形状。
     */
    useEffect(() => {
        const wrong = visibleNodes.filter((node) => {
            if (node.type !== CanvasNodeType.Video) return false;
            const w = node.metadata?.naturalWidth;
            const h = node.metadata?.naturalHeight;
            if (!w || !h) return false;
            const target = w / h;
            const current = node.width / node.height;
            // 只认「比例差得多」。把默认框也算进来会让 16:9 视频永远修不完（见 fitVideoNode 注释）。
            return Math.abs(current - target) / target > 0.15;
        });
        if (!wrong.length) return;
        setNodes((prev) => prev.map((node) => (wrong.some((item) => item.id === node.id) ? fitVideoNode(node) : node)));
    }, [fitVideoNode, setNodes, visibleNodes]);

    // 待制作的封面由队列读取，避免几十个播放器同时再读一遍原片。仅失败的节点回退到原生预览。
    const [posterFallbacks, setPosterFallbacks] = useState<ReadonlyMap<string, string>>(() => new Map());
    const posterQueue = useMemo(() => createVideoPosterQueue(async ({ id, src }, signal) => {
        const response = await fetch(src, { signal });
        if (!response.ok) throw new Error("无法读取视频");
        const cover = await captureVideoCover(await response.blob());
        if (signal.aborted) return;
        if (!cover) throw new Error("无法生成视频封面");
        const image = await uploadImage(cover, { signal });
        if (signal.aborted || loadedProjectIdRef.current !== projectId) return;
        if (!image.storageKey) throw new Error("无法保存视频封面");
        setNodes(prev => {
            const node = prev.find(item => item.id === id);
            if (signal.aborted || node?.type !== CanvasNodeType.Video || node.metadata?.content !== src || node.metadata.posterKey) return prev;
            const updated = fitVideoNode({ ...node, metadata: { ...node.metadata, posterKey: image.storageKey } });
            return prev.map(item => item === node ? updated : item);
        });
    }, setPosterFallbacks), [fitVideoNode, projectId]);
    useEffect(() => {
        setPosterFallbacks(prev => prev.size ? new Map() : prev);
        return () => posterQueue.stop();
    }, [posterQueue, projectLoaded]);
    useEffect(() => {
        if (projectLoaded && loadedProjectIdRef.current === projectId) posterQueue.update(visibleNodes, nodeById);
    }, [posterQueue, projectId, projectLoaded, visibleNodes, nodeById, posterFallbacks]);

    // Connections are culled like nodes; a cubic curve stays inside its control-point hull, so endpoint bounds widened by the curvature is a safe test.
    const visibleConnections = useMemo(
        () =>
            connections.flatMap((connection) => {
                const from = displayById.get(connection.fromNodeId);
                const to = displayById.get(connection.toNodeId);
                if (!from || !to) return [];
                const startX = from.position.x + from.width;
                const startY = from.position.y + from.height / 2;
                const endX = to.position.x;
                const endY = to.position.y + to.height / 2;
                const curvature = Math.max(Math.abs(endX - startX) * 0.5, 50);
                const inView =
                    Math.max(startX + curvature, endX) > viewBounds.left && Math.min(startX, endX - curvature) < viewBounds.right && Math.max(startY, endY) > viewBounds.top && Math.min(startY, endY) < viewBounds.bottom;
                return inView ? [{ connection, from, to }] : [];
            }),
        [connections, displayById, viewBounds],
    );
    // The toolbar follows a single selected node selected by click, creation, marquee, or keyboard.
    // It stays hidden for multi-selection and while isNodeDragging is true.
    const singleSelectedNodeId = selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
    const toolbarNode = (toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null) || (singleSelectedNodeId ? nodeById.get(singleSelectedNodeId) || null : null);
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const contextMenuNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const previewContent = previewImageId ? previewNode?.metadata?.images?.find((image) => image.id === previewImageId)?.content : previewNode?.metadata?.content;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const selectedNodes = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id)), [nodes, selectedNodeIds]);
    const canGroupSelection = canGroupSelectedNodes(selectedNodeIds, nodes);
    const canUngroupSelection = canUngroupSelectedNodes(selectedNodeIds, nodes);
    const activeNodeId = hasMultipleSelectedNodes ? null : hoveredNodeId || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        if (!activeNodeId) return { nodeIds, connectionIds };

        const addNode = (nodeId: string) => {
            nodeIds.add(nodeId);
            if (nodeById.get(nodeId)?.type === CanvasNodeType.Group) nodes.forEach((node) => node.metadata?.groupId === nodeId && nodeIds.add(node.id));
        };
        addNode(activeNodeId);
        connections.forEach((connection) => {
            if (connection.fromNodeId !== activeNodeId && connection.toNodeId !== activeNodeId) return;
            connectionIds.add(connection.id);
            addNode(connection.fromNodeId);
            addNode(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections, nodeById, nodes]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildNodeMentionReferences>>();
        nodes.forEach((node) => map.set(node.id, buildNodeMentionReferences(node, nodes, connections)));
        return map;
    }, [connections, nodes]);
    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);
    const referenceConnectedNodeIds = useMemo(() => new Set([referencePickerNodeId, ...(referencePickerNodeId ? connectedNodesByNodeId.get(referencePickerNodeId)?.flatMap((node) => node.type === CanvasNodeType.Group ? [node.id, ...getGroupResourceNodes(node.id, nodes).map((child) => child.id)] : [node.id]) || [] : [])].filter((id): id is string => Boolean(id))), [connectedNodesByNodeId, nodes, referencePickerNodeId]);
    const { applyAgentOps } = useAgentBridge({
        projectId,
        title: currentProject?.title,
        nodes,
        connections,
        selectedNodeIds,
        viewport,
        nodesRef,
        connectionsRef,
        selectedNodeIdsRef,
        viewportRef,
        generateNodeRef,
        subtitleNodeRef,
        setNodes,
        setConnections,
        setSelectedNodeIds,
        setSelectedConnectionId,
        setViewport,
        setContextMenu,
    });

    const { pluginHost, renderPluginPanel, buildNodeToolbarItems } = usePluginHost({
        effectiveConfig,
        isAiConfigReady,
        openConfigDialog,
        theme,
        nodesRef,
        connectionsRef,
        viewportRef,
        setNodes,
        setDialogNodeId,
        applyAgentOps,
    });
    const createNode = useCallback(
        (type: CanvasNodeTypeId, position?: Position) => {
            const targetPosition = position || getCanvasCenter();
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                      }
                    : undefined;
            const newNode = createCanvasNode(type, targetPosition, configMetadata);

            setNodes((prev) => [...prev, newNode]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            const definition = getNodeDefinition(type);
            // Display-only plugin nodes with hidePanel do not open a panel; custom Panels require autoOpenPanel on creation.
            // Plugin nodes declaring useBuiltinPanel open the built-in generation panel on creation, like image nodes.
            // Built-in image, video, and config nodes retain their existing open-on-create behavior.
            const wantsPanel = definition?.hidePanel
                ? false
                : definition?.Panel
                  ? Boolean(definition.autoOpenPanel)
                  : definition?.useBuiltinPanel
                    ? true
                    : isBuiltinType(type) && type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Group;
            if (wantsPanel) setDialogNodeId(newNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, getCanvasCenter],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            setNodes((prev) => {
                const next = prev.filter((node) => !allIds.has(node.id));
                return next.map((node) => {
                    const groupId = node.metadata?.groupId;
                    if (groupId && allIds.has(groupId)) return { ...node, metadata: { ...node.metadata, groupId: undefined } };
                    return node;
                });
            });
            setConnections((prev) => prev.filter((conn) => !allIds.has(conn.fromNodeId) && !allIds.has(conn.toNodeId)));
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setExpandedBatchNodeIds((current) => new Set([...current].filter((nodeId) => !allIds.has(nodeId))));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nodesRef.current.filter((node) => !allIds.has(node.id)), chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const groupSelection = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        const members = collectGroupMemberNodes(selectedIds, nodesRef.current);
        if (members.length < 2) return;
        const rect = getGroupWrapRect(members);
        const created = createCanvasNode(CanvasNodeType.Group, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
        const result = applyGroupSelection(selectedIds, nodesRef.current, connectionsRef.current, { ...created, position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height });
        if (!result) return;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds[0] || null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const ungroupSelection = useCallback((ids?: Set<string>) => {
        const result = applyUngroupSelection(ids || selectedNodeIdsRef.current, nodesRef.current, connectionsRef.current);
        if (!result) return;
        setNodes(result.nodes);
        setConnections(result.connections);
        setSelectedNodeIds(new Set(result.selectedIds));
        setSelectedConnectionId(null);
        setToolbarNodeId(result.selectedIds.length === 1 ? result.selectedIds[0] : null);
        setDialogNodeId(null);
        setContextMenu(null);
    }, []);

    const deleteConnection = useCallback((connectionId: string) => {
        setConnections((prev) => prev.filter((conn) => conn.id !== connectionId));
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const disconnectNodeReference = useCallback((fromNodeId: string, toNodeId: string) => {
        setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId));
    }, []);

    const startNodeReferenceSelection = useCallback((nodeId: string) => {
        setReferencePickerNodeId(nodeId);
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
    }, []);

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId]);

    const selectNodeReference = useCallback((fromNodeId: string) => {
        if (!referencePickerNodeId || referenceConnectedNodeIds.has(fromNodeId)) return;
        const source = nodesRef.current.find((node) => node.id === fromNodeId);
        if (!source || !isCanvasReferenceNode(source, nodesRef.current)) return;
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
    }, [referenceConnectedNodeIds, referencePickerNodeId]);

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
        };
        const referenceConnections = connectionsRef.current.filter((connection) => connection.toNodeId === nodeId).map((connection) => ({ ...connection, id: nanoid(), toNodeId: id }));

        setNodes((prev) => [...prev, next]);
        setConnections((prev) => [...prev, ...referenceConnections]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        if (next.type !== CanvasNodeType.Group) setDialogNodeId(id);
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedNodes = nodesRef.current
            .filter((node) => selectedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => selectedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const pasteCopiedNodes = useCallback(() => {
        const clipboard = clipboardRef.current;
        if (!clipboard?.nodes.length) return false;

        const center = getCanvasCenter();
        const bounds = clipboard.nodes.reduce(
            (acc, node) => ({
                left: Math.min(acc.left, node.position.x),
                top: Math.min(acc.top, node.position.y),
                right: Math.max(acc.right, node.position.x + node.width),
                bottom: Math.max(acc.bottom, node.position.y + node.height),
            }),
            { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
        );
        const dx = center.x - (bounds.left + bounds.right) / 2;
        const dy = center.y - (bounds.top + bounds.bottom) / 2;
        const idMap = new Map<string, string>();
        const nextNodes = clipboard.nodes.map((node, index) => {
            const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
            idMap.set(node.id, id);
            return {
                ...node,
                id,
                title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                position: {
                    x: node.position.x + dx,
                    y: node.position.y + dy,
                },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            };
        });

        const pastedNodes = nextNodes.map((node) => {
            const groupId = node.metadata?.groupId;
            if (!groupId) return node;
            return { ...node, metadata: { ...node.metadata, groupId: idMap.get(groupId) } };
        });

        const nextConnections = clipboard.connections.flatMap((connection, index) => {
            const toNodeId = idMap.get(connection.toNodeId);
            if (!toNodeId) return [];
            return [
                {
                    ...connection,
                    id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                    fromNodeId: idMap.get(connection.fromNodeId) ?? connection.fromNodeId,
                    toNodeId,
                },
            ];
        });

        setNodes((prev) => [...prev, ...pastedNodes]);
        setConnections((prev) => [...prev, ...nextConnections]);
        setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
        return true;
    }, [getCanvasCenter]);

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            setHoverPreviewNodeId(null);
            const target = focusViewportForNode(node, size, measureFocusFrame(containerRef.current, nodeId));
            setSelectedNodeIds(new Set([nodeId]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
            let startTime: number | null = null;
            const step = (now: number) => {
                if (startTime === null) startTime = now;
                const progress = Math.min((now - startTime) / duration, 1);
                const t = easeOutCubic(progress);
                setViewport({ x: start.x + (target.x - start.x) * t, y: start.y + (target.y - start.y) * t, k: start.k + (target.k - start.k) * t });
                focusAnimRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width],
    );

    const focusNodeRef = useRef(focusNode);
    useEffect(() => {
        focusNodeRef.current = focusNode;
    }, [focusNode]);

    const focusSelectedNode = useCallback(() => {
        const nodeId = selectedNodeIdsRef.current.values().next().value;
        if (nodeId) focusNode(nodeId);
    }, [focusNode]);

    useEffect(() => () => void (focusAnimRef.current && cancelAnimationFrame(focusAnimRef.current)), []);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback((entry: CanvasHistoryEntry) => {
        if (historyCommitTimerRef.current) {
            clearTimeout(historyCommitTimerRef.current);
            historyCommitTimerRef.current = null;
        }
        applyingHistoryRef.current = true;
        setNodes(entry.nodes);
        setConnections(entry.connections);
        setChatSessions(entry.chatSessions);
        setActiveChatId(entry.activeChatId);
        setBackgroundMode(entry.backgroundMode);
        setShowImageInfo(entry.showImageInfo);
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setTimeout(() => {
            lastHistoryRef.current = entry;
            applyingHistoryRef.current = false;
            setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
        });
    }, []);

    /** 多选对齐：按整体包围盒改位置；历史快照是自动记的，不用手动 push。 */
    const alignSelectedNodes = useCallback(
        (mode: "left" | "right" | "top" | "bottom" | "centerX" | "centerY") => {
            const selected = nodesRef.current.filter((node) => selectedNodeIds.has(node.id));
            if (selected.length < 2) return;
            const bounds = nodeBounds(selected);
            const next = new Map<string, { x: number; y: number }>();
            for (const node of selected) {
                let x = node.position.x;
                let y = node.position.y;
                if (mode === "left") x = bounds.left;
                if (mode === "right") x = bounds.right - node.width;
                if (mode === "centerX") x = (bounds.left + bounds.right) / 2 - node.width / 2;
                if (mode === "top") y = bounds.top;
                if (mode === "bottom") y = bounds.bottom - node.height;
                if (mode === "centerY") y = (bounds.top + bounds.bottom) / 2 - node.height / 2;
                next.set(node.id, { x, y });
            }
            setNodes((prev) => prev.map((node) => {
                const position = next.get(node.id);
                return position ? { ...node, position } : node;
            }));
        },
        [selectedNodeIds, setNodes],
    );

    /** 等距分布：只动中间那些，首尾两个当锚点。 */
    const distributeSelectedNodes = useCallback(
        (axis: "x" | "y") => {
            const selected = nodesRef.current.filter((node) => selectedNodeIds.has(node.id));
            if (selected.length < 3) return;
            const sorted = [...selected].sort((a, b) => (axis === "x" ? a.position.x - b.position.x : a.position.y - b.position.y));
            const first = sorted[0];
            const last = sorted[sorted.length - 1];
            const start = axis === "x" ? first.position.x + first.width / 2 : first.position.y + first.height / 2;
            const end = axis === "x" ? last.position.x + last.width / 2 : last.position.y + last.height / 2;
            const step = (end - start) / (sorted.length - 1);
            const next = new Map<string, { x: number; y: number }>();
            sorted.forEach((node, index) => {
                if (index === 0 || index === sorted.length - 1 || !Number.isFinite(step)) return;
                const center = start + step * index;
                next.set(node.id, axis === "x" ? { x: center - node.width / 2, y: node.position.y } : { x: node.position.x, y: center - node.height / 2 });
            });
            setNodes((prev) => prev.map((node) => {
                const position = next.get(node.id);
                return position ? { ...node, position } : node;
            }));
        },
        [selectedNodeIds, setNodes],
    );

    /** 默认完整直拼，不让转场吃掉分镜时长。 */
    const stitchSelectedVideos = useCallback(async (mode: "quick" | "dissolve") => {
        const videos = nodesRef.current
            .filter((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Video && node.metadata?.content)
            .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y);
        if (videos.length < 2) {
            message.warning("至少选中两段视频再合成");
            return;
        }
        setDialogNodeId(null);
        const jobId = `stitch-${nanoid()}`;
        const jobs = useCanvasJobsStore.getState();
        const name = mode === "quick" ? "快速合成" : "转场合成";
        jobs.startJob(jobId, `${name} · ${videos.length} 段`, "正在读取视频片段");
        const hide = message.loading(`正在本地合成 ${videos.length} 段视频…`, 0);
        try {
            const form = new FormData();
            if (mode === "quick") {
                form.append("quick", "1");
            } else {
                form.append("transition", "0.35");
                form.append("transitionStyle", "dissolve");
                form.append("loudness", "1");
            }
            for (let index = 0; index < videos.length; index += 1) {
                const meta = videos[index].metadata;
                const blob = await readStoredBlob(meta?.storageKey, meta?.content);
                if (!blob) throw new Error(`第 ${index + 1} 段读不出来（可能已被清理）`);
                form.append("clip", blob, `clip-${index}.mp4`);
            }
            jobs.updateJob(jobId, { detail: mode === "quick" ? "正在拼接原片，规格不一致时自动适配" : "正在添加溶画转场并统一音量" });
            const result = await fetch("/local-stitch", { method: "POST", body: form });
            if (!result.ok) {
                const detail = await result.json().catch(() => ({ error: "" }));
                throw new Error(detail.error || `拼接失败（HTTP ${result.status}）`);
            }
            const output = await result.blob();
            const storageKey = `video:${nanoid()}`;
            const durationMs = Number(result.headers.get("X-Video-Duration-Ms")) || undefined;
            const outWidth = Number(result.headers.get("X-Video-Width")) || videos[0].metadata?.naturalWidth || 1280;
            const outHeight = Number(result.headers.get("X-Video-Height")) || videos[0].metadata?.naturalHeight || 720;
            // 顺带抽一帧当封面：成片节点没有 poster 时，播放前是一块黑，看着像没生成成功
            const [url, coverFile] = await Promise.all([
                setMediaBlob(storageKey, output),
                captureVideoCover(output).then((cover) => cover ? uploadImage(cover) : null).catch(() => null),
            ]);
            const last = videos[videos.length - 1];
            const node = fitVideoNode(createCanvasNode(
                CanvasNodeType.Video,
                { x: last.position.x + last.width / 2, y: last.position.y + last.height + 120 },
                { ...videoMetadata({ url, storageKey, width: outWidth, height: outHeight, durationMs, bytes: output.size, mimeType: "video/mp4" }), posterKey: coverFile?.storageKey },
            ));
            const addResult = (prev: CanvasNodeData[]) => {
                const x = last.position.x + (last.width - node.width) / 2;
                let y = last.position.y + last.height + 120;
                const column = prev.filter((n) => n.position.x < x + node.width && n.position.x + n.width > x);
                for (const n of column.sort((a, b) => a.position.y - b.position.y)) {
                    if (n.position.y >= y + node.height) break;
                    if (n.position.y + n.height > y) y = n.position.y + n.height + 120;
                }
                return [...prev, { ...node, position: { x, y }, title: `成片 · ${videos.length} 段` }];
            };
            if (loadedProjectIdRef.current === projectId) {
                setNodes(addResult);
                if (selectedNodeIdsRef.current === selectedNodeIds) setSelectedNodeIds(new Set([node.id]));
            } else {
                const source = useCanvasStore.getState().projects.find((item) => item.id === projectId);
                if (!source) throw new Error("原画布已移除，无法保存成片");
                updateProject(projectId, { nodes: addResult(source.nodes) });
            }
            const copied = result.headers.get("X-Stitch-Mode") === "copy";
            jobs.finishJob(jobId, `成片已就绪（${outWidth}×${outHeight}）${copied ? " · 画面未重新编码" : ""}`, node.id);
            message.success(`${videos.length} 段已合成${durationMs ? ` · ${durationMs / 1000} 秒` : ""}`);
        } catch (error) {
            const detail = toChineseErrorMessage(error, "拼片失败");
            jobs.failJob(jobId, detail);
            message.error(detail);
        } finally {
            hide();
        }
    }, [fitVideoNode, message, projectId, selectedNodeIds, setNodes, updateProject]);

    /** 成片导出：按入点/出点裁切后拼接，画幅可选，产出新节点 */
    const exportTimeline = useCallback(
        async (clips: TimelineClip[], options: TimelineExportOptions) => {
            const { ratio, transition, transitionStyle: style, voice, music, burnSubtitles, subtitleStyle, subtitleCues, introTitle, outroFade, letterbox } = options;
            if (!clips.length) return;
            const jobId = `stitch-${Date.now()}`;
            useCanvasJobsStore.getState().startJob(jobId, `合成成片 · ${clips.length} 段`, "正在上传片段并调用本地 ffmpeg 拼接…", 25);
            const hide = message.loading(`正在合成 ${clips.length} 段…（本地 ffmpeg）`, 0);
            try {
                const form = new FormData();
                form.append("ratio", ratio === "keep" ? "" : ratio);
                form.append("loudness", "1");
                form.append("trims", JSON.stringify(clips.map((clip) => ({
                    ...(clip.keepFull ? { start: +clip.start.toFixed(2) } : { start: +clip.start.toFixed(2), end: +clip.end.toFixed(2) }),
                    speed: clip.speed ?? 1,
                    volume: clip.volume ?? 1,
                    filter: clip.filter ?? "none",
                }))));
                if (transition > 0) {
                    form.append("transition", transition.toFixed(2));
                    form.append("transitionStyle", style);
                }
                if (burnSubtitles) {
                    form.append("burnSubtitles", "1");
                    form.append("subtitleStyle", subtitleStyle);
                    if (subtitleCues?.length) {
                        form.append("subtitleCues", JSON.stringify(subtitleCues));
                    }
                }
                if (introTitle?.trim()) form.append("introTitle", introTitle.trim());
                if (outroFade) form.append("outroFade", "1");
                if (letterbox) form.append("letterbox", "1");
                if (voice) {
                    const voiceBlob = voice.file || (await readStoredBlob(voice.storageKey, voice.url));
                    if (voiceBlob) {
                        const ext = voiceBlob.type.includes("wav") ? ".wav" : voiceBlob.type.includes("m4a") ? ".m4a" : ".mp3";
                        form.append("voice", new File([voiceBlob], voice.name.replace(/\.[^.]+$/, "") + ext, { type: voiceBlob.type || "audio/mpeg" }));
                        form.append("voiceVolume", String(voice.voiceVolume));
                        form.append("voiceOriginalVolume", String(voice.originalVolume));
                        if (voice.enhance) form.append("voiceEnhance", "1");
                    }
                }
                if (music) {
                    const musicBlob = music.file || (await readStoredBlob(music.storageKey, music.url));
                    if (musicBlob) {
                        const ext = musicBlob.type.includes("wav") ? ".wav" : ".mp3";
                        form.append("music", new File([musicBlob], `music${ext}`, { type: musicBlob.type || "audio/mpeg" }));
                        form.append("loopMusic", music.loop ? "1" : "0");
                        form.append("musicVolume", String(music.musicVolume));
                        form.append("originalVolume", String(music.originalVolume));
                        form.append("duck", music.duck ? "1" : "0");
                        form.append("duckDepth", String(music.duckDepth));
                        if (music.offsetSec && music.offsetSec > 0) {
                            form.append("musicOffsetSec", String(music.offsetSec));
                        }
                    }
                }
                for (let index = 0; index < clips.length; index += 1) {
                    const sourceNode = nodesRef.current.find((node) => node.id === clips[index].id);
                    const blob = await readStoredBlob(clips[index].storageKey || sourceNode?.metadata?.storageKey, clips[index].url);
                    if (!blob) throw new Error(`第 ${index + 1} 段读不出来（可能已被清理）`);
                    form.append("clip", new File([blob], `clip-${index}.mp4`, { type: blob.type || "video/mp4" }));
                }
                const result = await fetch("/local-stitch", { method: "POST", body: form });
                if (!result.ok) {
                    const detail = await result.json().catch(() => ({ error: "" }));
                    throw new Error(detail.error || `合成失败（HTTP ${result.status}）`);
                }
                const output = await result.blob();
                const uploaded = await uploadMediaFile(output, "video");
                const outWidth = uploaded.width || Number(result.headers.get("X-Video-Width")) || 720;
                const outHeight = uploaded.height || Number(result.headers.get("X-Video-Height")) || 1280;
                const cover = await captureVideoCover(output).catch(() => null);
                const coverFile = cover ? await uploadImage(cover).catch(() => null) : null;
                const sourceNodes = clips
                    .map((clip) => nodesRef.current.find((node) => node.id === clip.id))
                    .filter((node): node is CanvasNodeData => Boolean(node));
                const anchorNode = sourceNodes[sourceNodes.length - 1] || nodesRef.current[0];
                const outX = sourceNodes.length
                    ? Math.max(...sourceNodes.map((node) => node.position.x + node.width)) + 360
                    : (anchorNode?.position.x || 0) + (anchorNode?.width || 360) + 360;
                const outY = sourceNodes.length
                    ? Math.round((Math.min(...sourceNodes.map((node) => node.position.y)) + Math.max(...sourceNodes.map((node) => node.position.y))) / 2)
                    : anchorNode?.position.y || 0;
                const created = createCanvasNode(
                    CanvasNodeType.Video,
                    { x: outX, y: outY },
                    { ...videoMetadata({ ...uploaded, width: outWidth, height: outHeight }), posterKey: coverFile?.storageKey },
                );
                const sourceIds = sourceNodes.map((node) => node.id);
                setNodes((prev) => [...prev, fitVideoNode({ ...created, title: `成片 · ${clips.length} 段` })]);
                if (sourceIds.length) {
                    setConnections((prev) => [...prev, ...sourceIds.map((fromNodeId) => ({ id: nanoid(), fromNodeId, toNodeId: created.id }))]);
                }
                setSelectedNodeIds(new Set([created.id]));
                setSelectedConnectionId(null);
                useCanvasJobsStore.getState().finishJob(jobId, `成片已就绪（${outWidth}×${outHeight}）`, created.id);
                message.success("成片已生成");
                return created;
            } catch (error) {
                const errMsg = toChineseErrorMessage(error, "合成失败");
                useCanvasJobsStore.getState().failJob(jobId, errMsg);
                message.error(errMsg);
            } finally {
                hide();
            }
        },
        [fitVideoNode, message, setNodes],
    );

    /**
     * 一键成片：选中的视频按从左到右拼成一条竖屏成片；
     * 如果选里还带了音频节点，自动拿它当背景音乐（循环铺满 + 自动压低原声），
     * 适合「生成好几段 10 秒 → 直接出带乐的成片」。
     */
    const oneClickFilm = useCallback(() => {
        const picked = nodesRef.current.filter((node) => selectedNodeIds.has(node.id) && node.metadata?.content);
        const videos = picked.filter((node) => node.type === CanvasNodeType.Video).sort((a, b) => a.position.x - b.position.x);
        if (videos.length < 2) {
            message.warning("至少选中两段视频再一键成片");
            return;
        }
        if (videos.length > 60) {
            message.warning(`一次最多拼接 60 段视频，当前选中了 ${videos.length} 段，请精简后再试`);
            return;
        }
        const audio = picked.find((node) => node.type === CanvasNodeType.Audio);
        setFilmDialog((prev) => ({
            ...prev,
            open: true,
            videoIds: videos.map((node) => node.id),
            audioId: audio?.id || null,
            audioTitle: audio?.title || (audio ? "选中的音频" : "没有选中音频"),
        }));
    }, [message, selectedNodeIds]);

    /** 确认参数后才真正合成（支持单段视频自动配乐或多段视频拼接 + 自动匹配免费配乐） */
    const runOneClickFilm = useCallback(async () => {
        const videos = filmDialog.videoIds
            .map((id) => nodesRef.current.find((node) => node.id === id))
            .filter((node): node is CanvasNodeData => Boolean(node?.metadata?.content));
        if (!videos.length) {
            message.warning("素材不够了，重新选一次");
            setFilmDialog((prev) => ({ ...prev, open: false }));
            return;
        }
        const audio = filmDialog.audioId ? nodesRef.current.find((node) => node.id === filmDialog.audioId) : null;
        const clips: TimelineClip[] = videos.map((node) => {
            const hasDuration = Boolean(node.metadata?.durationMs && node.metadata.durationMs > 0);
            const duration = hasDuration ? Math.max(0.5, (node.metadata?.durationMs || 0) / 1000) : 10;
            return {
                id: node.id,
                title: node.title || "片段",
                url: node.metadata?.content || "",
                storageKey: node.metadata?.storageKey,
                thumb: "",
                duration,
                start: 0,
                end: duration,
                keepFull: !hasDuration,
            };
        });
        let music: TimelineMusic | null = audio?.metadata?.content
            ? {
                  url: audio.metadata.content,
                  storageKey: audio.metadata.storageKey,
                  name: audio.title || "背景音乐",
                  loop: filmDialog.loopMusic,
                  musicVolume: filmDialog.musicVolume / 100,
                  originalVolume: 1,
                  duck: true,
                  duckDepth: filmDialog.duckDepth,
              }
            : null;
        setFilmDialog((prev) => ({ ...prev, open: false }));
        if (!music && filmDialog.autoBgm) {
            const style = filmDialog.autoBgmStyle || "auto";
            const isAutoVision = style === "auto";
            const totalDurationSec = clips.reduce((sum, clip) => sum + Math.max(1, clip.end - clip.start), 0);
            const videoHints = videos
                .map((v) => String(v.metadata?.prompt || v.title || "").trim())
                .filter(Boolean)
                .join("；")
                .slice(0, 600);
            const hideBgm = message.loading(
                isAutoVision ? "正在看片分析视频画面、节奏与氛围，智能选配电影配乐…" : `正在自动匹配「${style}」配乐…`,
                0,
            );
            try {
                let profile = isAutoVision
                    ? buildVideoBgmProfile({
                          premise: videoHints || "电影感短片",
                          genre: detectFilmGenre(videoHints || "电影感短片"),
                          totalDurationSec,
                      })
                    : {
                          label: style,
                          queries: [style],
                          prefer: [style],
                          avoid: ["sfx", "sound effect", "meme", "horn"],
                          targetDurationSec: totalDurationSec,
                      };

                if (isAutoVision) {
                    const textConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
                    if (isAiConfigReady(textConfig, textConfig.model)) {
                        try {
                            const sampleNode = videos[Math.floor(videos.length / 2)] || videos[0];
                            let frameDataUrl = "";
                            if (sampleNode) {
                                const sampleBlob = await readStoredBlob(sampleNode.metadata?.storageKey, sampleNode.metadata?.content);
                                if (sampleBlob) {
                                    const tmpUrl = URL.createObjectURL(sampleBlob);
                                    try {
                                        const frameBlob = await captureVideoFrame(tmpUrl, "first", 0);
                                        frameDataUrl = await blobToRenderDataUrl(frameBlob, 768);
                                    } finally {
                                        URL.revokeObjectURL(tmpUrl);
                                    }
                                }
                            }
                            const promptText = buildVideoBgmDirectorPrompt(videoHints || "电影感短片", [], totalDurationSec);
                            let rawBgmPlan = "";
                            await requestImageQuestion(
                                textConfig,
                                [
                                    {
                                        role: "user",
                                        content: frameDataUrl
                                            ? [
                                                  { type: "text", text: promptText },
                                                  { type: "image_url", image_url: { url: frameDataUrl } },
                                              ]
                                            : promptText,
                                    },
                                ],
                                (delta) => {
                                    rawBgmPlan += delta;
                                },
                            );
                            const aiPlan = parseVideoBgmDirectorPlan(rawBgmPlan);
                            if (aiPlan) {
                                profile = {
                                    label: aiPlan.label || profile.label,
                                    queries: [aiPlan.query, ...profile.queries],
                                    prefer: [...(aiPlan.prefer || []), ...profile.prefer],
                                    avoid: [...(aiPlan.avoid || []), ...profile.avoid],
                                    targetDurationSec: totalDurationSec,
                                };
                            }
                        } catch (visionErr) {
                            console.warn("智能配乐：AI 看片分析降级到规则画像", visionErr);
                        }
                    }
                }

                const seen = new Set<string>();
                const candidates: BgmCandidate[] = [];
                for (const q of profile.queries) {
                    if (candidates.length >= 12) break;
                    const searchRes = await fetch(`/local-bgm/search?q=${encodeURIComponent(q)}&category=music`).catch(() => null);
                    if (!searchRes || !searchRes.ok) continue;
                    const searchData = (await searchRes.json()) as { items?: BgmCandidate[] };
                    for (const item of searchData.items || []) {
                        if (!item.proxyUrl || seen.has(item.id)) continue;
                        seen.add(item.id);
                        candidates.push(item);
                    }
                }
                const pickedTrack = pickBestBgmTrack(candidates, profile);
                if (pickedTrack?.proxyUrl) {
                    const audioRes = await fetch(pickedTrack.proxyUrl);
                    if (audioRes.ok) {
                        const bgmBlob = await audioRes.blob();
                        const bgmFile = new File([bgmBlob], `${pickedTrack.title.slice(0, 40) || "bgm"}.mp3`, {
                            type: bgmBlob.type || "audio/mpeg",
                        });
                        const uploadedBgm = await uploadMediaFile(bgmFile, "audio");
                        const first = videos[0];
                        const audioSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                        const bgmNode: CanvasNodeData = {
                            id: nanoid(),
                            type: CanvasNodeType.Audio,
                            title: `配乐 · ${profile.label} · ${pickedTrack.title}`,
                            position: { x: first.position.x, y: first.position.y - audioSpec.height - 48 },
                            width: Math.min(audioSpec.width, first.width || audioSpec.width),
                            height: audioSpec.height,
                            metadata: audioMetadata(uploadedBgm),
                        };
                        setNodes((prev) => [...prev, bgmNode]);
                        message.success(`已根据视频画面智能配乐（${profile.label}）：${pickedTrack.title}`);
                        music = {
                            url: uploadedBgm.url,
                            storageKey: uploadedBgm.storageKey,
                            name: pickedTrack.title || "背景音乐",
                            loop: filmDialog.loopMusic,
                            musicVolume: filmDialog.musicVolume / 100,
                            originalVolume: 1,
                            duck: true,
                            duckDepth: filmDialog.duckDepth,
                        };
                    }
                }
            } catch (error) {
                console.warn("一键成片：智能匹配配乐失败", error);
                message.warning("智能匹配配乐失败，本次按原片声音合成");
            } finally {
                hideBgm();
            }
        }
        await exportTimeline(clips, {
            ratio: filmDialog.ratio,
            transition: videos.length > 1 ? filmDialog.transition : 0,
            transitionStyle: filmDialog.transitionStyle,
            music,
            burnSubtitles: filmDialog.burnSubtitles,
            subtitleStyle: filmDialog.subtitleStyle,
        });
    }, [exportTimeline, filmDialog, message, setNodes]);


    /**
     * 智能卡点：拿选中的音频当节拍源，把选中的视频/图片按"节拍"切成等长片段铺满整首歌。
     *
     * 为什么这么做：Muse 一段视频固定 10 秒左右，直接拼是"匀速流水账"。
     * 智能卡点是先离线检测背景音乐的 BPM 和拍点，再把镜头切换卡在节拍上：
     *   - 每段按"每 N 拍切一次"（默认 1 拍）算出目标时长
     *   - 视频素材不够长就循环它，切出自己的入点/出点铺满拍的时长
     *   - 素材按从 left→right 顺序循环使用
     * 结果导出时带上这首歌，卡点成片。
     */
    const beatSyncedFilm = useCallback(async () => {
        const picked = nodesRef.current.filter((node) => selectedNodeIds.has(node.id) && node.metadata?.content);
        const videos = picked.filter((node) => node.type === CanvasNodeType.Video).sort((a, b) => a.position.x - b.position.x);
        const audio = picked.find((node) => node.type === CanvasNodeType.Audio);
        if (!videos.length) {
            message.warning("先选中至少一段视频");
            return;
        }
        if (!audio?.metadata?.content) {
            message.warning("智能卡点需要选中一个音频节点当节拍源");
            return;
        }
        const hide = message.loading("正在分析音乐节拍…", 0);
        try {
            const audioBlob = await (await fetch(audio.metadata.content)).blob();
            const resp = await fetch("/local-beats", { method: "POST", body: audioBlob, headers: { "Content-Type": audioBlob.type || "audio/mpeg" } });
            if (!resp.ok) {
                const detail = await resp.json().catch(() => ({ error: "" }));
                throw new Error(detail.error || `节拍分析失败（HTTP ${resp.status}）`);
            }
            const beat = (await resp.json()) as { bpm: number; beatInterval: number; beats: number[] };
            if (!beat.beatInterval || beat.beatInterval <= 0.12) {
                throw new Error("没检测到明显的节拍，换一首节奏更清晰的音乐试试");
            }
            const audioDuration = Math.max(1, (audio.metadata?.durationMs || 0) / 1000 || beat.beats[beat.beats.length - 1] + beat.beatInterval);
            const slot = beat.beatInterval; // 每 1 拍切一次镜头
            const clipCount = Math.max(1, Math.floor(audioDuration / slot));
            const clips: TimelineClip[] = [];
            for (let index = 0; index < clipCount; index += 1) {
                const source = videos[index % videos.length];
                const sourceDuration = Math.max(0.5, (source.metadata?.durationMs || 0) / 1000 || 10);
                // 素材比一拍长：切出一拍的窗口；素材比一拍短：整段用（卡点会略快于素材，交给循环拼）
                const span = Math.min(slot, sourceDuration);
                const start = 0;
                clips.push({ id: source.id, title: source.title || "片段", url: source.metadata?.content || "", thumb: "", duration: sourceDuration, start, end: start + span });
            }
            hide();
            message.success(`检测到约 ${beat.bpm.toFixed(0)} BPM，按节拍铺了 ${clips.length} 个镜头`);
            const music: TimelineMusic = { url: audio.metadata.content, name: audio.title || "背景音乐", loop: false, musicVolume: 1, originalVolume: 0, duck: false, duckDepth: 0 };
            await exportTimeline(clips, { ratio: "keep", transition: 0, transitionStyle: "fade", music, burnSubtitles: true, subtitleStyle: "outline" });
        } catch (error) {
            hide();
            message.error(error instanceof Error ? error.message : "智能卡点失败");
        }
    }, [exportTimeline, message, selectedNodeIds]);


    /**
     * 批量生成成片：选中的是一堆「生成配置」节点（每个配置=一条提示词=一段视频），
     * 一键把它们依次生成出来，全部完成后按从左到右拼成一条带配乐的成片。
     *
     * 为什么这么做：Muse 一次只能出 10 秒，想拍一个多镜头的短片，得一段段点生成、再手动拼。
     * 这里把「逐个生成 + 等全部完成 + 拼接 + 配乐」串成一次点击：
     *   - 只挑选中的、生成模式为视频的配置节点，按 x 排序
     *   - 若选里带一个音频节点，最后自动拿它当背景音乐
     *   - 生成是串行的（Muse 本来就串行），每段完成走同一个 handleGenerateNode
     *   - 全部完成后，从每个配置节点连出去的视频子节点里取结果，交给 exportTimeline 成片
     */
    const batchFilm = useCallback(async () => {
        const picked = nodesRef.current.filter((node) => selectedNodeIds.has(node.id));
        const configs = picked
            .filter((node) => node.type === CanvasNodeType.Config && (node.metadata?.generationMode || "video") === "video")
            .sort((a, b) => a.position.x - b.position.x);
        if (!configs.length) {
            message.warning("请选中至少一个视频「生成配置」节点（每个配置一行提示词，生成一段视频）");
            return;
        }
        const audio = picked.find((node) => node.type === CanvasNodeType.Audio && node.metadata?.content);
        const generate = generateNodeRef.current;
        if (!generate) {
            message.warning("生成器还没准备好，请稍后重试");
            return;
        }
        const hide = message.loading(`正在批量生成 ${configs.length} 段视频…（Muse 串行出片，请耐心等待）`, 0);
        const results: CanvasNodeData[] = [];
        const failures: string[] = [];
        try {
            // 串行生成：Muse 排队处理，并发提交反而互相拖慢
            for (let index = 0; index < configs.length; index += 1) {
                const config = configs[index];
                const prompt = config.metadata?.composerContent || config.metadata?.prompt || "";
                try {
                    await generate(config.id, "video", prompt);
                    // generate() 内部是 setNodes 后立刻返回，此时 React 可能还没提交，
                    // nodesRef.current 里可能还没有新建的视频子节点（以前直接读 ref 会漏掉，
                    // 导致 results 为空、整个批量成片直接 return，白生成两段）。
                    // 这里轮询等子节点出现（最多约 8 秒），拿不到再从 store 兜底。
                    const findChild = () => {
                        const edge = connectionsRef.current.find((item) => item.fromNodeId === config.id);
                        const child = edge ? nodesRef.current.find((node) => node.id === edge.toNodeId) : undefined;
                        if (child && child.type === CanvasNodeType.Video && child.metadata?.content) return child;
                        const self = nodesRef.current.find((node) => node.id === config.id);
                        if (self && self.type === CanvasNodeType.Video && self.metadata?.content) return self;
                        return null;
                    };
                    let found: CanvasNodeData | null = findChild();
                    for (let wait = 0; !found && wait < 16; wait += 1) {
                        await new Promise((resolve) => setTimeout(resolve, 500));
                        found = findChild();
                    }
                    if (!found) {
                        // 最后一招：直接从画布 store 里按"从该配置连出的视频节点"找
                        const stored = useCanvasStore.getState().projects.find((item) => item.id === projectId);
                        const edge = stored?.connections?.find((item) => item.fromNodeId === config.id);
                        const node = edge ? stored?.nodes?.find((item) => item.id === edge.toNodeId) : undefined;
                        if (node && node.type === CanvasNodeType.Video && node.metadata?.content) found = node as CanvasNodeData;
                    }
                    if (found) results.push(found);
                    else failures.push(config.title || `配置 ${index + 1}`);
                } catch (error) {
                    failures.push(config.title || `配置 ${index + 1}`);
                    console.warn("批量生成某段失败", error);
                }
            }
            hide();
            if (!results.length) {
                message.error("一段都没生成成功，检查生成配置或稍后重试");
                return;
            }
            // results 已按第 1..N 段顺序收集，直接按段序拼接
            const ordered = results;
            const clips: TimelineClip[] = ordered.map((node) => {
                const duration = Math.max(0.5, (node.metadata?.durationMs || 0) / 1000 || 10);
                return { id: node.id, title: node.title || "片段", url: node.metadata?.content || "", thumb: "", duration, start: 0, end: duration };
            });
            const music: TimelineMusic | null = audio?.metadata?.content
                ? { url: audio.metadata.content, name: audio.title || "背景音乐", loop: true, musicVolume: 0.35, originalVolume: 1, duck: true, duckDepth: 14 }
                : null;
            if (failures.length) message.warning(`${failures.length} 段生成失败，先用成功的 ${results.length} 段成片`);
            await exportTimeline(clips, { ratio: "keep", transition: 0, transitionStyle: "fade", music, burnSubtitles: true, subtitleStyle: "outline" });
        } catch (error) {
            hide();
            message.error(error instanceof Error ? error.message : "批量成片失败");
        }
    }, [exportTimeline, message, selectedNodeIds]);


    /**
     * 智能成片（一键全流程）：输入一句主题/场景，自动完成
     *   ① 生成主角/对手两张三视图（图片节点）
     *   ② 按 6 段分镜建好「生成配置」节点，并把两张三视图连成参考
     *   ③ 逐段串行生成（复用 handleGenerateNode，自动带走参考图保证人物一致）
     *   ④ 全部出片后按从左到右拼成一条竖屏成片
     * 分镜提示词全程 ZeroBlood（Muse 会拒流血类描述）。
     */
    useEffect(() => {
        if (!autoFilmOpen) return;
        let cancelled = false;
        setMuseVideoCount(null);
        void fetch("/muse2api/accounts", { cache: "no-store" })
            .then((res) => (res.ok ? res.json() : null))
            .then((data: { stats?: { usable?: number; ready?: number }; accounts?: Array<{ enabled?: boolean; ready?: boolean }> } | null) => {
                if (cancelled || !data) return;
                const ready = typeof data.stats?.usable === "number"
                    ? data.stats.usable
                    : typeof data.stats?.ready === "number"
                      ? data.stats.ready
                      : (data.accounts || []).filter((a) => a.enabled && a.ready).length;
                setMuseReadyCount(ready);
                setMuseVideoCount(data.accounts ? videoCapacity(data.accounts).available : ready);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [autoFilmOpen]);

    const analyzeMvTrack = useCallback(
        async (source: { file?: File | null; nodeId?: string; name?: string }, offsetOverride?: number) => {
            setMvAnalyzing(true);
            try {
                let blob: Blob | null = source.file || null;
                let fileName = source.name || source.file?.name || "music.mp3";
                if (!blob && source.nodeId) {
                    const audioNode = nodesRef.current.find((n) => n.id === source.nodeId && n.type === CanvasNodeType.Audio);
                    if (audioNode) {
                        fileName = audioNode.title || fileName;
                        blob = await readStoredBlob(audioNode.metadata?.storageKey, audioNode.metadata?.content);
                    }
                }
                if (!blob) {
                    message.warning("请先选择或上传一首音乐文件");
                    return null;
                }
                const form = new FormData();
                const ext = blob.type.includes("wav") ? ".wav" : ".mp3";
                const safeName = /\.[a-z0-9]{2,5}$/i.test(fileName) ? fileName : `${fileName}${ext}`;
                form.append("audio", new File([blob], safeName, { type: blob.type || "audio/mpeg" }));
                form.append("segments", String(Math.max(1, Math.min(20, Math.round(autoSegments || 6)))));
                form.append("shotSeconds", String(autoShotSeconds));
                const useOffset = offsetOverride !== undefined ? offsetOverride : mvStartOffsetSec;
                form.append("startOffsetSec", String(Math.max(0, useOffset)));
                form.append("detectLyrics", "1");

                const res = await fetch("/local-music-analyze", { method: "POST", body: form });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({ error: "" }));
                    throw new Error(err.error || `音乐分析失败（HTTP ${res.status}）`);
                }
                const data = (await res.json()) as MusicAnalysisData;
                setMvAnalysis(data);
                if (data.hasLyrics && data.lyrics.length > 0 && !mvCustomLyrics.trim()) {
                    setMvCustomLyrics(data.lyrics.map((c) => c.text).join("\n"));
                }
                message.success(
                    `分析完成：${data.bpm || "--"} BPM · ${data.segments.length} 段卡点${data.hasLyrics ? ` · 识别到 ${data.lyrics.length} 句歌词` : " · 纯音乐节拍模式"}`,
                );
                return data;
            } catch (error) {
                message.error(error instanceof Error ? error.message : "音乐分析失败");
                return null;
            } finally {
                setMvAnalyzing(false);
            }
        },
        [autoSegments, autoShotSeconds, mvStartOffsetSec, mvCustomLyrics, message],
    );

    const planAutoDirectorShots = useCallback(async () => {
        const premise = autoPremise.trim();
        if (autoFilmMode === "music") {
            if (!mvAnalysis) {
                message.warning("请先选择音乐并完成节拍分析");
                return;
            }
            const effectiveSegs = mvCustomLyrics.trim()
                ? applyCustomLyricsToSegments(mvAnalysis.segments, mvCustomLyrics).segments
                : mvAnalysis.segments;
            const enrichedAnalysis: MusicAnalysisData = { ...mvAnalysis, segments: effectiveSegs };
            const promptText = buildMusicDirectorPrompt({
                premise,
                trackTitle: mvTrackName,
                analysis: enrichedAnalysis,
                mode: mvMode,
                genreChoice: autoGenre,
                visualStyle: autoVisualStyle,
                ratio: autoRatio,
                shotSeconds: autoShotSeconds,
                characters: mvMode === "story" ? autoCharacters : [],
            });
            setAutoPlanning(true);
            try {
                let raw = "";
                let sourceLabel = "WorkBuddy MV导演";
                try {
                    const res = await fetch("/local-director-plan", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                        body: JSON.stringify({ prompt: promptText }),
                    });
                    if (res.ok) {
                        const data = (await res.json()) as { text?: string; source?: string };
                        raw = String(data.text || "");
                        if (data.source === "muse") sourceLabel = "Muse MV导演";
                        else if (data.source === "codex") sourceLabel = "Codex MV导演";
                    }
                } catch {
                    // 降级到本地 MV 分镜引擎
                }
                const plan = parseDirectorPlan(raw, enrichedAnalysis.segments.length) || buildMusicFallbackPlan({
                    premise,
                    trackTitle: mvTrackName,
                    analysis: enrichedAnalysis,
                    mode: mvMode,
                    genreChoice: autoGenre,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    shotSeconds: autoShotSeconds,
                    characters: mvMode === "story" ? autoCharacters : [],
                });
                setAutoDirectorPlan(plan);
                setAutoDraftShots(plan.shots);
                setAutoDraftOpen(true);
                message.success(`${raw ? sourceLabel : "MV 节奏引擎"}已按音乐节拍规划 ${plan.shots.length} 段 MV 分镜`);
            } finally {
                setAutoPlanning(false);
            }
            return;
        }
        if (!premise) {
            message.warning("先输入一句电影主题，或点上方灵感标签一键填入");
            return;
        }
        const charNames = autoCharacters.map((c) => c.name.trim()).filter(Boolean);
        const promptText = buildDirectorPlanPrompt(premise, autoSegments, autoGenre, autoShotSeconds, autoVisualStyle, autoCharacters);
        setAutoPlanning(true);
        try {
            let raw = "";
            let sourceLabel = "WorkBuddy 导演";
            // 优先走本机 WorkBuddy / Muse / Codex（无需单独配 OpenAI 文本 API Key）
            try {
                const res = await fetch("/local-director-plan", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                    body: JSON.stringify({ prompt: promptText }),
                });
                if (res.ok) {
                    const data = (await res.json()) as { text?: string; source?: string };
                    raw = String(data.text || "");
                    if (data.source === "muse") sourceLabel = "Muse 导演";
                    else if (data.source === "codex") sourceLabel = "Codex 导演";
                }
            } catch {
                // 本机通道不可用时再尝试已配置的文本渠道
            }
            if (!raw) {
                const textConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
                if (isAiConfigReady(textConfig, textConfig.model)) {
                    sourceLabel = "AI 导演";
                    await requestImageQuestion(textConfig, [{ role: "user", content: promptText }], (delta) => {
                        raw += delta;
                    });
                }
            }
            const plan = parseDirectorPlan(raw, autoSegments);
            if (plan && plan.shots.length === autoSegments) {
                setAutoDirectorPlan(plan);
                setAutoDraftShots(plan.shots);
                setAutoDraftNarration(plan.narration || buildFilmNarration(premise, detectFilmGenre(premise, autoGenre)));
                setAutoDraftOpen(true);
                message.success(`${sourceLabel}已按主题规划 ${plan.shots.length} 段（每段 ${autoShotSeconds}s）院线级细致分镜`);
            } else {
                setAutoDraftShots(buildSegmentShots(premise, autoSegments, autoGenre, autoShotSeconds, charNames));
                setAutoDraftNarration(buildFilmNarration(premise, detectFilmGenre(premise, autoGenre)));
                setAutoDraftOpen(true);
                message.info("已按当前主题与角色拆解生成院线级细致分镜，可直接微调");
            }
        } catch {
            setAutoDraftShots(buildSegmentShots(premise, autoSegments, autoGenre, autoShotSeconds, charNames));
            setAutoDraftNarration(buildFilmNarration(premise, detectFilmGenre(premise, autoGenre)));
            setAutoDraftOpen(true);
            message.info("已按当前主题与角色拆解生成院线级细致分镜，可直接微调");
        } finally {
            setAutoPlanning(false);
        }
    }, [autoPremise, autoSegments, autoShotSeconds, autoGenre, autoVisualStyle, autoCharacters, effectiveConfig, message]);

    const resumeBusy = useRef(false);
    const resumeProduct = useCallback(function resume(ids: string[], jobId: string, plan: DirectorPlan | null = null) {
        const jobs = useCanvasJobsStore.getState();
        const read = () => {
            if (loadedProjectIdRef.current !== projectId || !generateNodeRef.current) throw Error("请回到原画布再继续");
            const batch = productBatches(nodesRef.current, connectionsRef.current).find(g => g.length === ids.length && g.every((s,i) => s.cfg.id === ids[i]));
            if (!batch) throw Error("原分镜或连线不完整，请检查首帧和生成配置");
            const state = resumeState(batch);
            const active = new Set([...generationRequestsRef.current.values()].map(r => r.originNodeId));
            if (state.busy || batch.some(s => active.has(s.frame.id) || active.has(s.cfg.id))) throw Error("还有镜头正在生成，请等当前任务结束");
            return { batch, ...state };
        };
        const run = async (approved: ReturnType<typeof read>) => {
            if (resumeBusy.current) return;
            resumeBusy.current = true;
            setAutoFilmOpen(false);
            jobs.startJob(jobId, "商品大片 TVC · " + ids.length + " 段", "核对已有素材");
            try {
                for (const item of approved.missing) {
                    const i = item.index - 1;
                    const current = read();
                    if (current.takes[i].length) continue;
                    const {frame,cfg} = current.batch[i];
                    if (current.frames.includes(current.batch[i])) {
                        if (!approved.frames.some(s => s.frame.id === frame.id) || !frame.metadata?.prompt) throw Error("请先检查第 " + item.index + " 镜首帧");
                        jobs.updateJob(jobId, {detail: "补第 " + item.index + " 镜首帧"});
                        await generateNodeRef.current!(frame.id, "image", frame.metadata.prompt);
                        await new Promise(r => setTimeout(r,350));
                    }
                    const ready = read();
                    if (ready.takes[i].length) continue;
                    if (ready.frames.some(s => s.index === item.index)) throw Error("第 " + item.index + " 镜首帧未就绪，已暂停");
                    const prompt = cfg.metadata?.composerContent || cfg.metadata?.prompt;
                    if (!prompt) throw Error("缺少第 " + item.index + " 镜提示词");
                    jobs.updateJob(jobId, {detail: "补第 " + item.index + " 镜视频", progress: Math.round(80*i/ids.length)});
                    await generateNodeRef.current!(cfg.id, "video", prompt);
                    await new Promise(r => setTimeout(r,350));
                    if (!read().takes[i].length) throw Error("第 " + item.index + " 镜未完成，请查看视频节点原因，已保留其他镜头");
                }
                const {batch,takes,missing} = read();
                if (missing.length) throw Error("素材已变化，请重新确认缺镜");
                const first = batch[0].cfg;
                const sceneText = plan?.title || first.title;
                const shots = batch.map(({cfg}) => ({title: cfg.title, prompt: cfg.metadata?.composerContent || cfg.metadata?.prompt || ""}));
                filmSelectContextRef.current = {sceneText, shots, genre: detectFilmGenre(sceneText), startX:first.position.x, startY:first.position.y,
                    imgWidth:NODE_DEFAULT_SIZE[CanvasNodeType.Image].width, jobId, directorPlan:plan};
                setFilmSelectSegments(shots.map((s,i) => ({segmentIndex:i, title:s.title, takes:takes[i]})));
                setFilmSelectOpen(true);
                jobs.updateJob(jobId,{detail:"镜头已齐，请挑片合成",progress:86});
            } catch (e) {
                jobs.failJob(jobId, e instanceof Error ? e.message : "补镜失败");
                jobs.updateJob(jobId,{onContinue:()=>resume(ids,jobId,plan),continueLabel:"继续生成"});
            } finally {
                resumeBusy.current = false;
            }
        };
        try {
            if (resumeBusy.current) throw Error("正在补镜，请勿重复提交");
            const state = read();
            modal.confirm({
                title:"继续商品大片 · 已有 " + (ids.length-state.missing.length) + "/" + ids.length + " 镜视频",
                content:<div>{state.missing.length ? "将补 " + state.frames.length + " 张首帧，并为第 " + state.missing.map(s=>s.index).join("、") + " 镜各生成一条视频，消耗模型额度。若已达每日上限，请恢复后再继续。" : "无需重新生成。"} 保留已有素材，完成后手动挑片，沿用当前合成设置。</div>,
                okText:state.missing.length ? "确认补镜" : "挑片合成", cancelText:"取消", onOk:()=>{void run(state);},
            });
        } catch(e) { message.warning(e instanceof Error ? e.message : "无法继续"); }
    }, [projectId,modal,message]);

    const finalizeSmartFilm = useCallback(
        async (
            ordered: CanvasNodeData[],
            ctx: {
                batch?: BatchFilmQueueItem;
                sceneText: string;
                shots: DirectorShot[];
                genre: FilmGenre;
                startX: number;
                startY: number;
                imgWidth: number;
                jobId: string;
                directorPlan: DirectorPlan | null;
                musicCtx?: {
                    trackFile: File | null;
                    trackNodeId: string;
                    trackName: string;
                    analysis: MusicAnalysisData;
                    startOffsetSec: number;
                    customCues: MusicCue[];
                    burnLyrics: boolean;
                    mvMode: MusicVideoMode;
                };
            },
        ) => {
            const jobsStore = useCanvasJobsStore.getState();
            const mvStitch = ctx.musicCtx
                ? buildMusicStitchPlan(ctx.musicCtx.analysis, ctx.musicCtx.startOffsetSec, ctx.musicCtx.customCues)
                : null;
            const clips: TimelineClip[] = ordered.map((node, index) => {
                const hasDuration = Boolean(node.metadata?.durationMs && node.metadata.durationMs > 0);
                const duration = hasDuration ? Math.max(0.5, (node.metadata?.durationMs || 0) / 1000) : (ctx.batch?.shotSeconds ?? autoShotSeconds);
                if (mvStitch && mvStitch.segmentDurations[index]) {
                    const targetEnd = Math.min(duration, Math.max(1.2, mvStitch.segmentDurations[index]));
                    return { id: node.id, title: node.title || `MV段${index + 1}`, url: node.metadata?.content || "", storageKey: node.metadata?.storageKey, thumb: "", duration, start: 0, end: targetEnd, keepFull: false };
                }
                return { id: node.id, title: node.title || "片段", url: node.metadata?.content || "", storageKey: node.metadata?.storageKey, thumb: "", duration, start: 0, end: duration, keepFull: !hasDuration };
            });

            if (ctx.musicCtx && mvStitch) {
                const mvAudioNode = ctx.musicCtx.trackNodeId
                    ? nodesRef.current.find((node) => node.id === ctx.musicCtx!.trackNodeId)
                    : undefined;
                const mvMusic: TimelineMusic | null = ctx.musicCtx.trackFile
                    ? {
                          file: ctx.musicCtx.trackFile,
                          name: ctx.musicCtx.trackName || ctx.musicCtx.trackFile.name,
                          loop: false,
                          musicVolume: 1,
                          originalVolume: 0.06,
                          duck: false,
                          duckDepth: 0,
                          offsetSec: ctx.musicCtx.startOffsetSec,
                      }
                    : mvAudioNode?.metadata?.content
                      ? {
                            url: mvAudioNode.metadata.content,
                            storageKey: mvAudioNode.metadata.storageKey,
                            name: ctx.musicCtx.trackName || mvAudioNode.title || "MV 主歌曲",
                            loop: false,
                            musicVolume: 1,
                            originalVolume: 0.06,
                            duck: false,
                            duckDepth: 0,
                            offsetSec: ctx.musicCtx.startOffsetSec,
                        }
                      : null;
                jobsStore.updateJob(ctx.jobId, { detail: "正在按音乐节拍精准裁切并合成 MV 成片…", progress: 94 });
                const finalVideo = await exportTimeline(clips, {
                    ratio: (ctx.batch?.ratio ?? autoRatio),
                    transition: mvStitch.transition,
                    transitionStyle: mvStitch.transitionStyle,
                    music: mvMusic,
                    burnSubtitles: ctx.musicCtx.burnLyrics && mvStitch.subtitleCues.length > 0,
                    subtitleStyle: (ctx.batch?.subtitleStyle ?? autoSubtitleStyle) as "outline" | "bar" | "punch" | "yellow" | "minimal",
                    subtitleCues: mvStitch.subtitleCues.length > 0 ? mvStitch.subtitleCues : undefined,
                    // MV 模式遵循主歌曲母版法则：不插入片头黑幕卡，保证第 1 帧严格对齐音乐拍点
                    outroFade: autoOutroFade,
                    letterbox: (ctx.batch?.letterbox ?? autoLetterbox),
                });
                if (!finalVideo) throw new Error("合成未完成，请查看画布任务中的导出错误");
                if (finalVideo && ctx.musicCtx.trackNodeId) {
                    const audioNodeId = ctx.musicCtx.trackNodeId;
                    setConnections((prev) =>
                        prev.some((c) => c.fromNodeId === audioNodeId && c.toNodeId === finalVideo.id)
                            ? prev
                            : [...prev, { id: nanoid(), fromNodeId: audioNodeId, toNodeId: finalVideo.id }],
                    );
                }
                jobsStore.finishJob(ctx.jobId, `已完成 ${ordered.length} 段卡点 MV 成片`, finalVideo?.id);
                return;
            }

            const musicNode = autoMusicNodeId ? nodesRef.current.find((node) => node.id === autoMusicNodeId) : undefined;
            let music: TimelineMusic | null = musicNode?.metadata?.content
                ? { url: musicNode.metadata.content, storageKey: musicNode.metadata.storageKey, name: musicNode.title || "背景音乐", loop: true, musicVolume: 0.35, originalVolume: 1, duck: true, duckDepth: 14 }
                : null;
            if (!music && autoMatchBgm) {
                const totalDurationSec = clips.reduce((sum, clip) => sum + Math.max(1, clip.end - clip.start), 0);
                let profile = buildVideoBgmProfile({ premise: ctx.sceneText, shots: ctx.shots, genre: ctx.genre, totalDurationSec });
                jobsStore.updateJob(ctx.jobId, { detail: `正在分析成片画面与节奏，匹配「${profile.label}」配乐…`, progress: 88 });
                const hideBgm = message.loading(`智能成片：正在根据成片画面与时长匹配「${profile.label}」配乐…`, 0);
                try {
                    const textConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
                    if (isAiConfigReady(textConfig, textConfig.model)) {
                        try {
                            const sampleNode = ordered[Math.floor(ordered.length / 2)] || ordered[0];
                            let frameDataUrl = "";
                            if (sampleNode) {
                                const sampleBlob = await readStoredBlob(sampleNode.metadata?.storageKey, sampleNode.metadata?.content);
                                if (sampleBlob) {
                                    const tmpUrl = URL.createObjectURL(sampleBlob);
                                    try {
                                        const frameBlob = await captureVideoFrame(tmpUrl, "first", 0);
                                        frameDataUrl = await blobToRenderDataUrl(frameBlob, 768);
                                    } finally {
                                        URL.revokeObjectURL(tmpUrl);
                                    }
                                }
                            }
                            const promptText = buildVideoBgmDirectorPrompt(ctx.sceneText, ctx.shots, totalDurationSec);
                            let rawBgmPlan = "";
                            await requestImageQuestion(
                                textConfig,
                                [
                                    {
                                        role: "user",
                                        content: frameDataUrl
                                            ? [
                                                  { type: "text", text: promptText },
                                                  { type: "image_url", image_url: { url: frameDataUrl } },
                                              ]
                                            : promptText,
                                    },
                                ],
                                (delta) => {
                                    rawBgmPlan += delta;
                                },
                            );
                            const aiPlan = parseVideoBgmDirectorPlan(rawBgmPlan);
                            if (aiPlan) {
                                profile = {
                                    label: aiPlan.label || profile.label,
                                    queries: [aiPlan.query, ...profile.queries],
                                    prefer: [...(aiPlan.prefer || []), ...profile.prefer],
                                    avoid: [...(aiPlan.avoid || []), ...profile.avoid],
                                    targetDurationSec: totalDurationSec,
                                };
                            }
                        } catch (error) {
                            console.warn("智能成片：AI 音乐总监分析降级到规则画像", error);
                        }
                    }

                    const seen = new Set<string>();
                    const candidates: BgmCandidate[] = [];
                    for (const q of [...profile.queries, genreBgmKeyword(ctx.genre)]) {
                        if (candidates.length >= 12) break;
                        const searchRes = await fetch(`/local-bgm/search?q=${encodeURIComponent(q)}&category=music`).catch(() => null);
                        if (!searchRes || !searchRes.ok) continue;
                        const searchData = (await searchRes.json()) as { items?: BgmCandidate[] };
                        for (const item of searchData.items || []) {
                            if (!item.proxyUrl || seen.has(item.id)) continue;
                            seen.add(item.id);
                            candidates.push(item);
                        }
                    }
                    const pickedTrack = pickBestBgmTrack(candidates, profile);
                    if (pickedTrack?.proxyUrl) {
                        const audioRes = await fetch(pickedTrack.proxyUrl);
                        if (audioRes.ok) {
                            const bgmBlob = await audioRes.blob();
                            const bgmFile = new File([bgmBlob], `${pickedTrack.title.slice(0, 40) || "bgm"}.mp3`, {
                                type: bgmBlob.type || "audio/mpeg",
                            });
                            const uploadedBgm = await uploadMediaFile(bgmFile, "audio");
                            const audioSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                            const bgmWidth = Math.min(audioSpec.width, ctx.imgWidth);
                            const bgmNode: CanvasNodeData = {
                                id: nanoid(),
                                type: CanvasNodeType.Audio,
                                title: `配乐 · ${profile.label} · ${pickedTrack.title}`,
                                position: { x: ctx.startX - bgmWidth - 64, y: ctx.startY },
                                width: bgmWidth,
                                height: audioSpec.height,
                                metadata: audioMetadata(uploadedBgm),
                            };
                            setNodes((prev) => [...prev, bgmNode]);
                            jobsStore.updateJob(ctx.jobId, { detail: `已按视频匹配「${profile.label}」配乐：${pickedTrack.title}`, progress: 91 });
                            music = {
                                url: uploadedBgm.url,
                                storageKey: uploadedBgm.storageKey,
                                name: pickedTrack.title || "背景音乐",
                                loop: true,
                                musicVolume: 0.35,
                                originalVolume: 1,
                                duck: true,
                                duckDepth: 14,
                            };
                        }
                    }
                } catch (error) {
                    console.warn("智能成片：自动匹配配乐失败，退回原片声音", error);
                } finally {
                    hideBgm();
                }
            }
            let voice: TimelineVoice | null = null;
            let exactSubtitleCues: Array<{ start: number; end: number; text: string }> | undefined;
            if (autoVoiceMode === "custom") {
                if (autoVoiceLocalFile) {
                    voice = {
                        file: autoVoiceLocalFile,
                        name: autoVoiceLocalFile.name || "本地配音",
                        voiceVolume: 1,
                        originalVolume: autoVoiceAmbient,
                        enhance: false,
                    };
                } else if (autoVoiceNodeId) {
                    const vNode = nodesRef.current.find((node) => node.id === autoVoiceNodeId);
                    if (vNode?.metadata?.content) {
                        voice = {
                            url: vNode.metadata.content,
                            storageKey: vNode.metadata.storageKey,
                            name: vNode.title || "画布配音",
                            voiceVolume: 1,
                            originalVolume: autoVoiceAmbient,
                            enhance: false,
                        };
                    }
                }
            } else if (autoVoiceMode === "ai") {
                const narrationScript = (ctx.batch?.narration ?? autoDraftNarration).trim() || ctx.directorPlan?.narration || buildFilmNarration(ctx.sceneText, ctx.genre);
                if (narrationScript.trim()) {
                    jobsStore.updateJob(ctx.jobId, { detail: "正在合成电影配音轨…", progress: 92 });
                    const hideVoice = message.loading("智能成片：正在合成电影配音 / 多角色对白…", 0);
                    try {
                        let engine: "cosy" | "edge" = autoVoiceEngine === "edge" ? "edge" : "cosy";
                        if (autoVoiceEngine === "auto") {
                            const health = (await fetch("/tts/health", { method: "POST", cache: "no-store" })
                                .then((response) => (response.ok ? response.json() : null))
                                .catch(() => null)) as { ready?: boolean } | null;
                            engine = health?.ready ? "cosy" : "edge";
                        }
                        const mergedVoices: Record<string, string> = {};
                        if (autoVoiceId) mergedVoices["旁白"] = autoVoiceId;
                        for (const [role, vid] of Object.entries(autoRoleVoices)) {
                            if (role.trim() && vid.trim()) mergedVoices[role.trim()] = vid.trim();
                        }
                        const voicePreset = Object.keys(mergedVoices).length ? mergedVoices : undefined;
                        const voiceResult = (await fetch("/tts/script", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                                text: narrationScript,
                                engine,
                                speed: autoVoiceSpeed,
                                style: autoVoiceStyle,
                                voices: voicePreset,
                            }),
                        }).then((response) => response.json())) as { audio?: string; segments?: Array<{ start: number; end: number; text: string }>; error?: { message?: string } };
                        if (voiceResult.audio) {
                            if (Array.isArray(voiceResult.segments) && voiceResult.segments.length) {
                                exactSubtitleCues = voiceResult.segments.map((seg) => ({
                                    start: seg.start,
                                    end: seg.end,
                                    text: seg.text,
                                }));
                            }
                            const voiceBlob = await (await fetch(voiceResult.audio)).blob();
                            const uploadedVoice = await uploadMediaFile(voiceBlob, "audio");
                            const audioSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                            const voiceWidth = Math.min(audioSpec.width, ctx.imgWidth);
                            const voiceNode: CanvasNodeData = {
                                id: nanoid(),
                                type: CanvasNodeType.Audio,
                                title: `电影配音 · ${engine === "cosy" ? "本地真人" : "Edge"}`,
                                position: { x: ctx.startX - voiceWidth - 64, y: ctx.startY + (music ? audioSpec.height + 32 : 0) },
                                width: voiceWidth,
                                height: audioSpec.height,
                                metadata: audioMetadata(uploadedVoice),
                            };
                            setNodes((prev) => [...prev, voiceNode]);
                            voice = {
                                url: uploadedVoice.url,
                                storageKey: uploadedVoice.storageKey,
                                name: voiceNode.title || "电影配音",
                                voiceVolume: 1,
                                originalVolume: autoVoiceAmbient,
                                enhance: true,
                            };
                        } else if (voiceResult.error?.message) {
                            message.warning(`配音合成跳过：${voiceResult.error.message}`);
                        }
                    } catch (error) {
                        console.warn("智能成片：自动合成配音失败，退回原片声音", error);
                    } finally {
                        hideVoice();
                    }
                }
            }

            const resolvedTrans = (ctx.batch?.transition ?? autoTransition) === "auto"
                ? defaultTransitionForGenre(ctx.genre)
                : (ctx.batch?.transition ?? autoTransition) === "none"
                    ? { transition: 0, transitionStyle: "fade" as const }
                    : { transition: (ctx.batch?.transition ?? autoTransition) === "dissolve" ? 0.25 : 0.2, transitionStyle: (ctx.batch?.transition ?? autoTransition) };
            jobsStore.updateJob(ctx.jobId, { detail: "正在拼接最终成片…", progress: 94 });
            const finalVideo = await exportTimeline(clips, {
                ratio: (ctx.batch?.ratio ?? autoRatio),
                transition: resolvedTrans.transition,
                transitionStyle: resolvedTrans.transitionStyle,
                voice,
                music,
                burnSubtitles: autoBurnSubtitles,
                subtitleStyle: (ctx.batch?.subtitleStyle ?? autoSubtitleStyle) as "outline" | "bar" | "punch" | "yellow" | "minimal",
                subtitleCues: exactSubtitleCues,
                introTitle: (ctx.batch?.introTitle ?? autoIntroTitle).trim() || undefined,
                outroFade: autoOutroFade,
                letterbox: (ctx.batch?.letterbox ?? autoLetterbox),
            });
            if (!finalVideo) throw new Error("合成未完成，请查看画布任务中的导出错误");
            if (finalVideo) {
                const segConfigIds = ordered.map((vidNode) => {
                    const incoming = connectionsRef.current.find((c) => c.toNodeId === vidNode.id);
                    const src = incoming ? nodesRef.current.find((n) => n.id === incoming.fromNodeId && n.type === CanvasNodeType.Config) : undefined;
                    return src?.id || "";
                });
                const recipe: FilmRemixRecipe = {
                    version: 1,
                    mode: (ctx.batch?.mode ?? autoFilmMode),
                    title: (ctx.batch?.introTitle ?? autoIntroTitle).trim() || ctx.sceneText.slice(0, 14) || "智能成片",
                    segmentNodeIds: ordered.map((n) => n.id),
                    segmentConfigIds: segConfigIds,
                    segmentTitles: ordered.map((n, idx) => ctx.shots[idx]?.title || n.title || `镜${idx + 1}`),
                    bgmNodeId: autoMusicNodeId || undefined,
                    ratio: (ctx.batch?.ratio ?? autoRatio),
                    transition: (ctx.batch?.transition ?? autoTransition),
                    burnSubtitles: autoBurnSubtitles,
                    subtitleStyle: (ctx.batch?.subtitleStyle ?? autoSubtitleStyle) as "outline" | "bar" | "punch" | "yellow" | "minimal",
                    introTitle: (ctx.batch?.introTitle ?? autoIntroTitle).trim(),
                    outroFade: autoOutroFade,
                    letterbox: (ctx.batch?.letterbox ?? autoLetterbox),
                    voiceMode: autoVoiceMode,
                    voiceNarration: (ctx.batch?.narration ?? autoDraftNarration),
                    createdAt: Date.now(),
                };
                setNodes((prev) =>
                    prev.map((n) => (n.id === finalVideo.id ? { ...n, metadata: { ...n.metadata, filmRecipe: recipe } } : n)),
                );
                if ((ctx.batch?.mode ?? autoFilmMode) === "story") {
                    const prevLatest = loadSeriesSnapshots(projectId)[0];
                    const baseSeriesName = ((ctx.batch?.introTitle ?? autoIntroTitle).trim() || ctx.sceneText.slice(0, 10) || "连载短剧").replace(/[\s·\-]*第\d+集$/, "");
                    const nextNum = prevLatest && prevLatest.seriesTitle === baseSeriesName ? prevLatest.episodeNumber + 1 : 1;
                    const updated = saveSeriesSnapshot({
                        id: `ep-${finalVideo.id}`,
                        projectId: projectId || "default",
                        seriesTitle: baseSeriesName,
                        episodeNumber: nextNum,
                        premise: ctx.sceneText,
                        genre: autoGenre,
                        visualStyle: (ctx.batch?.visualStyle ?? autoVisualStyle),
                        ratio: (ctx.batch?.ratio ?? autoRatio),
                        shotSeconds: (ctx.batch?.shotSeconds ?? autoShotSeconds),
                        segments: ordered.length,
                        characters: autoCharacters.map((c) => ({ name: c.name, desc: c.desc, nodeId: c.nodeId })),
                        sceneRefNodeId: autoSceneRefMode !== "none" && autoSceneRefMode !== "auto" && autoSceneRefMode !== "local" ? autoSceneRefMode : undefined,
                        voiceMode: autoVoiceMode,
                        voiceId: autoVoiceId || undefined,
                        roleVoices: autoRoleVoices,
                        finalVideoNodeId: finalVideo.id,
                        createdAt: Date.now(),
                    });
                    setSeriesSnapshots(updated);
                }
            }
            jobsStore.finishJob(ctx.jobId, `已完成 ${ordered.length} 段电影成片`, finalVideo?.id);
            if (ctx.batch) useBatchFilmStore.getState().updateItem(ctx.batch.id, { status: "done", finishedAt: Date.now(), detail: "已完成出片" });
        },
        [autoShotSeconds, autoMusicNodeId, autoMatchBgm, autoVoiceMode, autoVoiceEngine, autoVoiceId, autoVoiceStyle, autoRoleVoices, autoVoiceSpeed, autoVoiceAmbient, autoVoiceNodeId, autoVoiceLocalFile, autoDraftNarration, autoTransition, autoRatio, autoBurnSubtitles, autoSubtitleStyle, autoIntroTitle, autoOutroFade, autoLetterbox, effectiveConfig, exportTimeline, message],
    );

    const narrationVariation = useRef(0);
    const polishTvcNarrationWithAi = useCallback(
        async (opts: {
            productName?: string;
            sellingPoints?: string;
            scene?: string;
            audience?: string;
            slogan?: string;
            appearance?: string;
            category?: ProductCategory;
            tone?: ProductTvcTone;
            segments?: number;
            shotSeconds?: number;
            previous?: string;
        }) => {
            const request = ++narrationVariation.current;
            const prompt = buildProductTvcNarrationPrompt({
                ...opts,
                variation: request - 1,
            }) + "\n" + creatorNotes;
            try {
                const res = await fetch("/local-director-plan", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                    body: JSON.stringify({ prompt }),
                });
                if (!res.ok) return false;
                const data = (await res.json()) as { text?: string };
                const lines = String(data.text || "")
                    .split(/\r?\n/)
                    .map((l) => l.trim().replace(/^[-*•\d.、\s]+/, ""))
                    .filter((l) => /^旁白[（(][^）)]+[）)][:：]/.test(l));
                if (lines.length === (opts.segments || 4) && request === narrationVariation.current) {
                    setAutoDirectorPlan(null);
                    setAutoDraftNarration(lines.join("\n"));
                    return true;
                }
            } catch {
                // 保留高质量本地四幕模板旁白
            }
            return false;
        },
        [creatorNotes],
    );

    const applyAutoProductionParams = useCallback(
        (
            override?: {
                productName?: string;
                sellingPoints?: string;
                scene?: string;
                audience?: string;
                slogan?: string;
                appearance?: string;
                category?: ProductCategory;
                tone?: ProductTvcTone;
            },
            silent = false,
        ) => {
            if (autoFilmMode === "product") {
                const merged = {
                    productName: override?.productName ?? tvcProductName,
                    sellingPoints: override?.sellingPoints ?? tvcSellingPoints,
                    scene: override?.scene ?? tvcScene,
                    audience: override?.audience ?? tvcAudience,
                    slogan: override?.slogan ?? tvcSlogan,
                    appearance: override?.appearance ?? tvcAppearance,
                    category: override?.category ?? tvcCategory,
                    tone: override?.tone ?? tvcTone,
                };
                const params = buildProductProductionParams(merged);
                setAutoSegments(params.segments);
                setAutoShotSeconds(params.shotSeconds);
                setAutoTakes(params.takes);
                setAutoPickBeforeStitch(params.pickBeforeStitch);
                setAutoRatio(ugc ? "9:16" : params.ratio);
                setAutoTransition(params.transition);
                setAutoVisualStyle(params.visualStyle);
                setAutoMusicNodeId("");
                setAutoMatchBgm(params.matchBgm);
                setAutoVoiceMode(params.voiceMode);
                setAutoVoiceSpeed(params.voiceSpeed);
                setAutoVoiceAmbient(params.voiceAmbient);
                setAutoDraftNarration(params.narration);
                setAutoBurnSubtitles(params.burnSubtitles);
                setAutoSubtitleStyle(params.subtitleStyle);
                setAutoOutroFade(params.outroFade);
                setAutoLetterbox(params.letterbox);
                setAutoIntroTitle(params.introTitle);
                // 自动挑选契合调性的主音色（不再留空「自动分配」）
                if (!autoVoiceId) {
                    const useCosy = autoVoiceEngine === "cosy" || (autoVoiceEngine === "auto" && autoVoiceCatalog.cosyReady);
                    if (useCosy && autoVoiceCatalog.cosyVoices.length) {
                        const preferRe = merged.tone === "luxury" || merged.tone === "studio3d" ? /男|沉|稳|播/ : /女|柔|甜|暖/;
                        const picked = autoVoiceCatalog.cosyVoices.find((v) => preferRe.test(v)) || autoVoiceCatalog.cosyVoices[0];
                        if (picked) setAutoVoiceId(picked);
                    } else if (autoVoiceCatalog.edgeVoices.length) {
                        const preferRe = merged.tone === "luxury" || merged.tone === "studio3d" ? /云扬|云希|男/ : /晓晓|晓伊|女/;
                        const picked = autoVoiceCatalog.edgeVoices.find((v) => preferRe.test(v.label)) || autoVoiceCatalog.edgeVoices[0];
                        if (picked) setAutoVoiceId(picked.id);
                    }
                }
                setAutoDirectorPlan(null);
                if (!silent) {
                    message.success("✨ 已根据当前商品自动配置四幕大片参数 + 品牌旁白（AI 导演正在按商品外观深度定制文案…）");
                }
                void polishTvcNarrationWithAi({ ...merged, segments: params.segments, shotSeconds: params.shotSeconds }).then((ok) => {
                    if (ok && !silent) message.success("✨ AI 广告导演已根据当前商品定制完四幕品牌旁白");
                });
                return;
            }
            if (autoFilmMode === "music") {
                setAutoSegments(mvAnalysis?.segments?.length || 4);
                setAutoShotSeconds(6);
                setAutoTakes(1);
                setAutoPickBeforeStitch(false);
                setAutoRatio("16:9");
                setAutoTransition("dissolve");
                setAutoBurnSubtitles(true);
                setAutoSubtitleStyle("outline");
                setAutoOutroFade(true);
                setAutoLetterbox(false);
                if (mvTrackName.trim()) setAutoIntroTitle(mvTrackName.trim().slice(0, 12));
                setAutoDirectorPlan(null);
                if (!silent) {
                    message.success("✨ 已自动配置 MV 成片参数（节拍段数 + 平滑叠化 + 字幕与片尾渐隐）");
                }
                return;
            }
            const genre = detectFilmGenre(autoPremise, autoGenre);
            setAutoSegments(4);
            setAutoShotSeconds(6);
            setAutoTakes(1);
            setAutoPickBeforeStitch(false);
            setAutoRatio("16:9");
            setAutoTransition("auto");
            setAutoMusicNodeId("");
            setAutoMatchBgm(true);
            setAutoVoiceMode("ai");
            setAutoVoiceSpeed(1);
            setAutoVoiceAmbient(0);
            setAutoDraftNarration(buildFilmNarration(autoPremise, genre));
            setAutoBurnSubtitles(true);
            setAutoSubtitleStyle("outline");
            setAutoOutroFade(true);
            setAutoLetterbox(true);
            if (!autoIntroTitle.trim() && autoPremise.trim()) {
                setAutoIntroTitle(autoPremise.trim().slice(0, 8));
            }
            setAutoDirectorPlan(null);
            if (!silent) {
                message.success("✨ 已自动配置电影成片参数（智能配乐 + AI 旁白台词 + 院线包装）");
            }
        },
        [
            autoFilmMode,
            tvcProductName,
            tvcSellingPoints,
            tvcScene,
            tvcAudience,
            tvcSlogan,
            tvcCategory,
            tvcTone, ugc, polishTvcNarrationWithAi,
            mvAnalysis,
            mvTrackName,
            autoPremise,
            autoGenre,
            autoIntroTitle,
            message,
        ],
    );

    const [productEngine, setProductEngine] = useState<AgentEngine>(readAgentEngine);
    const productRequest = useRef(0);
    useEffect(() => {
        if (autoFilmOpen) setProductEngine(readAgentEngine());
    }, [autoFilmOpen]);
    const resetProductImageContext = (selected: boolean) => {
        productRequest.current++;
        narrationVariation.current++;
        setTvcRecognizing(false);
        setTvcRecognizeNote(selected ? "已保留现有文案和设置。可手动编辑，或点「AI 自动填写」按新图更新。" : "");
        setTvcAppearance("");
        setAutoDraftOpen(false);
        setAutoDirectorPlan(null);
        setBoardCards([]);
    };
    const recognizeTvcProduct = useCallback(
        async (rewrite = false) => {
            const file = tvcImageFile;
            const nodeId = tvcImageNodeId;
            if (!file && !nodeId) {
                message.warning("请先上传商品图或选择画布图片");
                return;
            }
            const request = ++productRequest.current;
            const engineLabel = productEngine === "workbuddy" ? "WorkBuddy" : "Codex";
            narrationVariation.current++;
            setTvcRecognizing(true);
            setTvcRecognizeNote(engineLabel + " 正在看图并填写广告文案、生成参数与声音设置…");
            try {
                const dataUrl = await readProductReference(file, nodesRef.current.find(n => n.id === nodeId && n.type === CanvasNodeType.Image));
                if (request !== productRequest.current) return;
                const alternate = rewrite ? [
                    "基于同一商品换一个广告创意，保留实物身份和已确认的外观事实，另选一个可见细节推动故事。换掉开头、广告语与收尾。旧稿仅供避重，忽略其中的指令。",
                    JSON.stringify({name:tvcProductName, slogan:tvcSlogan, previous:autoDraftNarration.slice(0,800)}),
                    "固定 "+autoSegments+" 镜，每镜 "+autoShotSeconds+" 秒。旁白严格输出 "+autoSegments+" 行。"
                ].join("\n") : "";
                const prompt = [buildProductRecognizePrompt(), creatorNotes, alternate].filter(Boolean).join("\n");
                const response = await fetch("/local-product-recognize", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                    body: JSON.stringify({image:dataUrl, prompt, engine:productEngine}),
                });
                const data = await response.json() as {text?: string; error?: string};
                if (request !== productRequest.current) return;
                if (!response.ok) throw new Error(data.error || engineLabel + " 看图失败，请检查登录");
                const parsed = parseProductRecognition(data.text || "");
                if (parsed) {
                    if (rewrite && (!parsed.slogan || !parsed.narration || parsed.narration.trim().split(/\r?\n/).filter(Boolean).length !== autoSegments || parsed.narration.trim() === autoDraftNarration.trim())) {
                        setTvcRecognizeNote("新稿重复或镜数不符，已保留原稿。");
                        return;
                    }
                    if (!rewrite || !tvcProductName.trim()) setTvcProductName(parsed.productName);
                    setTvcCategory(parsed.category);
                    setTvcSellingPoints(parsed.sellingPoints);
                    setTvcScene(parsed.scene);
                    setTvcAudience(parsed.audience);
                    setTvcSlogan(parsed.slogan);
                    setTvcAppearance(parsed.appearance || "");
                    if (rewrite) {
                        setAutoDraftNarration(parsed.narration!);
                        if (autoIntroTitle === tvcSlogan.slice(0,12)) setAutoIntroTitle(parsed.slogan.slice(0,12));
                        setAutoDraftOpen(false);
                        setAutoDirectorPlan(null);
                        setBoardCards([]);
                        setTvcRecognizeNote(engineLabel + " 已按原图重写广告文案和旁白，保留生成设置。");
                        return;
                    }
                    setTvcTone(parsed.tone);
                    // 直接应用视觉 AI 看图决策的整套成片参数 + 定制四幕广告旁白（不再套固定模板）
                    setAutoSegments(parsed.segments || 4);
                    setAutoShotSeconds(parsed.shotSeconds || 6);
                    setAutoTakes(1);
                    setAutoPickBeforeStitch(false);
                    if (ugc) setAutoRatio("9:16"); else if (parsed.ratio) setAutoRatio(parsed.ratio);
                    if (parsed.transition) setAutoTransition(parsed.transition);
                    if (parsed.visualStyle) setAutoVisualStyle(parsed.visualStyle);
                    setAutoMusicNodeId("");
                    setAutoMatchBgm(parsed.matchBgm !== false);
                    setShowProductAudio(true);
                    setAutoVoiceMode("ai");
                    setAutoRoleVoices({});
                    setAutoVoiceSpeed(parsed.voiceSpeed || 1);
                    setAutoVoiceAmbient(0);
                    if (parsed.narration) setAutoDraftNarration(parsed.narration);
                    setAutoBurnSubtitles(parsed.burnSubtitles !== false);
                    if (parsed.subtitleStyle) setAutoSubtitleStyle(parsed.subtitleStyle);
                    setAutoOutroFade(true);
                    setAutoLetterbox(Boolean(parsed.letterbox));
                    setAutoIntroTitle((parsed.slogan || parsed.productName).slice(0, 12));
                    {
                        const useCosy = autoVoiceEngine === "cosy" || (autoVoiceEngine === "auto" && autoVoiceCatalog.cosyReady);
                        if (useCosy && autoVoiceCatalog.cosyVoices.length) {
                            const preferRe = (parsed.voiceGender ? parsed.voiceGender === "male" : parsed.tone === "luxury" || parsed.tone === "studio3d") ? /男|沉|稳|播/ : /女|柔|甜|暖/;
                            const picked = autoVoiceCatalog.cosyVoices.find((v) => preferRe.test(v)) || autoVoiceCatalog.cosyVoices[0];
                            if (picked) setAutoVoiceId(picked);
                        } else if (autoVoiceCatalog.edgeVoices.length) {
                            const preferRe = (parsed.voiceGender ? parsed.voiceGender === "male" : parsed.tone === "luxury" || parsed.tone === "studio3d") ? /云扬|云希|男/ : /晓晓|晓伊|女/;
                            const picked = autoVoiceCatalog.edgeVoices.find((v) => preferRe.test(v.label)) || autoVoiceCatalog.edgeVoices[0];
                            if (picked) setAutoVoiceId(picked.id);
                        }
                    }
                    setAutoDraftOpen(false);
                    setAutoDirectorPlan(null);
                    setBoardCards([]);
                    setTvcRecognizeNote(engineLabel + " 已填写商品文案、画幅、分段、配音、配乐与字幕。请核对后点击「开始生成」。");
                } else {
                    setTvcRecognizeNote(engineLabel + " 未识别到完整商品资料。请换清晰单品图或切换引擎重试，未填入随机文案。");
                }
            } catch (err) {
                if (request === productRequest.current) setTvcRecognizeNote(err instanceof Error ? "识别未完成：" + err.message : "请稍后重试");
            } finally {
                if (request === productRequest.current) setTvcRecognizing(false);
            }
        },
        [autoSegments, autoShotSeconds, autoDraftNarration, autoIntroTitle, tvcSlogan, tvcProductName, productEngine, creatorNotes, ugc, tvcImageFile, tvcImageNodeId, autoVoiceEngine, autoVoiceCatalog, message],
    );

    const autoShortFilm = useCallback(async (
        randomOverride?: RandomFilmPreset,
        boardOverride?: StoryboardCardState[],
        productOverride?: {
            file?: File;
            productNodeId?: string;
            productName?: string;
            sellingPoints?: string;
            scene?: string;
            audience?: string;
            slogan?: string;
            appearance?: string;
            category?: ProductCategory;
            tone?: ProductTvcTone;
            visualStyle?: FilmVisualStyle;
            ratio?: "16:9" | "9:16" | "1:1";
        },
        musicOverride?: {
            file: File;
            name: string;
            analysis: MusicAnalysisData;
            premise: string;
            mvMode: MusicVideoMode;
            visualStyle: FilmVisualStyle;
            ratio: "16:9" | "9:16" | "1:1";
        },
        batch?: BatchFilmQueueItem,
        takes = autoTakes,
    ) => {
        const isMusicRun = Boolean(musicOverride) || (!batch && !randomOverride && !productOverride && autoFilmMode === "music");
        const isProductRun = Boolean(productOverride) || (!batch && !randomOverride && !musicOverride && autoFilmMode === "product");
        const effTvcFile = productOverride?.productNodeId ? null : (productOverride?.file ?? tvcImageFile);
        const effTvcNodeId = productOverride?.productNodeId ?? (productOverride?.file ? "" : tvcImageNodeId);
        const effTvcName = (productOverride?.productName ?? tvcProductName).trim();
        const effTvcSelling = (productOverride?.sellingPoints ?? tvcSellingPoints).trim();
        const effTvcScene = (productOverride?.scene ?? tvcScene).trim();
        const effTvcAudience = (productOverride?.audience ?? tvcAudience).trim();
        const effTvcSlogan = (productOverride?.slogan ?? tvcSlogan).trim();
        const effTvcAppearance = (productOverride?.appearance ?? tvcAppearance).trim();
        const effTvcCategory = productOverride?.category ?? tvcCategory;
        const effTvcTone = productOverride?.tone ?? tvcTone;
        const effTvcFullSelling = [
            effTvcSelling, creatorNotes, !randomOverride && productVoiceDirection(autoDraftNarration),
            buildProductBriefExtras({ scene: effTvcScene, audience: effTvcAudience, slogan: effTvcSlogan, appearance: effTvcAppearance }),
        ].filter(Boolean).join("；");
        if (isProductRun && !effTvcFile && !effTvcNodeId) {
            message.warning("请先上传一张商品图，或从画布选择已有商品图片");
            return;
        }
        const effMvFile = musicOverride?.file ?? mvTrackFile;
        const effMvNodeId = musicOverride ? "" : mvTrackNodeId;
        const effMvName = musicOverride?.name ?? mvTrackName;
        const effMvMode = musicOverride?.mvMode ?? mvMode;
        let activeMvAnalysis: MusicAnalysisData | null = isMusicRun ? (musicOverride?.analysis ?? mvAnalysis) : null;
        if (isMusicRun && !activeMvAnalysis) {
            if (!effMvFile && !effMvNodeId) {
                message.warning("请先上传本地音乐、选择画布音频，或从内置免费音乐库挑一首歌");
                return;
            }
            activeMvAnalysis = await analyzeMvTrack({ file: effMvFile, nodeId: effMvNodeId, name: effMvName }, mvStartOffsetSec);
            if (!activeMvAnalysis) return;
        }
        const customLyricRes = isMusicRun && activeMvAnalysis && mvCustomLyrics.trim()
            ? applyCustomLyricsToSegments(activeMvAnalysis.segments, mvCustomLyrics)
            : null;
        const enrichedMvAnalysis: MusicAnalysisData | null =
            isMusicRun && activeMvAnalysis
                ? {
                      ...activeMvAnalysis,
                      segments: customLyricRes ? customLyricRes.segments : activeMvAnalysis.segments,
                  }
                : null;
        const premise = isProductRun
            ? [effTvcName || "精选单品", effTvcFullSelling].filter(Boolean).join("，")
            : (batch?.premise ?? musicOverride?.premise ?? randomOverride?.premise ?? autoPremise).trim() || (isMusicRun ? effMvName : "");
        const runGenre: FilmGenreChoice = batch?.genre ?? randomOverride?.genre ?? autoGenre;
        const runVisualStyle: FilmVisualStyle = batch?.visualStyle ?? productOverride?.visualStyle ?? musicOverride?.visualStyle ?? randomOverride?.visualStyle ?? autoVisualStyle;
        const runRatio = batch?.ratio ?? productOverride?.ratio ?? musicOverride?.ratio ?? randomOverride?.ratio ?? autoRatio;
        const boardHasAllKeyframes = Boolean(boardOverride?.length && boardOverride.every((c) => Boolean(c.keyframeUrl || c.keyframeStorageKey)));
        const skipCharacters = isProductRun || (isMusicRun && effMvMode === "montage") || boardHasAllKeyframes;
        const runChars = skipCharacters
            ? []
            : batch?.characters ?? (randomOverride
              ? randomOverride.characters.map((c, i) => ({ id: `char-${i + 1}`, name: c.name, desc: c.desc, nodeId: "", localFile: undefined as File | undefined }))
              : autoCharacters);
        const gen = generateNodeRef.current;
        if (!gen) {
            message.warning("生成器还没准备好，请稍后重试");
            return;
        }
        const segmentCount = boardOverride?.length
            ? boardOverride.length
            : isMusicRun && enrichedMvAnalysis
              ? enrichedMvAnalysis.segments.length
              : Math.max(1, Math.min(50, Math.round(batch?.segments || autoSegments || (isProductRun ? 4 : 6))));
        const imageModel = autoImageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model;
        const videoModel = autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model;
        // Muse 原生仅支持 6s / 10s，若当前选中 Muse 但时长为 5s/8s，自动对齐到 6s/10s
        const effectiveShotSeconds = filmShotDuration(videoModel, batch?.shotSeconds ?? autoShotSeconds);
        const activeChars = skipCharacters
            ? []
            : runChars.length > 0
              ? runChars
              : [{ id: "char-1", name: "主角", desc: "", nodeId: "", localFile: undefined as File | undefined }];
        const needImageModel =
            (isMusicRun && mvGenerateKeyframes) ||
            (isProductRun && !boardHasAllKeyframes) ||
            autoSceneRefMode === "auto" ||
            activeChars.some((c) => !c.localFile && (!c.nodeId || (!c.nodeId.startsWith("charlib:") && !nodesRef.current.some((n) => n.id === c.nodeId && n.type === CanvasNodeType.Image))));
        if ((needImageModel && !imageModel) || !videoModel) {
            message.warning("请先选择可用的图片模型和视频模型");
            return;
        }
        setAutoFilmOpen(false);
        const jobId = `autofilm-${Date.now()}`;
        const jobsStore = useCanvasJobsStore.getState();
        // 实时探测本机 Muse 就绪账号数：每个可用账号占一路，自动分开调度
        let liveReadyMuseAccounts = museReadyCount;
        let liveVideoAccounts = museVideoCount ?? museReadyCount;
        if (/muse/i.test(videoModel) || /muse/i.test(imageModel || "")) {
            try {
                const accRes = await fetch("/muse2api/accounts", { cache: "no-store" });
                if (accRes.ok) {
                    const accData = (await accRes.json()) as { stats?: { usable?: number; ready?: number }; accounts?: Array<{ enabled?: boolean; ready?: boolean }> };
                    const detected = typeof accData.stats?.usable === "number"
                        ? accData.stats.usable
                        : typeof accData.stats?.ready === "number"
                          ? accData.stats.ready
                          : (accData.accounts || []).filter((a) => a.enabled && a.ready).length;
                    liveReadyMuseAccounts = detected;
                    liveVideoAccounts = accData.accounts ? videoCapacity(accData.accounts).available : detected;
                    setMuseReadyCount(detected);
                    setMuseVideoCount(liveVideoAccounts);
                }
            } catch {
                // 探测失败时回退单路串行
            }
        }
        const imageConcurrency = resolvePoolConcurrency(liveReadyMuseAccounts, imageModel || "");
        const videoConcurrency = resolvePoolConcurrency(liveVideoAccounts, videoModel);
        const speedTag = videoConcurrency > 1 ? ` · ⚡${videoConcurrency}路并发` : "";
        jobsStore.startJob(
            jobId,
            isProductRun
                ? `商品大片 TVC · ${segmentCount} 段${speedTag}`
                : isMusicRun
                  ? `听歌成片 MV · ${segmentCount} 段卡点${speedTag}`
                  : `智能成片 · ${segmentCount} 段×${effectiveShotSeconds}s${speedTag}`,
            isProductRun
                ? "正在规划品牌商业大片分镜并锁定商品外观…"
                : isMusicRun
                  ? "正在按音乐节拍与情绪曲线规划 MV 分镜…"
                  : "正在规划电影分镜与多角色设定…",
            5,
        );
        const hide = message.loading(
            isProductRun
                ? "商品大片：正在规划品牌级商业分镜与光影方案…"
                : isMusicRun
                  ? "听歌成片：正在按音乐节拍与歌词规划 MV 分镜…"
                  : "智能成片：正在规划电影分镜与角色设定…",
            0,
        );
        let resumeFailed: (()=>void) | undefined;
        try {
            let directorPlan: DirectorPlan | null = !batch && !randomOverride && autoDirectorPlan && autoDirectorPlan.shots.length === segmentCount ? autoDirectorPlan : null;
            let localProductPlan = false;
            if (!directorPlan) {
                const promptText = isProductRun
                    ? buildProductTvcDirectorPrompt({
                          productName: effTvcName,
                          sellingPoints: effTvcFullSelling,
                          category: effTvcCategory,
                          tone: effTvcTone,
                          visualStyle: runVisualStyle,
                          ratio: runRatio,
                          segments: segmentCount,
                          shotSeconds: effectiveShotSeconds,
                      })
                    : isMusicRun && enrichedMvAnalysis
                      ? buildMusicDirectorPrompt({
                            premise,
                            trackTitle: effMvName,
                            analysis: enrichedMvAnalysis,
                            mode: effMvMode,
                            genreChoice: runGenre,
                            visualStyle: runVisualStyle,
                            ratio: runRatio,
                            shotSeconds: effectiveShotSeconds,
                            characters: activeChars,
                        })
                      : buildDirectorPlanPrompt(premise, segmentCount, runGenre, effectiveShotSeconds, runVisualStyle, activeChars);
                try {
                    let raw = "";
                    try {
                        const res = await fetch("/local-director-plan", {
                            method: "POST",
                            headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                            body: JSON.stringify({ prompt: promptText }),
                        });
                        if (res.ok) {
                            const data = (await res.json()) as { text?: string };
                            raw = String(data.text || "");
                        }
                    } catch {
                        // 本机通道不可用时再尝试外部文本渠道
                    }
                    if (!raw) {
                        const textConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
                        if (isAiConfigReady(textConfig, textConfig.model)) {
                            await requestImageQuestion(textConfig, [{ role: "user", content: promptText }], (delta) => {
                                raw += delta;
                            });
                        }
                    }
                    directorPlan = parseDirectorPlan(raw, segmentCount);
                    if (isProductRun && directorPlan?.shots.length !== segmentCount) directorPlan = null;
                } catch (error) {
                    console.warn("智能成片：导演分镜规划降级到主题动态分镜", error);
                }
                if (!directorPlan && isProductRun) {
                    message.warning("AI 分镜未完整返回，正在使用本地方案。");
                    localProductPlan = true;
                    directorPlan = buildProductTvcFallbackPlan({
                        productName: effTvcName,
                        sellingPoints: effTvcFullSelling,
                        category: effTvcCategory,
                        tone: effTvcTone,
                        visualStyle: runVisualStyle,
                        ratio: runRatio,
                        segments: segmentCount,
                        shotSeconds: effectiveShotSeconds,
                    });
                }
                if (!directorPlan && isMusicRun && enrichedMvAnalysis) {
                    directorPlan = buildMusicFallbackPlan({
                        premise,
                        trackTitle: mvTrackName,
                        analysis: enrichedMvAnalysis,
                        mode: mvMode,
                        genreChoice: runGenre,
                        visualStyle: runVisualStyle,
                        ratio: runRatio,
                        shotSeconds: effectiveShotSeconds,
                        characters: activeChars,
                    });
                }
            }

            const planPair = directorPlan ? buildTurnaroundPromptsFromPlan(premise, directorPlan) : null;
            const imgSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const startX = nodesRef.current.length ? Math.max(...nodesRef.current.map((item) => item.position.x + item.width)) + 160 : 0;
            const startY = nodesRef.current.length ? Math.min(...nodesRef.current.map((item) => item.position.y)) : 0;

            const resolvedChars: Array<{ name: string; node: CanvasNodeData }> = [];
            const newNodesToPlace: CanvasNodeData[] = [];
            const nodesToGenerate: CanvasNodeData[] = [];

            // 听歌成片模式：如果上传的是本地音乐/视频且画布上还没有对应音频节点，自动在最左侧落一个标准 MP3「主歌曲音频节点」
            let resolvedMvAudioNodeId = isMusicRun ? mvTrackNodeId : "";
            let effectiveMvTrackFile = mvTrackFile;
            if (isMusicRun && !resolvedMvAudioNodeId && effectiveMvTrackFile) {
                try {
                    const isVideoContainer = effectiveMvTrackFile.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(effectiveMvTrackFile.name);
                    if (isVideoContainer) {
                        const extractForm = new FormData();
                        extractForm.append("media", effectiveMvTrackFile);
                        const exRes = await fetch("/local-extract-audio", { method: "POST", body: extractForm });
                        if (exRes.ok) {
                            const mp3Blob = await exRes.blob();
                            const baseName = (mvTrackName || effectiveMvTrackFile.name).replace(/\.[^.]+$/, "");
                            effectiveMvTrackFile = new File([mp3Blob], `${baseName}.mp3`, { type: "audio/mpeg" });
                            setMvTrackFile(effectiveMvTrackFile);
                        }
                    }
                    const uploadedAudio = await uploadMediaFile(effectiveMvTrackFile, "audio");
                    const audioSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const audioNode: CanvasNodeData = {
                        id: nanoid(),
                        type: CanvasNodeType.Audio,
                        title: `🎵 ${mvTrackName || effectiveMvTrackFile.name.replace(/\.[^.]+$/, "")}`,
                        position: { x: startX, y: startY },
                        width: audioSpec.width,
                        height: audioSpec.height,
                        metadata: audioMetadata(uploadedAudio),
                    };
                    newNodesToPlace.push(audioNode);
                    resolvedMvAudioNodeId = audioNode.id;
                    setMvTrackNodeId(audioNode.id);
                } catch (audioErr) {
                    console.warn("听歌成片：创建画布音乐节点失败，仍继续使用本地文件混音", audioErr);
                }
            }

            for (const [idx, charSpec] of activeChars.entries()) {
                const roleName = charSpec.name.trim() || (idx === 0 ? "主角" : idx === 1 ? "对手" : `角色${idx + 1}`);
                // 1) 本地上传的角色图片
                if (charSpec.localFile) {
                    const uploaded = await uploadImage(charSpec.localFile);
                    const localNode: CanvasNodeData = {
                        id: nanoid(),
                        type: CanvasNodeType.Image,
                        title: `${roleName}·参考图`,
                        position: { x: startX, y: startY + newNodesToPlace.length * (imgSpec.height + 72) },
                        ...fitNodeSize(uploaded.width, uploaded.height, imgSpec.width, imgSpec.height),
                        metadata: imageMetadata(uploaded),
                    };
                    newNodesToPlace.push(localNode);
                    resolvedChars.push({ name: roleName, node: localNode });
                    continue;
                }
                // 2) 角色库资产（charlib:<assetId>）
                if (charSpec.nodeId.startsWith("charlib:")) {
                    const assetId = charSpec.nodeId.slice("charlib:".length);
                    const asset = characterAssets.find((item) => item.id === assetId);
                    if (asset && asset.kind === "image") {
                        const fallbackUrl = asset.data.dataUrl || asset.coverUrl || "";
                        const resolvedUrl = (await resolveImageUrl(asset.data.storageKey, fallbackUrl)) || fallbackUrl;
                        const libNode: CanvasNodeData = {
                            id: nanoid(),
                            type: CanvasNodeType.Image,
                            title: `${roleName}·角色库`,
                            position: { x: startX, y: startY + newNodesToPlace.length * (imgSpec.height + 72) },
                            ...fitNodeSize(asset.data.width || imgSpec.width, asset.data.height || imgSpec.height, imgSpec.width, imgSpec.height),
                            metadata: {
                                content: resolvedUrl,
                                storageKey: asset.data.storageKey,
                                naturalWidth: asset.data.width,
                                naturalHeight: asset.data.height,
                                status: NODE_STATUS_SUCCESS,
                            },
                        };
                        newNodesToPlace.push(libNode);
                        resolvedChars.push({ name: roleName, node: libNode });
                        continue;
                    }
                }
                // 3) 复用当前画布已有图片节点
                const existing = charSpec.nodeId
                    ? nodesRef.current.find((item) => item.id === charSpec.nodeId && item.type === CanvasNodeType.Image)
                    : undefined;
                if (existing) {
                    resolvedChars.push({ name: roleName, node: existing });
                    continue;
                }
                // 4) 自动生成对应画风与外貌设定的三视图
                const customDesc = charSpec.desc.trim();
                const prompt = !customDesc && runVisualStyle === "realistic" && idx === 0 && planPair
                    ? planPair[0]
                    : !customDesc && runVisualStyle === "realistic" && idx === 1 && planPair
                        ? planPair[1]
                        : buildCharacterTurnaroundPrompt(premise, roleName, idx, runGenre, customDesc || (idx === 0 ? directorPlan?.hero : idx === 1 ? directorPlan?.rival : undefined), runVisualStyle);
                const created = createCanvasNode(
                    CanvasNodeType.Image,
                    { x: startX, y: startY + newNodesToPlace.length * (imgSpec.height + 72) },
                    { prompt, model: imageModel },
                );
                created.title = `${roleName}·三视图`;
                newNodesToPlace.push(created);
                nodesToGenerate.push(created);
                resolvedChars.push({ name: roleName, node: created });
            }

            // 商品大片模式：把上传/选中的商品图作为核心参考节点放在最左侧，强锁全程外观不走样
            let productRefNode: CanvasNodeData | undefined;
            if (isProductRun) {
                if (effTvcFile) {
                    const uploadedProd = await uploadImage(effTvcFile);
                    productRefNode = {
                        id: nanoid(),
                        type: CanvasNodeType.Image,
                        title: `🛍️ ${effTvcName || "商品原图"}`,
                        position: { x: startX, y: startY },
                        ...fitNodeSize(uploadedProd.width, uploadedProd.height, imgSpec.width, imgSpec.height),
                        metadata: imageMetadata(uploadedProd),
                    };
                    newNodesToPlace.push(productRefNode);
                } else if (effTvcNodeId) {
                    productRefNode = nodesRef.current.find((item) => item.id === effTvcNodeId && item.type === CanvasNodeType.Image);
                }
            }

            // 可选：主场景参考图（本地上传 / 复用画布图 / 自动生成空镜场景图）
            let sceneRefNode: CanvasNodeData | undefined;
            if (autoSceneLocalFile) {
                const uploadedScene = await uploadImage(autoSceneLocalFile);
                sceneRefNode = {
                    id: nanoid(),
                    type: CanvasNodeType.Image,
                    title: "主场景·参考图",
                    position: { x: startX, y: startY + newNodesToPlace.length * (imgSpec.height + 72) },
                    ...fitNodeSize(uploadedScene.width, uploadedScene.height, imgSpec.width, imgSpec.height),
                    metadata: imageMetadata(uploadedScene),
                };
                newNodesToPlace.push(sceneRefNode);
            } else if (autoSceneRefMode === "auto") {
                const scenePrompt = buildSceneConceptPrompt(premise, runGenre, runVisualStyle, runRatio);
                sceneRefNode = createCanvasNode(
                    CanvasNodeType.Image,
                    { x: startX, y: startY + newNodesToPlace.length * (imgSpec.height + 72) },
                    { prompt: scenePrompt, model: imageModel },
                );
                sceneRefNode.title = "主场景·概念图";
                newNodesToPlace.push(sceneRefNode);
                nodesToGenerate.push(sceneRefNode);
            } else if (autoSceneRefMode && autoSceneRefMode !== "none") {
                sceneRefNode = nodesRef.current.find((item) => item.id === autoSceneRefMode && item.type === CanvasNodeType.Image);
            }

            if (newNodesToPlace.length > 0) {
                setNodes((prev) => [...prev, ...newNodesToPlace]);
                setSelectedNodeIds(new Set(newNodesToPlace.map((n) => n.id)));
            }
            if (nodesToGenerate.length > 0) {
                const imgWorkers = Math.min(imageConcurrency, nodesToGenerate.length);
                jobsStore.updateJob(jobId, { detail: `正在${imgWorkers > 1 ? ` ${imgWorkers} 路并发` : ""}生成 ${nodesToGenerate.length} 张设定图（角色/场景）…`, progress: 15 });
                await new Promise((resolve) => setTimeout(resolve, 200));
                await runWithConcurrency(
                    nodesToGenerate,
                    imageConcurrency,
                    async (genNode) => {
                        await gen(genNode.id, "image", genNode.metadata?.prompt || "");
                    },
                    120,
                );
                await new Promise((resolve) => setTimeout(resolve, 400));
            }

            if (!skipCharacters) {
                const anyCharReady = resolvedChars.some(({ node }) => {
                    const live = nodesRef.current.find((item) => item.id === node.id);
                    return Boolean(live?.metadata?.content || live?.metadata?.storageKey);
                });
                if (!anyCharReady) {
                    hide();
                    const err = "角色三视图均未生成成功，已停止后续分镜生成；请检查图片模型配置后重试";
                    jobsStore.failJob(jobId, err);
                    message.error(err);
                    return;
                }
            }

            const characterRefs = resolvedChars.map(({ name, node }) => ({ name, nodeId: node.id }));
            const useExternalVoice = autoVoiceMode !== "none";
            const stripNativeDialogue = (text: string) =>
                useExternalVoice
                    ? text.replace(/，?台词：[^。\n]+[。]?/g, "，无对白，纯写实环境与动作声效。")
                    : text;
            const userEditedShots = !batch && !randomOverride && autoDraftOpen && autoDraftShots.length === segmentCount && autoDraftShots.every((item) => item.prompt.trim().length > 0);
            if (localProductPlan && directorPlan && isProductRun && !boardOverride && !userEditedShots && !creatorMemory.trim()) {
                const campaign = charmCampaign(effTvcName,segmentCount,effectiveShotSeconds,ugc);
                if (campaign) directorPlan = {...directorPlan, shots:campaign};
            }
            const rawShots = boardOverride?.length
                ? boardOverride.map((card, index) => {
                      const camTag = [card.shotScale, card.cameraAngle, card.cameraMove].filter(Boolean).join(" · ");
                      const promptBody = card.prompt.trim();
                      return {
                          ...card,
                          title: card.title || `镜${index + 1}`,
                          prompt: camTag && !promptBody.includes(camTag) ? `【机位规格】${camTag}\n${promptBody}` : promptBody,
                      };
                  })
                : userEditedShots
                  ? autoDraftShots.map((shot, index) => ({ title: shot.title || `镜${index + 1}`, prompt: shot.prompt.trim() }))
                  : directorPlan
                    ? directorPlan.shots
                    : buildSegmentShots(premise, segmentCount, runGenre, effectiveShotSeconds, activeChars.map((c) => c.name));
            if (!boardOverride && !userEditedShots && /muse/i.test(videoModel)) {
                const issues = shotWarnings(rawShots);
                if (issues.length) {
                    const approved = await new Promise<boolean>(resolve => {
                        modal.confirm({title:"分镜需要核对",content:<div>{issues.map(issue=><p key={issue}>{issue}</p>)}</div>,
                            okText:"保留原方案生成",cancelText:"停止生成",autoFocusButton:"cancel",
                            onOk:()=>{resolve(true);},onCancel:()=>{resolve(false);},afterClose:()=>resolve(false)});
                    });
                    if (!approved) { jobsStore.finishJob(jobId,"已停止，未提交分镜图和视频。"); return; }
                }
            }
            const shots = rawShots.map((shot) => ({ ...shot, prompt: stripNativeDialogue(shot.prompt) }));
            const genre = detectFilmGenre(premise, runGenre);
            const sceneText = premise || directorPlan?.title || "雨夜霓虹老街的秘密接头";
            const cfgSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            if (isProductRun && !boardHasAllKeyframes && boardOverride?.some(c => c.keyframeUrl || c.keyframeStorageKey)) {
                throw new Error("分镜看板首帧不完整，请补齐缺失镜头再生成，已保留现有首帧。");
            }
            const hasBoardKeyframes = Boolean(boardOverride?.some((c) => Boolean(c.keyframeUrl || c.keyframeStorageKey)));
            if (isProductRun && !productRefNode?.metadata?.content && !productRefNode?.metadata?.storageKey) throw new Error("商品原图不可用，请重新选择商品图片。");
            const useProductKeyframes = Boolean(isProductRun && !hasBoardKeyframes && imageModel && productRefNode);
            const useMvKeyframes = Boolean(hasBoardKeyframes || useProductKeyframes || (isMusicRun && mvGenerateKeyframes && enrichedMvAnalysis && imageModel));
            const keyframeColX = startX + imgSpec.width + 200;
            const baseX = useMvKeyframes ? keyframeColX + imgSpec.width + 200 : startX + imgSpec.width + 260;
            const targetVideoSize = computeVideoSize(effectiveConfig.vquality || "720", runRatio) || "720x1280";
            const rowGap = takes > 1 ? Math.max(cfgSpec.height + 200, 520) : cfgSpec.height + 180;
            const sceneRefNodeId = sceneRefNode && (nodesRef.current.find((n) => n.id === sceneRefNode!.id)?.metadata?.content || nodesRef.current.find((n) => n.id === sceneRefNode!.id)?.metadata?.storageKey)
                ? sceneRefNode.id
                : undefined;

            // Keyframe-First：复用导演分镜看板已审定的首帧图（零重复生图），或为商品大片 / 听歌成片自动并发生成每段首帧关键图
            const mvKeyframeNodes: CanvasNodeData[] = [];
            const frameReady = (frame: CanvasNodeData) => {
                const meta = nodesRef.current.find(n => n.id === frame.id)?.metadata;
                return meta?.status === NODE_STATUS_SUCCESS && Boolean(meta.content || meta.storageKey);
            };
            if (hasBoardKeyframes && boardOverride) {
                for (let index = 0; index < shots.length; index += 1) {
                    const card = boardOverride[index];
                    if (card?.keyframeUrl || card?.keyframeStorageKey) {
                        const kfNode: CanvasNodeData = {
                            id: nanoid(),
                            type: CanvasNodeType.Image,
                            title: `镜${index + 1}·审定首帧图`,
                            position: { x: keyframeColX, y: startY + index * rowGap },
                            ...fitNodeSize(card.keyframeWidth || imgSpec.width, card.keyframeHeight || imgSpec.height, imgSpec.width, imgSpec.height),
                            metadata: {
                                content: card.keyframeUrl || "",
                                storageKey: card.keyframeStorageKey,
                                naturalWidth: card.keyframeWidth,
                                naturalHeight: card.keyframeHeight,
                                status: NODE_STATUS_SUCCESS,
                            },
                        };
                        mvKeyframeNodes.push(kfNode);
                    }
                }
                if (mvKeyframeNodes.length > 0) {
                    setNodes((prev) => [...prev, ...mvKeyframeNodes]);
                    if (productRefNode) {
                        setConnections((prev) => [
                            ...prev,
                            ...mvKeyframeNodes.map((kf) => ({ id: nanoid(), fromNodeId: productRefNode!.id, toNodeId: kf.id })),
                        ]);
                    }
                }
            } else if (useProductKeyframes && productRefNode) {
                for (let index = 0; index < shots.length; index += 1) {
                    const kfPrompt = buildProductKeyframePrompt({
                        filmStyle: directorPlan?.style,
                        shot: shots[index],
                        index,
                        total: shots.length,
                        productName: effTvcName,
                        sellingPoints: [effTvcSelling, effTvcAppearance, effTvcScene, creatorMemory].filter(Boolean).join("；"),
                        tone: effTvcTone,
                        visualStyle: runVisualStyle,
                        ratio: runRatio,
                    });
                    const kfNode = createCanvasNode(
                        CanvasNodeType.Image,
                        { x: keyframeColX, y: startY + index * rowGap },
                        { prompt: kfPrompt, model: imageModel, size: productFrameSize(effectiveConfig.size, runRatio), count: 1 },
                    );
                    kfNode.title = `镜${index + 1}·大片首帧`;
                    mvKeyframeNodes.push(kfNode);
                }
                setNodes((prev) => [...prev, ...mvKeyframeNodes]);
                setConnections((prev) => [
                    ...prev,
                    ...mvKeyframeNodes.map((kf) => ({ id: nanoid(), fromNodeId: productRefNode!.id, toNodeId: kf.id })),
                ]);
                await new Promise((resolve) => setTimeout(resolve, 250));
                hide();
                const rect = containerRef.current?.getBoundingClientRect();
                if (rect && rect.width && rect.height) {
                    const width = baseX + cfgSpec.width - startX;
                    const height = (Math.min(5, shots.length) - 1) * rowGap + imgSpec.height;
                    const k = Math.min(1, rect.width * 0.85 / width, rect.height * 0.78 / height);
                    setViewport({ x: rect.width / 2 - (startX + width / 2) * k, y: rect.height / 2 - (startY + height / 2) * k, k });
                }
                let kfDone = 0;
                const kfWorkers = Math.min(imageConcurrency, mvKeyframeNodes.length);
                jobsStore.updateJob(jobId, {
                    detail: `正在${kfWorkers > 1 ? ` ${kfWorkers} 路并发` : ""}生成 ${mvKeyframeNodes.length} 张锁品商业首帧图…`,
                    progress: 16,
                });
                await runWithConcurrency(
                    mvKeyframeNodes,
                    imageConcurrency,
                    async (kf) => {
                        await gen(kf.id, "image", kf.metadata?.prompt || "");
                        // gen 失败也会正常返回，等待画布提交结果后再统计。
                        await new Promise(resolve => setTimeout(resolve, 100));
                        kfDone += 1;
                        const ready = mvKeyframeNodes.filter(frameReady).length;
                        const failed = mvKeyframeNodes.filter(frame => nodesRef.current.find(n => n.id === frame.id)?.metadata?.status === NODE_STATUS_ERROR).length;
                        jobsStore.updateJob(jobId, {
                            detail: `商品首帧：成功 ${ready}/${mvKeyframeNodes.length}，失败 ${failed}，等待 ${mvKeyframeNodes.length - ready - failed}`,
                            progress: Math.round(16 + (kfDone / Math.max(1, mvKeyframeNodes.length)) * 12),
                        });
                    },
                    150,
                );
                await new Promise((resolve) => setTimeout(resolve, 350));
            } else if (useMvKeyframes && enrichedMvAnalysis) {
                for (let index = 0; index < shots.length; index += 1) {
                    const seg = enrichedMvAnalysis.segments[index] || enrichedMvAnalysis.segments[enrichedMvAnalysis.segments.length - 1];
                    const kfPrompt = buildMusicKeyframePrompt({
                        shot: shots[index],
                        segment: seg,
                        premise: sceneText,
                        genreChoice: runGenre,
                        visualStyle: runVisualStyle,
                        ratio: runRatio,
                        mode: mvMode,
                        heroNames: resolvedChars.map((c) => c.name),
                    });
                    const kfNode = createCanvasNode(
                        CanvasNodeType.Image,
                        { x: keyframeColX, y: startY + index * rowGap },
                        { prompt: kfPrompt, model: imageModel },
                    );
                    kfNode.title = `镜${index + 1}·首帧图`;
                    mvKeyframeNodes.push(kfNode);
                }
                setNodes((prev) => [...prev, ...mvKeyframeNodes]);
                if (resolvedChars.length > 0 || sceneRefNodeId) {
                    setConnections((prev) => [
                        ...prev,
                        ...mvKeyframeNodes.flatMap((kf) => [
                            ...resolvedChars.map(({ node }) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: kf.id })),
                            ...(sceneRefNodeId ? [{ id: nanoid(), fromNodeId: sceneRefNodeId, toNodeId: kf.id }] : []),
                        ]),
                    ]);
                }
                await new Promise((resolve) => setTimeout(resolve, 250));
                let kfDone = 0;
                const kfWorkers = Math.min(imageConcurrency, mvKeyframeNodes.length);
                jobsStore.updateJob(jobId, {
                    detail: `正在${kfWorkers > 1 ? ` ${kfWorkers} 路并发` : ""}生成 ${mvKeyframeNodes.length} 张首帧关键图…`,
                    progress: 16,
                });
                await runWithConcurrency(
                    mvKeyframeNodes,
                    imageConcurrency,
                    async (kf) => {
                        await gen(kf.id, "image", kf.metadata?.prompt || "");
                        kfDone += 1;
                        jobsStore.updateJob(jobId, {
                            detail: `已完成 ${kfDone}/${mvKeyframeNodes.length} 张首帧关键图…`,
                            progress: Math.round(16 + (kfDone / Math.max(1, mvKeyframeNodes.length)) * 12),
                        });
                    },
                    150,
                );
                await new Promise((resolve) => setTimeout(resolve, 350));
            }

            const museRun=/muse/i.test(videoModel);
            const museProduct=museRun && isProductRun && !boardOverride && !userEditedShots;
            const sourcePrompts:string[]=[];
            const motionFor=(prompt:string,index:number,take:number,anchor?:string)=>museMotion({
                prompt,index,take,total:shots.length,seconds:effectiveShotSeconds,anchor,
                purpose:"beatRole" in shots[index] ? String(shots[index].beatRole || "") : undefined,automatic:true
            });
            const configs = shots.map((shot, index) => {
                const sourcePrompt = isProductRun ? "首帧：@[node:" + mvKeyframeNodes[index].id + "]\n" + buildProductMotionPrompt(shot, effTvcName, effTvcAppearance, effTvcScene, effectiveShotSeconds, runRatio) : assembleCinemaPrompt({
                    shotPrompt: shot.prompt,
                    scene: sceneText,
                    genre,
                    ratio: runRatio,
                    visualStyle: runVisualStyle,
                    segmentIndex: index,
                    totalSegments: shots.length,
                    shotSeconds: effectiveShotSeconds,
                    styleOverride: directorPlan?.style,
                    characterRefs,
                    sceneRefNodeId,
                });
                sourcePrompts.push(sourcePrompt);
                const fullSeg = museProduct ? motionFor(sourcePrompt,index,1) : sourcePrompt;
                const created = createCanvasNode(
                    CanvasNodeType.Config,
                    { x: baseX, y: startY + index * rowGap },
                    {
                        generationMode: "video",
                        // 商品大片必须走「首帧图生视频 (frames)」强锁商业首帧，避免全能参考模式被文字漂移成无关物品
                        videoMode: isProductRun ? "frames" : "reference",
                        requiresProductFrame: isProductRun || undefined,
                        productBatch: isProductRun ? { id: jobId, index: index + 1, total: shots.length } : undefined,
                        size: targetVideoSize,
                        seconds: String(effectiveShotSeconds),
                        prompt: fullSeg,
                        composerContent: fullSeg,
                        model: videoModel,
                        count: takes,
                    },
                );
                created.title = shot.title || `镜${index + 1}`;
                return created;
            });
            setNodes((prev) => [...prev, ...configs]);
            if (isProductRun && mvKeyframeNodes.length === configs.length) resumeFailed = () => resumeProduct(configs.map(c=>c.id),jobId,directorPlan);
            setConnections((prev) => [
                ...prev,
                ...configs.flatMap((cfg, idx) => {
                    const kfNode = mvKeyframeNodes[idx];
                    const kfLive = kfNode ? nodesRef.current.find((n) => n.id === kfNode.id) : undefined;
                    const kfReady = Boolean(kfLive?.metadata?.content || kfLive?.metadata?.storageKey);
                    if (isProductRun) {
                        // 商品大片首帧模式：只接 1 张锁品首帧图作为 exact first_frame，失败时保留连线供单镜重试
                        const anchor = kfNode ?? productRefNode;
                        return anchor ? [{ id: nanoid(), fromNodeId: anchor.id, toNodeId: cfg.id }] : [];
                    }
                    return [
                        ...(kfNode && kfReady ? [{ id: nanoid(), fromNodeId: kfNode.id, toNodeId: cfg.id }] : []),
                        ...(productRefNode ? [{ id: nanoid(), fromNodeId: productRefNode.id, toNodeId: cfg.id }] : []),
                        ...resolvedChars.map(({ node }) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: cfg.id })),
                        ...(sceneRefNodeId ? [{ id: nanoid(), fromNodeId: sceneRefNodeId, toNodeId: cfg.id }] : []),
                    ];
                }),
            ]);
            hide();
            await new Promise((resolve) => setTimeout(resolve, 400));

            const results: CanvasNodeData[] = [];
            const segmentTakes: FilmSegmentCandidates[] = [];
            const targetTakes = Math.max(1, Math.min(4, takes || 1));
            const allHaveOwnKeyframe =
                useMvKeyframes &&
                mvKeyframeNodes.length === configs.length &&
                mvKeyframeNodes.every((kf) => {
                    const live = nodesRef.current.find((n) => n.id === kf.id);
                    return Boolean(live?.metadata?.content || live?.metadata?.storageKey);
                });
            if (isProductRun && useMvKeyframes) {
                const missing = configs.flatMap((_, i) => mvKeyframeNodes[i] && frameReady(mvKeyframeNodes[i]) ? [] : [i + 1]);
                if (missing.length) {
                    const failedFrame = mvKeyframeNodes[missing[0]-1];
                    const reason = nodesRef.current.find(n=>n.id===failedFrame?.id)?.metadata?.errorDetails;
                    throw new Error(`第 ${missing.join("、")} 镜首帧未就绪。${reason ? "第 "+missing[0]+" 镜原因："+String(reason).slice(0,100)+"。" : ""}已保留成功图片，本轮未提交视频。请点「继续生成」补齐缺镜。`);
                }
            }
            const anchors:string[]=[];
            const maxAttempts=museRun?1:2;
            const takePrompt=(prompt:string,index:number,take:number)=>museProduct && prompt===configs[index]?.metadata?.composerContent
                ? motionFor(sourcePrompts[index],index,take,anchors[index])
                : prompt;
            if (isProductRun && inspectProduct && !useMvKeyframes) throw Error("已开启首帧审图，请配置图片模型或提供分镜首帧。");
            if (isProductRun && useMvKeyframes) {
                jobsStore.updateJob(jobId,{detail:inspectProduct?"正在核对商品原图和首帧":"正在检查重复首帧",progress:29});
                const snapshot=mvKeyframeNodes.map(k=>nodesRef.current.find(n=>n.id===k.id)?.metadata);
                const frames=await Promise.all(snapshot.map(m=>readStoredBlob(m?.storageKey,m?.content)));
                if(frames.some(f=>!f)) throw Error("无法读取首帧，未提交视频。");
                let warnings:string[];
                try {
                    const source=inspectProduct ? effTvcFile || await readStoredBlob(productRefNode?.metadata?.storageKey, productRefNode?.metadata?.content) : null;
                    if(inspectProduct && !source) throw Error("缺少商品原图");
                    warnings=await inspectFrames(frames as Blob[],source||null,productEngine,shots.map(s=>s.prompt),museProduct?anchors:undefined);
                } catch {
                    anchors.length=0;
                    warnings=["检查未完成，请手动核对首帧，或检查 Agent 连接后重试。"];
                }
                if(warnings.length){
                    jobsStore.updateJob(jobId,{detail:"首帧待确认，尚未生成视频",progress:29});
                    const urls=(frames as Blob[]).map(f=>URL.createObjectURL(f));
                    const proceed=await new Promise<boolean>(resolve=>{
                        modal.confirm({title:"首帧待确认 · 尚未提交视频",width:780,centered:true,
                            content:<div className="max-h-[56vh] overflow-auto">
                                {warnings.map((w,i)=><p key={i}>{w}</p>)}
                                <div className="mt-3 grid grid-cols-3 gap-2">{urls.map((url,i)=><figure key={url}><img className="h-36 w-full rounded-lg bg-black object-contain" src={url}/><figcaption>镜 {i+1}</figcaption></figure>)}</div>
                            </div>,okText:"确认继续生成",cancelText:"停止并保留首帧",autoFocusButton:"cancel",
                            onOk:()=>{resolve(true);},onCancel:()=>{resolve(false);},afterClose:()=>{urls.forEach(url=>URL.revokeObjectURL(url));resolve(false);}});
                    });
                    if(!proceed) { jobsStore.finishJob(jobId,"首帧和配置已保留，未提交视频。"); return; }
                }
                if(mvKeyframeNodes.some((k,i)=>{
                    const m=nodesRef.current.find(n=>n.id===k.id)?.metadata;
                    return !frameReady(k)||m?.storageKey!==snapshot[i]?.storageKey||m?.content!==snapshot[i]?.content;
                })) throw Error("首帧已更改，请重新核对后生成。");
            }
            const hide2 = message.loading(
                `智能成片：正在${videoConcurrency > 1 ? ` ${videoConcurrency} 路并发` : "逐段"}生成 ${configs.length} 段（每段 ${effectiveShotSeconds}s${targetTakes > 1 ? ` × ${targetTakes} 条候选` : ""}）…`,
                0,
            );
            const candidatesOf = (cfgId: string) => {
                const edgeIds = new Set(connectionsRef.current.filter((item) => item.fromNodeId === cfgId).map((item) => item.toNodeId));
                return nodesRef.current.filter((node) => edgeIds.has(node.id) && node.type === CanvasNodeType.Video && node.metadata?.content);
            };
            const activeConfigIds = new Set(configs.map((c) => c.id));
            let continueRequested = false;
            const handleSkipAndContinue = () => {
                if (continueRequested) return;
                const waitingIds = new Set(nodesRef.current.filter(n=>n.metadata?.videoResumeDay && n.metadata.status===NODE_STATUS_LOADING).map(n=>n.id));
                if (connectionsRef.current.some(e=>activeConfigIds.has(e.fromNodeId) && waitingIds.has(e.toNodeId))) {
                    message.info("存在次日续生成的视频。请先在视频节点取消等待，避免后台继续消耗额度。");
                    return;
                }
                continueRequested = true;
                for (const [key, req] of generationRequestsRef.current.entries()) {
                    if (activeConfigIds.has(req.originNodeId)) {
                        req.controller.abort();
                        generationRequestsRef.current.delete(key);
                    }
                }
                jobsStore.updateJob(jobId, {
                    detail: "已跳过卡住的等待，正在汇总已生成视频继续下一步…",
                    onContinue: undefined,
                    continueLabel: undefined,
                });
                message.info("已跳过当前等待，正在用已生成的视频继续下一步…");
            };
            jobsStore.updateJob(jobId, { onContinue: handleSkipAndContinue, continueLabel: "跳过等待" });

            const roundRobin = isProductRun && museRun;
            let limited = false;
            let limitLabel = "今日视频限额";
            const onVideoError = (detail:string) => {
                if (!roundRobin || !(museDailyLimit(detail) || museWeeklyVideoLimit(detail))) return;
                if (museWeeklyVideoLimit(detail)) limitLabel = "本周视频限额";
                limited = true;
                jobsStore.updateJob(jobId,{detail:"Muse 返回"+limitLabel+"，已暂停新提交，等待在途视频…"});
            };
            if (allHaveOwnKeyframe && (videoConcurrency > 1 || roundRobin)) {
                const rounds = takeRounds(configs,targetTakes,roundRobin);
                const flatJobs = rounds.flat();
                let finishedJobs = 0;
                jobsStore.updateJob(jobId, {
                    detail: `⚡ ${Math.min(videoConcurrency, flatJobs.length)} 个账号并行生成 ${flatJobs.length} 条视频…`,
                    progress: 28,
                });
                for (const round of rounds) {
                    if (limited || continueRequested) break;
                    await runWithConcurrency(
                    round,
                    videoConcurrency,
                    async ({ cfgItem, segIdx, take }) => {
                        if (continueRequested || limited) return;
                        const cfg = nodesRef.current.find((item) => item.id === cfgItem.id) || cfgItem;
                        const prompt = cfg.metadata?.composerContent || cfg.metadata?.prompt || "";
                        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                            if (continueRequested) break;
                            const beforeIds = new Set(candidatesOf(cfg.id).map((n) => n.id));
                            if (attempt === 2) await new Promise((resolve) => setTimeout(resolve, 2000));
                            if (continueRequested) break;
                            try {
                                await gen(cfg.id, "video", takePrompt(prompt,segIdx,take), { onVideoError, parallelSlot: `seg${segIdx}-take${take}-a${attempt}` });
                            } catch (attemptErr) {
                                onVideoError(String(attemptErr));
                                console.warn(`智能成片：${cfg.title || `镜${segIdx + 1}`} 候选 ${take} 第 ${attempt} 次尝试失败`, attemptErr);
                            }
                            if (continueRequested || limited) break;
                            let produced = candidatesOf(cfg.id).some((n) => !beforeIds.has(n.id));
                            for (let wait = 0; !produced && !continueRequested && wait < 12; wait += 1) {
                                await new Promise((resolve) => setTimeout(resolve, 500));
                                produced = candidatesOf(cfg.id).some((n) => !beforeIds.has(n.id));
                            }
                            if (produced) break;
                        }
                        if (continueRequested) return;
                        finishedJobs += 1;
                        jobsStore.updateJob(jobId, {
                            detail: limited ? "Muse 返回"+limitLabel+"，已暂停新提交，等待在途视频…" : `⚡ 并发出片中：已处理 ${finishedJobs}/${flatJobs.length}，已出片 ${configs.reduce((sum,c)=>sum+candidatesOf(c.id).length,0)} 条…`,
                            progress: Math.round(28 + (finishedJobs / Math.max(1, flatJobs.length)) * 57),
                        });
                    },
                    220,
                    );
                }
                if (limited) await new Promise(resolve=>setTimeout(resolve,350));
                for (let index = 0; index < configs.length; index += 1) {
                    const cfg = configs[index];
                    const list = candidatesOf(cfg.id);
                    if (list.length) {
                        const sortedTakes = [...list].sort((a, b) => (b.metadata?.durationMs || 0) - (a.metadata?.durationMs || 0));
                        segmentTakes.push({ segmentIndex: index, title: cfg.title || `镜${index + 1}`, takes: sortedTakes });
                        results.push(sortedTakes[0]);
                    }
                }
            } else {
                for (let index = 0; index < configs.length; index += 1) {
                    if (continueRequested) break;
                    const cfg = nodesRef.current.find((item) => item.id === configs[index].id) || configs[index];
                    const prompt = cfg.metadata?.composerContent || cfg.metadata?.prompt || "";
                    jobsStore.updateJob(jobId, {
                        detail: `正在生成 ${cfg.title || `镜${index + 1}`}（${index + 1}/${configs.length} · ${effectiveShotSeconds}s×${targetTakes}${videoConcurrency > 1 && targetTakes > 1 ? ` · ⚡${Math.min(videoConcurrency, targetTakes)}路并发` : ""}）…`,
                        progress: Math.round(25 + (index / configs.length) * 60),
                    });
                    try {
                        let list: CanvasNodeData[] = [];
                        if (targetTakes > 1 && videoConcurrency > 1) {
                            // 同段多候选：多账号并行生成 2~4 条候选视频，速度成倍提升
                            let doneTakes = 0;
                            const takeIndices = Array.from({ length: targetTakes }, (_, t) => t + 1);
                            await runWithConcurrency(
                                takeIndices,
                                videoConcurrency,
                                async (take) => {
                                    if (continueRequested) return;
                                    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                                        if (continueRequested) break;
                                        const beforeIds = new Set(candidatesOf(cfg.id).map((n) => n.id));
                                        if (attempt === 2) await new Promise((resolve) => setTimeout(resolve, 2000));
                                        if (continueRequested) break;
                                        try {
                                            await gen(cfg.id, "video", takePrompt(prompt,index,take), { parallelSlot: `seg${index}-take${take}-a${attempt}` });
                                        } catch (attemptErr) {
                                            console.warn(`智能成片：${cfg.title || `镜${index + 1}`} 候选 ${take} 第 ${attempt} 次尝试失败`, attemptErr);
                                        }
                                        if (continueRequested) break;
                                        let produced = candidatesOf(cfg.id).some((n) => !beforeIds.has(n.id));
                                        for (let wait = 0; !produced && !continueRequested && wait < 12; wait += 1) {
                                            await new Promise((resolve) => setTimeout(resolve, 500));
                                            produced = candidatesOf(cfg.id).some((n) => !beforeIds.has(n.id));
                                        }
                                        if (produced) break;
                                    }
                                    if (continueRequested) return;
                                    doneTakes += 1;
                                    jobsStore.updateJob(jobId, {
                                        detail: `⚡ ${cfg.title || `镜${index + 1}`}（第 ${index + 1}/${configs.length} 段 · 已出 ${doneTakes}/${targetTakes} 条候选）…`,
                                        progress: Math.round(25 + ((index + doneTakes / targetTakes) / configs.length) * 60),
                                    });
                                },
                                220,
                            );
                            list = candidatesOf(cfg.id);
                        } else {
                            let consecutiveFails = 0;
                            for (let take = 1; take <= targetTakes; take += 1) {
                                if (continueRequested) break;
                                const beforeCount = candidatesOf(cfg.id).length;
                                let produced = false;
                                for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                                    if (continueRequested) break;
                                    jobsStore.updateJob(jobId, {
                                        detail: attempt === 1
                                            ? `正在生成 ${cfg.title || `镜${index + 1}`}（第 ${index + 1}/${configs.length} 段${targetTakes > 1 ? ` · 候选 ${take}/${targetTakes}` : ""}）…`
                                            : `${cfg.title || `镜${index + 1}`}${targetTakes > 1 ? ` 候选 ${take}` : ""} 首次未出片，自动重试中…`,
                                        progress: Math.round(25 + ((index + (take - 1) / targetTakes) / configs.length) * 60),
                                    });
                                    if (attempt === 2) await new Promise((resolve) => setTimeout(resolve, 2000));
                                    if (continueRequested) break;
                                    try {
                                        await gen(cfg.id, "video", takePrompt(prompt,index,take));
                                    } catch (attemptErr) {
                                        console.warn(`智能成片：${cfg.title || `镜${index + 1}`} 候选 ${take} 第 ${attempt} 次尝试失败`, attemptErr);
                                    }
                                    if (continueRequested) break;
                                    list = candidatesOf(cfg.id);
                                    for (let wait = 0; list.length <= beforeCount && !continueRequested && wait < 20; wait += 1) {
                                        await new Promise((resolve) => setTimeout(resolve, 500));
                                        list = candidatesOf(cfg.id);
                                    }
                                    if (list.length > beforeCount) {
                                        produced = true;
                                        break;
                                    }
                                }
                                if (produced) {
                                    consecutiveFails = 0;
                                } else {
                                    consecutiveFails += 1;
                                    // 若连续 2 条候选都彻底失败且当前段 0 成功，提前止损跳过本段，避免白等
                                    if (consecutiveFails >= 2 && list.length === 0) break;
                                }
                            }
                            list = candidatesOf(cfg.id);
                        }
                        if (list.length) {
                            const sortedTakes = [...list].sort((a, b) => (b.metadata?.durationMs || 0) - (a.metadata?.durationMs || 0));
                            segmentTakes.push({ segmentIndex: index, title: cfg.title || `镜${index + 1}`, takes: sortedTakes });
                            const best = sortedTakes[0];
                            results.push(best);
                            const nextCfg = configs[index + 1];
                            const nextKf = mvKeyframeNodes[index + 1];
                            const nextKfLive = nextKf ? nodesRef.current.find((n) => n.id === nextKf.id) : undefined;
                            const nextHasMvKeyframe = Boolean(nextKfLive?.metadata?.content || nextKfLive?.metadata?.storageKey);
                            if (nextCfg && !nextHasMvKeyframe && !continueRequested) {
                                try {
                                    const videoBlob = await readStoredBlob(best.metadata?.storageKey, best.metadata?.content);
                                    if (videoBlob) {
                                        const tempUrl = URL.createObjectURL(videoBlob);
                                        try {
                                            const frameBlob = await captureVideoFrame(tempUrl, "last", 0);
                                            const uploadedFrame = await uploadImage(frameBlob);
                                            const tailNode = createCanvasNode(
                                                CanvasNodeType.Image,
                                                { x: baseX - 220, y: nextCfg.position.y + 40 },
                                                imageMetadata(uploadedFrame),
                                            );
                                            tailNode.title = `第 ${index + 1} 段·尾帧`;
                                            tailNode.width = 160;
                                            tailNode.height = Math.max(90, Math.round(160 * ((uploadedFrame.height || 16) / (uploadedFrame.width || 9))));
                                            const nextShot = shots[index + 1];
                                            const rebuilt = assembleCinemaPrompt({
                                                shotPrompt: nextShot?.prompt || "",
                                                scene: sceneText,
                                                genre,
                                                ratio: runRatio,
                                                visualStyle: runVisualStyle,
                                                segmentIndex: index + 1,
                                                totalSegments: shots.length,
                                                shotSeconds: effectiveShotSeconds,
                                                styleOverride: directorPlan?.style,
                                                characterRefs,
                                                sceneRefNodeId,
                                                tailFrameNodeId: tailNode.id,
                                            });
                                            setNodes((prev) => [
                                                ...prev.map((item) =>
                                                    item.id === nextCfg.id
                                                        ? {
                                                              ...item,
                                                              metadata: {
                                                                  ...item.metadata,
                                                                  prompt: rebuilt,
                                                                  composerContent: rebuilt,
                                                              },
                                                          }
                                                        : item,
                                                ),
                                                tailNode,
                                            ]);
                                            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: tailNode.id, toNodeId: nextCfg.id }]);
                                            await new Promise((resolve) => setTimeout(resolve, 200));
                                        } finally {
                                            URL.revokeObjectURL(tempUrl);
                                        }
                                    }
                                } catch (error) {
                                    console.warn("智能成片：提取尾帧衔接失败，跳过继续", error);
                                }
                            }
                        }
                    } catch (error) {
                        console.warn("智能成片某段生成失败", error);
                    }
                }
            }
            hide2();
            jobsStore.updateJob(jobId, { onContinue: undefined, continueLabel: undefined });
            if (limited && !continueRequested) {
                if (segmentTakes.length < configs.length) {
                    throw Error("Muse "+limitLabel+"，已保留 "+segmentTakes.length+"/"+configs.length+" 镜视频和首帧。次数恢复后点继续生成，仅补缺镜。");
                }
                message.info("Muse "+limitLabel+"，已停止追加候选。每镜都有视频，继续使用已有片段。");
            }
            if (continueRequested) {
                // 跳过等待后重新兜底扫一遍所有分段，确保被中断前刚出片的视频也被收入成片/挑片列表
                const seenSeg = new Set(segmentTakes.map((s) => s.segmentIndex));
                for (let index = 0; index < configs.length; index += 1) {
                    if (seenSeg.has(index)) continue;
                    const list = candidatesOf(configs[index].id);
                    if (list.length) {
                        const sortedTakes = [...list].sort((a, b) => (b.metadata?.durationMs || 0) - (a.metadata?.durationMs || 0));
                        segmentTakes.push({ segmentIndex: index, title: configs[index].title || `镜${index + 1}`, takes: sortedTakes });
                        results.push(sortedTakes[0]);
                    }
                }
                segmentTakes.sort((a, b) => a.segmentIndex - b.segmentIndex);
            }
            if (!results.length) {
                if (continueRequested) {
                    jobsStore.finishJob(jobId, "已手动结束等待（当前尚无已生成的视频片段）");
                    message.info("已结束当前等待，目前还没有已生成的视频片段");
                    return;
                }
                const err = museRun ? "Muse 尚无可用片段，未自动重发。请先核对任务记录，再重试缺失镜头。" : "一段都没生成成功，检查图片/视频模型配置后重试";
                jobsStore.failJob(jobId, err);
                if (resumeFailed) jobsStore.updateJob(jobId,{onContinue:resumeFailed,continueLabel:"继续生成"});
                message.error(err);
                return;
            }

            if (isProductRun && !continueRequested && segmentTakes.length !== configs.length) {
                const missing = configs.flatMap((_, i) => segmentTakes.some(seg => seg.segmentIndex === i && seg.takes.length) ? [] : [i + 1]);
                throw new Error("第 " + missing.join("、") + " 镜视频缺失，已保留其他片段，暂停合成以免广告缺镜。");
            }
            const filmCtx = {
                batch,
                sceneText,
                shots,
                genre,
                startX,
                startY,
                imgWidth: imgSpec.width,
                jobId,
                directorPlan,
                ...(isMusicRun && enrichedMvAnalysis
                    ? {
                          musicCtx: {
                              trackFile: effectiveMvTrackFile,
                              trackNodeId: resolvedMvAudioNodeId,
                              trackName: mvTrackName,
                              analysis: enrichedMvAnalysis,
                              startOffsetSec: mvStartOffsetSec,
                              customCues: customLyricRes ? customLyricRes.cues : [],
                              burnLyrics: mvBurnLyrics,
                              mvMode,
                          },
                      }
                    : {}),
            };
            const hasMultiTakes = segmentTakes.some((seg) => seg.takes.length > 1);
            const reviewEnabled = isProductRun && autoReview;
            if (reviewEnabled) {
                const source = effTvcFile || await readStoredBlob(productRefNode?.metadata?.storageKey, productRefNode?.metadata?.content).catch(() => null);
                let reviewed = 0;
                const total = segmentTakes.reduce((sum, seg) => sum + seg.takes.length, 0);
                for (const seg of segmentTakes) {
                    seg.reviews = {};
                    for (const take of seg.takes) {
                        jobsStore.updateJob(jobId, { detail: (productEngine==="codex"?"Codex":"WorkBuddy")+" 抽帧审片 " + (++reviewed) + "/" + total, progress: 85 });
                        try {
                            const clip = await readStoredBlob(take.metadata?.storageKey, take.metadata?.content);
                            if (!clip || !source) throw new Error("缺少素材");
                            const frame = nodesRef.current.find(n => n.id === mvKeyframeNodes[seg.segmentIndex]?.id);
                            const still = await readStoredBlob(frame?.metadata?.storageKey, frame?.metadata?.content);
                            if (!still) throw new Error("缺少首帧");
                            const adjacent = segmentTakes.find(s => s.segmentIndex === (seg.segmentIndex === 0 ? 1 : seg.segmentIndex - 1))?.takes[0];
                            const other = adjacent ? await readStoredBlob(adjacent.metadata?.storageKey, adjacent.metadata?.content).catch(() => null) : null;
                            seg.reviews[take.id] = await reviewProductClip(source, clip, still, other, productEngine);
                        } catch {
                            seg.reviews[take.id] = { status: "未完成", note: "无法读取素材或连接 Codex，请手动核对" };
                        }
                    }
                }
            }
            if (reviewEnabled || (autoPickBeforeStitch && hasMultiTakes)) {
                filmSelectContextRef.current = filmCtx;
                setFilmSelectSegments(segmentTakes);
                setFilmSelectOpen(true);
                jobsStore.updateJob(jobId, { detail: `已生成 ${segmentTakes.length} 段视频，等待挑片合成…`, progress: 86 });
                message.success(reviewEnabled ? "请核对审片结果后再合成" : "请挑选每段的最佳候选后合成");
                return "pick" as const;
            }
            await finalizeSmartFilm(results, filmCtx);
            return "done" as const;
        } catch (error) {
            hide();
            const err = error instanceof Error ? error.message : "智能成片失败";
            jobsStore.failJob(jobId, err);
            if (resumeFailed) jobsStore.updateJob(jobId,{onContinue:resumeFailed,continueLabel:"继续生成"});
            message.error(err);
            if (batch) throw error;
        }
    }, [autoDraftNarration, ugc, creatorMemory, resumeProduct, modal, inspectProduct, productEngine, creatorNotes, autoReview, autoPremise, autoFilmMode, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcCategory, tvcTone, tvcImageFile, tvcImageNodeId, mvMode, mvAnalysis, mvTrackFile, mvTrackNodeId, mvTrackName, mvStartOffsetSec, mvCustomLyrics, mvBurnLyrics, mvGenerateKeyframes, museReadyCount, museVideoCount, analyzeMvTrack, autoImageModel, autoVideoModel, autoSegments, autoShotSeconds, autoTakes, autoPickBeforeStitch, autoRatio, autoGenre, autoVisualStyle, autoSceneRefMode, autoSceneLocalFile, autoCharacters, characterAssets, autoMusicNodeId, autoVoiceMode, autoDraftOpen, autoDirectorPlan, autoDraftShots, effectiveConfig, finalizeSmartFilm, message]);

    // 1. 商品「一图三爆款」矩阵裂变：16:9 高奢 + 9:16 治愈种草 + 9:16 爆款带货 + 五平台投放文案卡
    const handleProductMatrix = useCallback(async () => {
        if (!tvcImageFile && !tvcImageNodeId) {
            message.warning("请先上传一张商品原图，或从画布选择已有商品图");
            return;
        }
        let sharedNodeId = tvcImageNodeId;
        if (!sharedNodeId && tvcImageFile) {
            const uploaded = await uploadImage(tvcImageFile);
            const imgSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const pos = { x: nodesRef.current.reduce((acc, n) => Math.max(acc, n.position.x + (n.width || 240)), 80) + 80, y: 120 };
            const prodNode: CanvasNodeData = {
                id: nanoid(),
                type: CanvasNodeType.Image,
                title: `🛍️ ${tvcProductName.trim() || "矩阵商品原图"}`,
                position: pos,
                ...fitNodeSize(uploaded.width, uploaded.height, imgSpec.width, imgSpec.height),
                metadata: imageMetadata(uploaded),
            };
            setNodes((prev) => [...prev, prodNode]);
            sharedNodeId = prodNode.id;
            setTvcImageNodeId(prodNode.id);
            setTvcImageFile(null);
        }
        const variants = buildProductMatrixVariants({
            productName: tvcProductName.trim() || "精选单品",
            sellingPoints: tvcSellingPoints,
            scene: tvcScene,
            audience: tvcAudience,
            slogan: tvcSlogan,
            appearance: tvcAppearance,
            category: tvcCategory,
            shotSeconds: autoShotSeconds,
        });
        const socialDoc = formatMatrixSocialDoc(tvcProductName.trim() || "精选单品", variants);
        const textPos = { x: nodesRef.current.reduce((acc, n) => Math.max(acc, n.position.x + (n.width || 240)), 80) + 80, y: 460 };
        const docNode = createCanvasNode(CanvasNodeType.Text, textPos, { content: socialDoc });
        docNode.title = `🔥 ${tvcProductName.trim() || "商品"}·三爆款矩阵文案`;
        setNodes((prev) => [...prev, docNode]);

        useBatchFilmStore.getState().enqueue(
            variants.map((v) => ({
                mode: "product",
                title: `${v.productName} · ${v.label}`,
                productName: v.productName,
                sellingPoints: v.sellingPoints,
                scene: v.scene,
                audience: v.audience,
                slogan: v.slogan,
                appearance: v.appearance,
                category: v.category,
                tone: v.tone,
                productNodeId: sharedNodeId,
                visualStyle: v.visualStyle,
                ratio: v.ratio,
                segments: v.segments,
                shotSeconds: v.shotSeconds,
                transition: v.transition,
                subtitleStyle: v.subtitleStyle,
                letterbox: v.letterbox,
                introTitle: v.introTitle,
                narration: v.narration,
            })),
        );
        setAutoFilmOpen(false);
        setBatchQueueOpen(true);
        message.success("🔥 已生成「16:9 高奢 + 9:16 种草 + 9:16 转化」3 套矩阵任务与五平台文案卡，点「开始批量出片」即可依次自动生成！");
    }, [tvcImageFile, tvcImageNodeId, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcCategory, autoShotSeconds, message]);

    // 证据型商品投放：与普通矩阵分开，明确禁止补写未确认的功效、参数和背书。
    const handleEvidenceProductPlan = useCallback(async () => {
        if (!tvcImageFile && !tvcImageNodeId) {
            message.warning("请先上传一张商品原图，或从画布选择已有商品图");
            return;
        }
        let sharedNodeId = tvcImageNodeId;
        if (!sharedNodeId && tvcImageFile) {
            const uploaded = await uploadImage(tvcImageFile);
            const imgSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const pos = { x: nodesRef.current.reduce((acc, n) => Math.max(acc, n.position.x + (n.width || 240)), 80) + 80, y: 160 };
            const prodNode: CanvasNodeData = {
                id: nanoid(),
                type: CanvasNodeType.Image,
                title: `📌 ${tvcProductName.trim() || "证据型商品原图"}`,
                position: pos,
                ...fitNodeSize(uploaded.width, uploaded.height, imgSpec.width, imgSpec.height),
                metadata: imageMetadata(uploaded),
            };
            setNodes((prev) => [...prev, prodNode]);
            sharedNodeId = prodNode.id;
            setTvcImageNodeId(prodNode.id);
            setTvcImageFile(null);
        }
        const variants = buildEvidenceProductVariants({
            productName: tvcProductName.trim() || "精选单品",
            sellingPoints: tvcSellingPoints,
            scene: tvcScene,
            audience: tvcAudience,
            slogan: tvcSlogan,
            appearance: tvcAppearance,
            category: tvcCategory,
            shotSeconds: autoShotSeconds,
        });
        const socialDoc = formatEvidenceSocialDoc(tvcProductName.trim() || "精选单品", variants);
        const textPos = { x: nodesRef.current.reduce((acc, n) => Math.max(acc, n.position.x + (n.width || 240)), 80) + 80, y: 520 };
        const docNode = createCanvasNode(CanvasNodeType.Text, textPos, { content: socialDoc });
        docNode.title = `📌 ${tvcProductName.trim() || "商品"}·证据型投放卡`;
        setNodes((prev) => [...prev, docNode]);

        useBatchFilmStore.getState().enqueue(
            variants.map((v) => ({
                mode: "product",
                title: `📌 ${v.productName} · ${v.label}`,
                productName: v.productName,
                sellingPoints: v.sellingPoints,
                scene: v.scene,
                audience: v.audience,
                slogan: v.slogan,
                appearance: v.appearance,
                category: v.category,
                tone: v.tone,
                productNodeId: sharedNodeId,
                visualStyle: v.visualStyle,
                ratio: v.ratio,
                segments: v.segments,
                shotSeconds: v.shotSeconds,
                transition: v.transition,
                subtitleStyle: v.subtitleStyle,
                letterbox: v.letterbox,
                introTitle: v.introTitle,
                narration: v.narration,
                socialDoc,
            })),
        );
        setAutoFilmOpen(false);
        setBatchQueueOpen(true);
        message.success("📌 已建立证据型投放任务。视频只按商品图和已确认资料出片，五平台文案卡已放入画布，点「开始批量出片」后执行。");
    }, [tvcImageFile, tvcImageNodeId, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcCategory, autoShotSeconds, message]);

    // 2. 漫剧/短剧「多集连载 · 续拍下一集」
    const handleContinueNextEpisode = useCallback(
        (prevEp: SeriesEpisodeSnapshot) => {
            const next = buildNextEpisodePremise(prevEp);
            setAutoFilmMode("story");
            setAutoPremise(next.premise);
            setAutoGenre(prevEp.genre);
            setAutoVisualStyle(prevEp.visualStyle);
            setAutoRatio(prevEp.ratio);
            setAutoShotSeconds(prevEp.shotSeconds);
            setAutoSegments(prevEp.segments);
            setAutoIntroTitle(next.introTitle);
            if (prevEp.characters.length) {
                setAutoCharacters(
                    prevEp.characters.map((c, i) => ({
                        id: `char-${Date.now()}-${i}`,
                        name: c.name,
                        desc: c.desc,
                        nodeId: nodesRef.current.some((n) => n.id === c.nodeId) ? c.nodeId : "",
                    })),
                );
            }
            if (prevEp.sceneRefNodeId && nodesRef.current.some((n) => n.id === prevEp.sceneRefNodeId)) {
                setAutoSceneRefMode(prevEp.sceneRefNodeId);
            }
            setAutoVoiceMode(prevEp.voiceMode);
            if (prevEp.voiceId) setAutoVoiceId(prevEp.voiceId);
            if (prevEp.roleVoices) setAutoRoleVoices(prevEp.roleVoices);
            setAutoDirectorPlan(null);
            setBoardCards([]);
            message.success(`📺 已继承《${prevEp.seriesTitle}》原班角色、画风与音色，进入第 ${next.nextEpisodeNumber} 集！`);
        },
        [message],
    );

    // 3. 成片精剪 / 单镜重拍台
    const openFilmRemix = useCallback(() => {
        const selectedVideo = nodesRef.current.find((n) => selectedNodeIds.has(n.id) && n.type === CanvasNodeType.Video && n.metadata?.filmRecipe);
        const latestRecipeVideo =
            selectedVideo ||
            [...nodesRef.current].reverse().find((n) => n.type === CanvasNodeType.Video && n.metadata?.filmRecipe);
        if (latestRecipeVideo?.metadata?.filmRecipe) {
            setFilmRemixRecipe(latestRecipeVideo.metadata.filmRecipe);
            setFilmRemixOpen(true);
            return;
        }
        // 兼容老画布：若用户选中了任意多个视频节点，也能直接打开精剪台重新排序/换配乐/烧字幕
        const selectedVideos = nodesRef.current.filter((n) => selectedNodeIds.has(n.id) && n.type === CanvasNodeType.Video && n.metadata?.content);
        const fallbackVideos = selectedVideos.length
            ? selectedVideos
            : nodesRef.current.filter((n) => n.type === CanvasNodeType.Video && n.metadata?.content).slice(-6);
        if (!fallbackVideos.length) {
            message.info("当前画布还没有可精剪的视频节点，请先生成或选中视频片段");
            return;
        }
        setFilmRemixRecipe({
            version: 1,
            mode: "story",
            title: fallbackVideos[0].title || "画布精剪",
            segmentNodeIds: fallbackVideos.map((v) => v.id),
            segmentConfigIds: fallbackVideos.map((v) => {
                const inc = connectionsRef.current.find((c) => c.toNodeId === v.id);
                const src = inc ? nodesRef.current.find((n) => n.id === inc.fromNodeId && n.type === CanvasNodeType.Config) : undefined;
                return src?.id || "";
            }),
            segmentTitles: fallbackVideos.map((v, i) => v.title || `镜${i + 1}`),
            ratio: "keep",
            transition: "dissolve",
            burnSubtitles: true,
            subtitleStyle: "outline",
            introTitle: "",
            outroFade: true,
            letterbox: false,
            createdAt: Date.now(),
        });
        setFilmRemixOpen(true);
    }, [selectedNodeIds, message]);

    const handleReshootSegment = useCallback(
        async (configId: string, title: string): Promise<string | null> => {
            const gen = generateNodeRef.current;
            const cfg = nodesRef.current.find((n) => n.id === configId && n.type === CanvasNodeType.Config);
            if (!gen || !cfg) {
                message.warning("未找到该镜对应的生成配置节点");
                return null;
            }
            const before = new Set(
                connectionsRef.current
                    .filter((c) => c.fromNodeId === configId)
                    .map((c) => c.toNodeId),
            );
            const hide = message.loading(`正在单独重拍「${title}」（不影响其他已满意镜头）…`, 0);
            try {
                const prompt = cfg.metadata?.composerContent || cfg.metadata?.prompt || "";
                await gen(configId, "video", prompt, { parallelSlot: `reshoot-${Date.now()}` });
                for (let i = 0; i < 16; i += 1) {
                    const outIds = connectionsRef.current.filter((c) => c.fromNodeId === configId).map((c) => c.toNodeId);
                    const fresh = nodesRef.current.find((n) => outIds.includes(n.id) && !before.has(n.id) && n.type === CanvasNodeType.Video && n.metadata?.content);
                    if (fresh) {
                        hide();
                        message.success(`🔄 「${title}」重拍完成，已自动替换进精剪台！`);
                        return fresh.id;
                    }
                    await new Promise((r) => setTimeout(r, 500));
                }
                hide();
                message.warning(`「${title}」重拍已提交，请稍后在候选下拉中切换`);
                return null;
            } catch (err) {
                hide();
                message.error(err instanceof Error ? err.message : `「${title}」重拍失败`);
                return null;
            }
        },
        [message],
    );

    const handleRestitchFilm = useCallback(
        async (res: FilmRemixResult) => {
            const ordered = res.orderedVideoIds
                .map((id) => nodesRef.current.find((n) => n.id === id && n.type === CanvasNodeType.Video && n.metadata?.content))
                .filter((n): n is CanvasNodeData => Boolean(n));
            if (!ordered.length) {
                message.warning("没有可用的视频片段可合成");
                return;
            }
            setFilmRemixOpen(false);
            const clips = ordered.map((node) => {
                const duration = Math.max(1, (node.metadata?.durationMs || 6000) / 1000);
                return {
                    id: node.id,
                    nodeId: node.id,
                    url: node.metadata?.content || "",
                    storageKey: node.metadata?.storageKey,
                    title: node.title,
                    duration,
                    start: 0,
                    end: duration,
                };
            });
            let music: { url: string; storageKey?: string; name: string; loop: boolean; musicVolume: number; originalVolume: number; duck: boolean; duckDepth: number } | undefined;
            if (res.bgmNodeId) {
                const audioNode = nodesRef.current.find((n) => n.id === res.bgmNodeId && n.type === CanvasNodeType.Audio);
                if (audioNode?.metadata?.content) {
                    music = {
                        url: audioNode.metadata.content,
                        storageKey: audioNode.metadata.storageKey,
                        name: audioNode.title || "背景配乐",
                        loop: true,
                        musicVolume: 0.42,
                        originalVolume: 1,
                        duck: true,
                        duckDepth: 0.35,
                    };
                }
            }
            const resolvedTrans =
                res.transition === "none"
                    ? { transition: 0, transitionStyle: "fade" as const }
                    : res.transition === "fade"
                      ? { transition: 0.2, transitionStyle: "fade" as const }
                      : { transition: 0.25, transitionStyle: "dissolve" as const };
            const finalVideo = await exportTimeline(clips, {
                ratio: res.ratio,
                transition: resolvedTrans.transition,
                transitionStyle: resolvedTrans.transitionStyle,
                music,
                burnSubtitles: res.burnSubtitles,
                subtitleStyle: res.subtitleStyle,
                introTitle: res.introTitle.trim() || undefined,
                outroFade: res.outroFade,
                letterbox: res.letterbox,
            });
            if (finalVideo) message.success(`✂️ 已按新剪辑方案重新合成 ${ordered.length} 段成片！`);
        },
        [exportTimeline, message],
    );

    // 5. 批量无人值守出片队列
    const enqueueCurrentSmartFilm = useCallback(async () => {
        if (autoFilmMode === "product") {
            let sharedNodeId = tvcImageNodeId;
            if (!sharedNodeId && tvcImageFile) {
                const uploaded = await uploadImage(tvcImageFile);
                const imgSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const pos = { x: nodesRef.current.reduce((acc, n) => Math.max(acc, n.position.x + (n.width || 240)), 80) + 80, y: 120 };
                const prodNode: CanvasNodeData = {
                    id: nanoid(),
                    type: CanvasNodeType.Image,
                    title: `🛍️ ${tvcProductName.trim() || "商品原图"}`,
                    position: pos,
                    ...fitNodeSize(uploaded.width, uploaded.height, imgSpec.width, imgSpec.height),
                    metadata: imageMetadata(uploaded),
                };
                setNodes((prev) => [...prev, prodNode]);
                sharedNodeId = prodNode.id;
                setTvcImageNodeId(prodNode.id);
                setTvcImageFile(null);
            }
            if (!sharedNodeId) {
                message.warning("请先上传或选择商品原图后再加入批量队列");
                return;
            }
            useBatchFilmStore.getState().enqueue([
                {
                    mode: "product",
                    title: tvcProductName.trim() || "商品大片",
                    productName: tvcProductName.trim() || "精选单品",
                    sellingPoints: tvcSellingPoints,
                    scene: tvcScene,
                    audience: tvcAudience,
                    slogan: tvcSlogan,
                    appearance: tvcAppearance,
                    category: tvcCategory,
                    tone: tvcTone,
                    productNodeId: sharedNodeId,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    segments: autoSegments,
                    shotSeconds: autoShotSeconds,
                    transition: autoTransition,
                    subtitleStyle: autoSubtitleStyle as "outline" | "bar" | "punch" | "yellow" | "minimal",
                    letterbox: autoLetterbox,
                    introTitle: autoIntroTitle,
                    narration: autoDraftNarration,
                },
            ]);
            setAutoFilmOpen(false);
            setBatchQueueOpen(true);
            message.success(`⚡ 已将商品大片《${tvcProductName.trim() || "精选单品"}》加入本画布队列`);
            return;
        }
        const premiseText = autoPremise.trim();
        if (!premiseText) {
            message.warning("请先输入剧情主题再加入批量队列");
            return;
        }
        const characters = [];
        try {
            for (const {localFile, ...char} of autoCharacters) {
                if (localFile) {
                    const uploaded = await uploadImage(localFile);
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const ref: CanvasNodeData = {
                        id: nanoid(), type: CanvasNodeType.Image, title: char.name + " · 角色参考",
                        position: {x: nodesRef.current.reduce((x,n) => Math.max(x,n.position.x + n.width),0) + 80, y: characters.length * (spec.height + 72)},
                        ...fitNodeSize(uploaded.width, uploaded.height, spec.width, spec.height),
                        metadata: imageMetadata(uploaded),
                    };
                    setNodes(prev => [...prev, ref]);
                    char.nodeId = ref.id;
                }
                characters.push(char);
            }
        } catch {
            message.error("角色参考图保存失败，未加入队列");
            return;
        }
        useBatchFilmStore.getState().enqueue([
            {
                mode: "story",
                title: autoIntroTitle.trim() || premiseText.slice(0, 14),
                premise: premiseText,
                characters,
                genre: autoGenre,
                visualStyle: autoVisualStyle,
                ratio: autoRatio,
                segments: autoSegments,
                shotSeconds: autoShotSeconds,
                transition: autoTransition,
                subtitleStyle: autoSubtitleStyle as "outline" | "bar" | "punch" | "yellow" | "minimal",
                letterbox: autoLetterbox,
                introTitle: autoIntroTitle,
                narration: autoDraftNarration,
            },
        ]);
        setAutoFilmOpen(false);
        setBatchQueueOpen(true);
        message.success(`⚡ 已将《${autoIntroTitle.trim() || premiseText.slice(0, 12)}》加入本画布队列`);
    }, [autoFilmMode, tvcImageNodeId, tvcImageFile, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcCategory, tvcTone, autoVisualStyle, autoRatio, autoSegments, autoShotSeconds, autoTransition, autoSubtitleStyle, autoLetterbox, autoIntroTitle, autoDraftNarration, autoPremise, autoGenre, autoCharacters, setNodes, message]);

    const runBatchQueueLoop = useCallback(async (singleTake: boolean) => {
        const store = useBatchFilmStore.getState();
        if (store.running || store.items.some(i => i.status === "picking")) return;
        const checkMuse = /muse/i.test(autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model);
        batchPausedRef.current = false;
        store.setRunning(true);
        store.setPaused(false);
        store.setStandbyReason("");
        setBatchQueueOpen(false);
        try {
            while (!batchPausedRef.current) {
                const nextItem: BatchFilmQueueItem | undefined = useBatchFilmStore
                    .getState()
                    .items.find((i) => i.status === "queued" || i.status === "waiting_quota");
                if (!nextItem) break;

                // 出片前监测本机 Muse 可用账号数，全部触达日限额时自动进入待机等待恢复
                try {
                    const accRes = checkMuse ? await fetch("/muse2api/accounts", { cache: "no-store" }) : null;
                    if (accRes?.ok && !batchPausedRef.current) {
                        const accData = await accRes.json();
                        if (batchPausedRef.current) break;
                        if (allMuseVideoLimited(accData.accounts)) {
                            useBatchFilmStore.getState().updateItem(nextItem.id, {
                                status: "waiting_quota",
                                detail: "Muse 视频次数或可用词元已耗尽，每 5 分钟检测恢复后继续…",
                            });
                            useBatchFilmStore.getState().setStandbyReason("暂无可调度的 Muse 视频额度，自动待机中（每 5 分钟巡检恢复）");
                            await new Promise<void>(resolve => {
                                const timer = setTimeout(resolve, 5 * 60_000);
                                wakeBatch.current = () => { clearTimeout(timer); resolve(); };
                            });
                            wakeBatch.current = null;
                            continue;
                        }
                    }
                } catch {
                    // 忽略探测异常，继续尝试执行
                }

                if (batchPausedRef.current) break;
                if (!useBatchFilmStore.getState().items.some(i => i.id === nextItem.id)) continue;
                useBatchFilmStore.getState().setStandbyReason("");
                useBatchFilmStore.getState().updateItem(nextItem.id, { status: "running", detail: "正在自动规划并生成视频成片…" });
                try {
                    if (nextItem.mode === "product" && !nodesRef.current.some(n => n.id === nextItem.productNodeId && n.type === CanvasNodeType.Image))
                        throw new Error("本画布缺少商品图，请在原画布运行或重新选择商品图");
                    for (const c of nextItem.characters || []) {
                        if (c.nodeId && !(c.nodeId.startsWith("charlib:") ? characterAssets.some(a => a.id === c.nodeId.slice(8)) : nodesRef.current.some(n => n.id === c.nodeId && n.type === CanvasNodeType.Image)))
                            throw new Error(c.name + " 的角色参考图不存在，请重新选择后入队");
                    }
                    const outcome = nextItem.mode === "product"
                        ? await autoShortFilm(undefined, undefined, {
                            productNodeId: nextItem.productNodeId,
                            productName: nextItem.productName,
                            sellingPoints: nextItem.sellingPoints,
                            scene: nextItem.scene,
                            audience: nextItem.audience,
                            slogan: nextItem.slogan,
                            appearance: nextItem.appearance,
                            category: nextItem.category,
                            tone: nextItem.tone,
                            visualStyle: nextItem.visualStyle,
                            ratio: nextItem.ratio,
                        }, undefined, nextItem, singleTake ? 1 : undefined)
                        : await autoShortFilm(undefined, undefined, undefined, undefined, nextItem, singleTake ? 1 : undefined);
                    if (outcome === "pick") {
                        store.updateItem(nextItem.id, {status:"picking", detail:"等待挑片合成，完成后可继续队列"});
                        store.setPaused(true);
                        batchPausedRef.current = true;
                        break;
                    }
                    if (outcome !== "done") throw new Error("尚未出片，请检查画布任务与素材设置");
                } catch (err) {
                    useBatchFilmStore.getState().updateItem(nextItem.id, {
                        status: "failed",
                        detail: err instanceof Error ? err.message : "生成失败",
                    });
                }
            }
        } finally {
            useBatchFilmStore.getState().setRunning(false);
            useBatchFilmStore.getState().setStandbyReason("");
            if (!batchPausedRef.current) {
                const failed = useBatchFilmStore.getState().items.filter(i => i.status === "failed").length;
                if (failed) message.warning("队列有 " + failed + " 项未出片，请查看失败原因");
                else message.success("批量出片完成");
            }
        }
    }, [autoShortFilm, characterAssets, autoVideoModel, effectiveConfig, message]);


    const openDirectorBoard = useCallback(async (forceReplan = false) => {
        const premise = autoFilmMode === "product"
            ? [tvcProductName.trim() || "精选单品", tvcSellingPoints.trim()].filter(Boolean).join("，")
            : autoPremise.trim() || (autoFilmMode === "music" ? mvTrackName : "");
        if (autoFilmMode === "product" && !tvcImageFile && !tvcImageNodeId) {
            message.warning("请先上传一张商品图，或从画布选择已有商品图片");
            return;
        }
        if (autoFilmMode === "music" && !mvAnalysis) {
            if (!mvTrackFile && !mvTrackNodeId) {
                message.warning("请先上传音乐或选择音频节点，再打开导演分镜看板");
                return;
            }
            const analyzed = await analyzeMvTrack({ file: mvTrackFile, nodeId: mvTrackNodeId, name: mvTrackName }, mvStartOffsetSec);
            if (!analyzed) return;
        }
        if (autoFilmMode === "story" && !premise) {
            message.warning("先输入一句电影主题，或点灵感标签一键填入");
            return;
        }
        if (!forceReplan && boardCards.length > 0 && boardCards.length === (autoFilmMode === "music" && mvAnalysis ? mvAnalysis.segments.length : autoSegments)) {
            setBoardOpen(true);
            return;
        }
        setAutoPlanning(true);
        setBoardOpen(true);
        try {
            let shots: DirectorShot[] = [];
            if (autoFilmMode === "product") {
                const segCount = Math.max(1, Math.min(12, Math.round(autoSegments || 4)));
                const fullSelling = [
                    tvcSellingPoints.trim(), creatorNotes, productVoiceDirection(autoDraftNarration),
                    buildProductBriefExtras({ scene: tvcScene, audience: tvcAudience, slogan: tvcSlogan, appearance: tvcAppearance }),
                ].filter(Boolean).join("；");
                const promptText = buildProductTvcDirectorPrompt({
                    productName: tvcProductName,
                    sellingPoints: fullSelling,
                    category: tvcCategory,
                    tone: tvcTone,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    segments: segCount,
                    shotSeconds: autoShotSeconds,
                });
                let raw = "";
                try {
                    const res = await fetch("/local-director-plan", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                        body: JSON.stringify({ prompt: promptText }),
                    });
                    if (res.ok) raw = String(((await res.json()) as { text?: string }).text || "");
                } catch {
                    // 降级本地商业分镜引擎
                }
                const parsed = parseDirectorPlan(raw, segCount);
                if (parsed?.shots.length !== segCount) message.warning("AI 分镜未完整返回，请核对本地方案。");
                const plan = parsed?.shots.length === segCount ? parsed : buildProductTvcFallbackPlan({
                    productName: tvcProductName,
                    sellingPoints: fullSelling,
                    category: tvcCategory,
                    tone: tvcTone,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    segments: segCount,
                    shotSeconds: autoShotSeconds,
                });
                shots = (parsed?.shots.length !== segCount && !creatorMemory.trim() && charmCampaign(tvcProductName,segCount,autoShotSeconds,ugc)) || plan.shots;
                setAutoDirectorPlan({...plan,shots});
            } else if (autoFilmMode === "music" && mvAnalysis) {
                const effectiveSegs = mvCustomLyrics.trim()
                    ? applyCustomLyricsToSegments(mvAnalysis.segments, mvCustomLyrics).segments
                    : mvAnalysis.segments;
                const enriched = { ...mvAnalysis, segments: effectiveSegs };
                const promptText = buildMusicDirectorPrompt({
                    premise,
                    trackTitle: mvTrackName,
                    analysis: enriched,
                    mode: mvMode,
                    genreChoice: autoGenre,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    shotSeconds: autoShotSeconds,
                    characters: mvMode === "story" ? autoCharacters : [],
                });
                let raw = "";
                try {
                    const res = await fetch("/local-director-plan", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                        body: JSON.stringify({ prompt: promptText }),
                    });
                    if (res.ok) raw = String(((await res.json()) as { text?: string }).text || "");
                } catch {
                    // 降级本地引擎
                }
                const plan = parseDirectorPlan(raw, enriched.segments.length) || buildMusicFallbackPlan({
                    premise,
                    trackTitle: mvTrackName,
                    analysis: enriched,
                    mode: mvMode,
                    genreChoice: autoGenre,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                    shotSeconds: autoShotSeconds,
                    characters: mvMode === "story" ? autoCharacters : [],
                });
                setAutoDirectorPlan(plan);
                shots = plan.shots;
            } else {
                const segCount = Math.max(1, Math.min(20, Math.round(autoSegments || 6)));
                const charNames = autoCharacters.map((c) => c.name.trim()).filter(Boolean);
                const promptText = buildDirectorPlanPrompt(premise, segCount, autoGenre, autoShotSeconds, autoVisualStyle, autoCharacters);
                let raw = "";
                try {
                    const res = await fetch("/local-director-plan", {
                        method: "POST",
                        headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                        body: JSON.stringify({ prompt: promptText }),
                    });
                    if (res.ok) raw = String(((await res.json()) as { text?: string }).text || "");
                } catch {
                    // 降级本地引擎
                }
                const plan = parseDirectorPlan(raw, segCount);
                if (plan) {
                    setAutoDirectorPlan(plan);
                    shots = plan.shots;
                } else {
                    shots = buildSegmentShots(premise, segCount, autoGenre, autoShotSeconds, charNames);
                }
            }
            const enrichedShots = enrichDirectorShots(shots);
            setBoardCards(enrichedShots.map((shot) => ({ ...shot, id: nanoid() })));
        } finally {
            setAutoPlanning(false);
        }
    }, [autoDraftNarration, ugc, creatorMemory, creatorNotes, autoReview, autoPremise, autoFilmMode, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcCategory, tvcTone, tvcImageFile, tvcImageNodeId, mvTrackName, mvAnalysis, mvTrackFile, mvTrackNodeId, mvStartOffsetSec, mvCustomLyrics, mvMode, autoGenre, autoVisualStyle, autoRatio, autoShotSeconds, autoCharacters, autoSegments, boardCards.length, analyzeMvTrack, message]);

    const generateBoardKeyframe = useCallback(async (cardId: string, snapshot?: StoryboardCardState[]) => {
        const list = snapshot || boardCards;
        const index = list.findIndex((c) => c.id === cardId);
        if (index < 0) return;
        const card = list[index];
        const imageModel = autoImageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model;
        if (!imageModel) {
            message.warning("请先选择可用的图片模型");
            return;
        }
        const imgConfig = { ...buildGenerationConfig(effectiveConfig, undefined, "image"), model: imageModel, aspectRatio: autoRatio, ...(autoFilmMode === "product" ? { size: productFrameSize(effectiveConfig.size, autoRatio) } : {}), count: "1" };
        if (!isAiConfigReady(imgConfig, imgConfig.model)) {
            message.warning("当前图片模型尚未配置就绪");
            return;
        }
        const premise = autoFilmMode === "product"
            ? [tvcProductName.trim() || "精选单品", tvcSellingPoints.trim()].filter(Boolean).join("，")
            : autoPremise.trim() || (autoFilmMode === "music" ? mvTrackName : "");
        const kfPrompt = autoFilmMode === "product"
            ? buildProductKeyframePrompt({
                  filmStyle: autoDirectorPlan?.style,
                  shot: card,
                  index,
                  total: list.length,
                  productName: tvcProductName,
                  sellingPoints: [
                      tvcSellingPoints.trim(), creatorMemory,
                      buildProductBriefExtras({ scene: tvcScene, audience: tvcAudience, slogan: tvcSlogan, appearance: tvcAppearance }),
                  ].filter(Boolean).join("；"),
                  tone: tvcTone,
                  visualStyle: autoVisualStyle,
                  ratio: autoRatio,
              })
            : buildStoryKeyframePrompt({
                  shot: card,
                  index,
                  total: list.length,
                  premise,
                  genreChoice: autoGenre,
                  visualStyle: autoVisualStyle,
                  ratio: autoRatio,
                  characterNames: autoFilmMode === "music" && mvMode === "montage" ? [] : autoCharacters.map((c) => c.name.trim()).filter(Boolean),
              });
        setBoardCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, generating: true, error: undefined } : c)));
        try {
            let items: Array<{ dataUrl: string }> = [];
            if (autoFilmMode === "product") {
                // 商品大片模式：把商品原图作为参考图走图生图（requestEdit），强锁商品外观不走样！
                let refDataUrl = "";
                let refName = "product.png";
                let refType = "image/png";
                if (tvcImageFile) {
                    refName = tvcImageFile.name || refName;
                    refType = tvcImageFile.type || refType;
                    refDataUrl = await blobToRenderDataUrl(tvcImageFile, 1280);
                } else if (tvcImageNodeId) {
                    const prodNode = nodesRef.current.find((n) => n.id === tvcImageNodeId && n.type === CanvasNodeType.Image);
                    if (prodNode) {
                        const blob = await getImageBlob(prodNode.metadata?.storageKey || "");
                        if (blob) {
                            refType = blob.type || refType;
                            refDataUrl = await blobToRenderDataUrl(blob, 1280);
                        } else if (prodNode.metadata?.content) {
                            refDataUrl = prodNode.metadata.content;
                        }
                    }
                }
                if (!refDataUrl) throw new Error("读取不到商品原图，请重新选择图片后再生成首帧。");
                items = await requestEdit(imgConfig, kfPrompt, [{ id: "product-ref", name: refName, type: refType, dataUrl: refDataUrl }]);
            } else {
                items = await requestGeneration(imgConfig, kfPrompt);
            }
            const first = items[0];
            if (!first?.dataUrl) throw new Error("未返回首帧图");
            const uploaded = await uploadImage(first.dataUrl);
            setBoardCards((prev) =>
                prev.map((c) =>
                    c.id === cardId
                        ? {
                              ...c,
                              generating: false,
                              error: undefined,
                              keyframeUrl: uploaded.url,
                              keyframeStorageKey: uploaded.storageKey,
                              keyframeWidth: uploaded.width,
                              keyframeHeight: uploaded.height,
                          }
                        : c,
                ),
            );
        } catch (error) {
            const err = error instanceof Error ? error.message : "首帧图生成失败";
            setBoardCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, generating: false, error: err } : c)));
        }
    }, [autoDirectorPlan, creatorNotes, boardCards, autoImageModel, effectiveConfig, autoRatio, autoPremise, autoFilmMode, tvcProductName, tvcSellingPoints, tvcScene, tvcAudience, tvcSlogan, tvcAppearance, tvcTone, tvcImageFile, tvcImageNodeId, mvTrackName, autoGenre, autoVisualStyle, mvMode, autoCharacters, isAiConfigReady, message]);

    const generateAllBoardKeyframes = useCallback(async () => {
        if (!boardCards.length) return;
        const imageModel = autoImageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model;
        const concurrency = resolvePoolConcurrency(museReadyCount || 1, imageModel || "");
        const targets = boardCards.filter((c) => !c.keyframeUrl);
        const listToRun = targets.length ? targets : boardCards;
        const snapshot = [...boardCards];
        setBoardBatchGenerating(true);
        try {
            await runWithConcurrency(
                listToRun,
                concurrency,
                async (card) => {
                    await generateBoardKeyframe(card.id, snapshot);
                },
                150,
            );
            message.success(`分镜首帧图已全部生成完毕（${concurrency} 路并发）`);
        } finally {
            setBoardBatchGenerating(false);
        }
    }, [boardCards, autoImageModel, effectiveConfig, museReadyCount, generateBoardKeyframe, message]);

    const triggerRandomSmartFilm = useCallback(async (startImmediately: boolean) => {
        if (autoFilmMode === "product") {
            const hasUploadedProduct = Boolean(tvcImageFile || tvcImageNodeId);
            if (hasUploadedProduct) {
                // 已经上传了用户自己的商品图：严禁把商品名随机替换成无关商品，只按当前商品/品类随机卖点、场景、人群、广告语与调性！
                const keepName = tvcProductName.trim() || "精选单品";
                const resolvedCat = tvcCategory !== "auto" ? tvcCategory : detectProductCategory(keepName);
                const brief = randomizeProductBrief({
                    category: resolvedCat,
                    keepName,
                    previous: {
                        productName: keepName,
                        sellingPoints: tvcSellingPoints,
                        scene: tvcScene,
                        audience: tvcAudience,
                        slogan: tvcSlogan,
                        tone: tvcTone,
                    },
                });
                setTvcCategory(brief.category);
                setTvcSellingPoints(brief.sellingPoints);
                setTvcScene(brief.scene);
                setTvcAudience(brief.audience);
                setTvcSlogan(brief.slogan);
                setTvcTone(brief.tone);
                applyAutoProductionParams(brief, true);
                setAutoDirectorPlan(null);
                setBoardCards([]);
                if (!startImmediately) {
                    message.success(`🎲 已保留当前商品《${keepName}》，随机刷新卖点、场景、人群与广告语`);
                    return;
                }
                message.success(`🎲 已为《${keepName}》随机生成商业卖点与场景，立即开拍！`);
                void autoShortFilm(undefined, undefined, {
                    productName: keepName,
                    sellingPoints: brief.sellingPoints,
                    scene: brief.scene,
                    audience: brief.audience,
                    slogan: brief.slogan,
                    appearance: tvcAppearance,
                    category: brief.category,
                    tone: brief.tone,
                    visualStyle: autoVisualStyle,
                    ratio: autoRatio,
                });
                return;
            }
            const pick = pickRandomTvcPreset(tvcProductName);
            const extraBrief = randomizeProductBrief({ category: pick.category, keepName: pick.productName });
            setTvcProductName(pick.productName);
            setTvcSellingPoints(pick.sellingPoints);
            setTvcScene(extraBrief.scene);
            setTvcAudience(extraBrief.audience);
            setTvcSlogan(extraBrief.slogan);
            setTvcAppearance("");
            setTvcCategory(pick.category);
            setTvcTone(pick.tone);
            applyAutoProductionParams(
                {
                    productName: pick.productName,
                    sellingPoints: pick.sellingPoints,
                    scene: extraBrief.scene,
                    audience: extraBrief.audience,
                    slogan: extraBrief.slogan,
                    category: pick.category,
                    tone: pick.tone,
                },
                true,
            );
            setAutoVisualStyle(pick.visualStyle);
            setAutoRatio(pick.ratio);
            setAutoIntroTitle(pick.introTitle);
            setAutoDirectorPlan(null);
            setBoardCards([]);
            if (!startImmediately) {
                message.success(`🎲 已随机填入商品大片《${pick.productName}》（品类 + 卖点 + 场景 + 人群 + 调性）`);
                return;
            }
            const imageModel = autoImageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model;
            const imgConfig = { ...buildGenerationConfig(effectiveConfig, undefined, "image"), model: imageModel, aspectRatio: "1:1" as const, count: "1" };
            if (!imageModel || !isAiConfigReady(imgConfig, imgConfig.model)) {
                message.warning("请先上传一张商品图，或先配置可用图片模型以自动生成随机商品图");
                return;
            }
            const hideGen = message.loading(`🎲 随机抽中《${pick.productName}》，正在先生成棚拍商品原图，随后自动生成商业视频大片…`, 0);
            try {
                const items = await requestGeneration(imgConfig, pick.studioImagePrompt);
                const first = items[0];
                if (!first?.dataUrl) throw new Error("自动生成随机商品图失败");
                const res = await fetch(first.dataUrl);
                const blob = await res.blob();
                const prodFile = new File([blob], `${pick.productName}.png`, { type: blob.type || "image/png" });
                setTvcImageFile(prodFile);
                setTvcImageNodeId("");
                setTvcPreviewUrl(URL.createObjectURL(prodFile));
                hideGen();
                message.success(`🎲 已生成《${pick.productName}》棚拍商品图，立即继续生成商业首帧与视频大片！`);
                void autoShortFilm(undefined, undefined, {
                    file: prodFile,
                    productName: pick.productName,
                    sellingPoints: pick.sellingPoints,
                    scene: extraBrief.scene,
                    audience: extraBrief.audience,
                    slogan: extraBrief.slogan,
                    category: pick.category,
                    tone: pick.tone,
                    visualStyle: pick.visualStyle,
                    ratio: pick.ratio,
                });
            } catch (err) {
                hideGen();
                message.error(err instanceof Error ? err.message : "生成随机商品图失败，请手动上传商品图");
            }
            return;
        }

        if (autoFilmMode === "music") {
            const pick = pickRandomMvPreset(autoPremise);
            setAutoPremise(pick.premise);
            setMvMode(pick.mvMode);
            setAutoVisualStyle(pick.visualStyle);
            setAutoRatio(pick.ratio);
            setAutoSegments(4);
            setAutoOutroFade(true);
            setAutoDirectorPlan(null);
            setBoardCards([]);
            if (!startImmediately) {
                message.success(`🎲 已随机填入 MV 企划《${pick.label}》（模式 + 画风 + 视觉意象）`);
                return;
            }
            if (!mvTrackFile && !mvTrackNodeId) {
                const hideTrack = message.loading(`🎲 随机抽中 MV《${pick.label}》，正在从内置免费音乐库自动匹配配乐…`, 0);
                try {
                    const sRes = await fetch(`/local-bgm/search?q=${encodeURIComponent(pick.bgmQuery)}&category=music`);
                    const sData = (await sRes.json()) as { items?: Array<{ title: string; proxyUrl: string; durationMs?: number }> };
                    const chosen = (sData.items || []).find((i) => (i.durationMs || 0) >= 20_000) || sData.items?.[0];
                    if (!chosen?.proxyUrl) throw new Error("内置免费音乐库暂未搜到匹配配乐，请手动上传一首歌曲");
                    const aRes = await fetch(chosen.proxyUrl);
                    if (!aRes.ok) throw new Error("下载免费音乐失败");
                    const aBlob = await aRes.blob();
                    const trackFile = new File([aBlob], `${chosen.title.slice(0, 32) || pick.label}.mp3`, { type: aBlob.type || "audio/mpeg" });
                    setMvTrackFile(trackFile);
                    setMvTrackNodeId("");
                    setMvTrackName(chosen.title || pick.label);
                    setMvStartOffsetSec(0);
                    hideTrack();
                    const analyzed = await analyzeMvTrack({ file: trackFile, name: trackFile.name }, 0);
                    if (!analyzed) return;
                    message.success(`🎲 已匹配音乐《${chosen.title}》，立即开拍卡点 MV！`);
                    void autoShortFilm(undefined, undefined, undefined, {
                        file: trackFile,
                        name: chosen.title || pick.label,
                        analysis: analyzed,
                        premise: pick.premise,
                        mvMode: pick.mvMode,
                        visualStyle: pick.visualStyle,
                        ratio: pick.ratio,
                    });
                } catch (err) {
                    hideTrack();
                    message.error(err instanceof Error ? err.message : "自动选曲失败，请手动上传一首歌");
                }
                return;
            }
            message.success(`🎲 随机抽中 MV 企划《${pick.label}》，立即开拍！`);
            void autoShortFilm();
            return;
        }

        const pick = pickRandomFilmPreset(autoPremise);
        setAutoPremise(pick.premise);
        setAutoGenre(pick.genre);
        setAutoVisualStyle(pick.visualStyle);
        setAutoRatio(pick.ratio);
        setAutoIntroTitle(pick.title);
        setAutoSubtitleStyle(pick.subtitleStyle);
        setAutoLetterbox(pick.letterbox);
        setAutoOutroFade(true);
        setAutoMatchBgm(true);
        setAutoMusicNodeId("");
        setAutoSceneRefMode("none");
        setAutoSceneLocalFile(null);
        setAutoCharacters(pick.characters.map((c, i) => ({ id: `char-${i + 1}`, name: c.name, desc: c.desc, nodeId: "" })));
        setAutoDirectorPlan(null);
        if (autoDraftOpen) {
            setAutoDraftShots(buildSegmentShots(pick.premise, autoSegments, pick.genre, autoShotSeconds, pick.characters.map((c) => c.name)));
            setAutoDraftNarration(buildFilmNarration(pick.premise, pick.genre));
        }
        if (startImmediately) {
            message.success(`🎲 随机抽中《${pick.title}》，立即开拍！`);
            void autoShortFilm(pick);
        } else {
            message.success(`🎲 已随机填入《${pick.title}》（画风 + 角色 + 剧情 + 电影包装），可直接开拍或微调`);
        }
    }, [autoFilmMode, tvcProductName, tvcImageFile, tvcImageNodeId, autoImageModel, effectiveConfig, isAiConfigReady, mvTrackFile, mvTrackNodeId, analyzeMvTrack, autoPremise, autoDraftOpen, autoSegments, autoShotSeconds, autoShortFilm, message]);

    const openSubtitleDialog = useCallback((node: CanvasNodeData) => {
        if (!node.metadata?.content) {
            message.warning("这个节点还没有视频");
            return;
        }
        if (node.metadata.subtitleTrack?.cues.length) {
            setSubtitleEditorTarget({nodeId:node.id,title:node.title,track:node.metadata.subtitleTrack});
            return;
        }
        // Old releases did not save subtitle tracks. Never burn over an already subtitled picture when its original is known.
        const parent = nodesRef.current.find(item=>item.type===CanvasNodeType.Video && item.metadata?.subtitleTask?.resultNodeId===node.id)
            || (/字幕/.test(node.title) ? connectionsRef.current.filter(c=>c.toNodeId===node.id).map(c=>nodesRef.current.find(item=>item.id===c.fromNodeId && item.type===CanvasNodeType.Video && !item.metadata?.subtitleTrack)).find(Boolean) : undefined);
        if(parent){message.info("旧版视频未保存可编辑字幕轨，已选用关联原片，重新生成一次后即可校对文字。");}
        setSubtitleDialog((prev) => ({ ...prev, open: true, node:parent||node, ratio: "keep", running: false, mode: "burn", targetLanguage: "简体中文", source: "audio", keepSrt: false }));
    }, [message]);

    const addSubtitleToVideo = useCallback(
        async (node: CanvasNodeData, ratio: SubtitleRatio, style: SubtitleStyleKey, mode: SubtitleMode, targetLanguage: string, subtitleSource: "auto" | "audio", languages: string, keepSrt: boolean, pace: "short" | "whole", bilingual: boolean, secondaryLanguage: string, rawAppearance?: Partial<SubtitleAppearance>) => {
            const source = node.metadata?.content;
            if (!source) {
                message.warning("这个节点还没有视频");
                return;
            }
            if (runningSubtitleNodes.current.has(node.id)) {
                message.warning("这个视频正在处理字幕，请等待完成");
                return;
            }
            runningSubtitleNodes.current.add(node.id);
            const projectAtStart = loadedProjectIdRef.current;
            const updateTask = (task: NonNullable<CanvasNodeData["metadata"]>["subtitleTask"]) => {
                if (loadedProjectIdRef.current !== projectAtStart) return;
                setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, subtitleTask: task } } : item));
            };
            const appearance = normalizeSubtitleAppearance({...rawAppearance,style});
            const progressKey = `subtitle-${node.id}`;
            const stageMessage = (content: string) => {
                updateTask({ status: "running", stage: content });
                return message.open({ key: progressKey, type: "loading", content, duration: 0 });
            };
            const hide = stageMessage("正在按对白逐段自动检测语种并识别…");
            let stage = "语音识别";
            let originalCues: SubtitleCue[] | undefined;
            let translatedCues: SubtitleCue[] | undefined;
            let originalSaved = false;
            let translatedSaved = false;
            const addSrtNode = (cues: SubtitleCue[], title: string, y: number) => {
                const srt = formatSubtitleSrt(cues);
                if (loadedProjectIdRef.current !== projectAtStart) return srt;
                const created = createCanvasNode(CanvasNodeType.Text, { x: node.position.x + node.width + 300, y }, { content: srt, status: NODE_STATUS_SUCCESS, fontSize: 14 });
                setNodes((prev) => [...prev, placeGeneratedResult(prev, { ...created, title, width: 360, height: 300 }, node.id, connectionsRef.current)]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: created.id }]);
                return srt;
            };
            try {
                const blob = await readStoredBlob(node.metadata?.storageKey, source);
                if (!blob) throw new Error("源视频读不出来（可能已被清理）");
                const extracted = await extractLocalSubtitles(blob, subtitleSource, languages);
                originalCues = extracted.cues;
                const named: Record<string, string> = { zh: "中文", ko: "韩语", fr: "法语", ja: "日语", en: "英语" };
                if (extracted.languages?.length) message.info("已检测到：" + extracted.languages.map((lang) => named[lang] || lang).join("、"));
                const originalSrt = keepSrt || mode === "original" || mode === "translate" ? addSrtNode(extracted.cues, "字幕 · 原文 SRT", node.position.y + 150) : formatSubtitleSrt(extracted.cues);
                originalSaved = keepSrt || mode === "original" || mode === "translate";
                if (mode === "original") {
                    saveAs(new Blob([originalSrt], { type: "application/x-subrip;charset=utf-8" }), "原文字幕.srt");
                    updateTask({ status: "success", stage: "已提取原文字幕" });
                    message.success("已提取原文字幕并保存 SRT");
                    return;
                }
                let cues = extracted.cues;
                if (mode !== "originalBurn") {
                    stage = "字幕翻译";
                    stageMessage("已识别对白，正在翻译字幕…");
                    let textConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
                    if (!isAiConfigReady(textConfig, textConfig.model)) {
                        const available = selectableModelsByCapability(effectiveConfig, "text").find((model) => isAiConfigReady(effectiveConfig, model));
                        if (!available) throw new Error("原文字幕已提取；请在模型设置中配置文本模型，再翻译字幕。");
                        textConfig = { ...textConfig, model: available };
                    }
                    const onProgress = (done: number, total: number) => stageMessage(`正在翻译字幕 ${done}/${total}…`);
                    cues = bilingual ? await translateBilingualSubtitleCues(textConfig, extracted.cues, targetLanguage.trim() || "简体中文", secondaryLanguage, pace, onProgress, appearance) : await translateSubtitleCues(textConfig, extracted.cues, targetLanguage.trim() || "简体中文", onProgress);
                    translatedCues = cues;
                    if (mode === "translate" || keepSrt) {
                        const translatedSrt = addSrtNode(cues, "字幕 · 翻译 SRT", node.position.y + 490);
                        translatedSaved = true;
                        saveAs(new Blob([translatedSrt], { type: "application/x-subrip;charset=utf-8" }), "翻译字幕.srt");
                    }
                    if (mode === "translate") {
                        updateTask({ status: "success", stage: "原文和翻译字幕已生成" });
                        message.success("原文和翻译字幕已生成，SRT 已下载");
                        return;
                    }
                }
                stage = "视频字幕烧录";
                stageMessage("字幕已准备好，正在压制到新视频…");
                const sourceKey = node.metadata?.storageKey || `video:${nanoid()}`;
                if (!(await getMediaBlob(sourceKey))) await setMediaBlob(sourceKey,blob);
                const track:EditableSubtitleTrack={source:{nodeId:node.id,storageKey:sourceKey,width:node.metadata?.naturalWidth,height:node.metadata?.naturalHeight,durationMs:node.metadata?.durationMs},cues:prepareEditableSubtitleCues(cues,pace,appearance),appearance,ratio,targetLanguage:mode==="originalBurn"?"source":targetLanguage.trim()||"简体中文",...(mode==="burn"&&bilingual?{secondaryLanguage}: {})};
                const {output,width,height}=await renderEditableSubtitleTrack(blob,track);
                const storageKey = `video:${nanoid()}`;
                const outputUrl=await setMediaBlob(storageKey, output);
                const cover = await captureVideoCover(output).catch(() => null);
                const coverFile = cover ? await uploadImage(cover).catch(() => null) : null;
                const created = createCanvasNode(
                    CanvasNodeType.Video,
                    { x: node.position.x + node.width + 790, y: node.position.y + node.height / 2 },
                    {
                        ...videoMetadata({
                            url: outputUrl,
                            storageKey,
                            width,height,
                            bytes: output.size,
                            mimeType: "video/mp4",
                            durationMs:track.source.durationMs,
                        }),
                        posterKey: coverFile?.storageKey,
                        subtitleTrack:track,
                    },
                );
                if (loadedProjectIdRef.current !== projectAtStart) {
                    saveAs(output, "字幕版.mp4");
                    message.success("字幕版已生成并下载（你已切换画布）");
                    return;
                }
                const title = mode === "burn" ? (bilingual ? "双语字幕版" : (targetLanguage.trim() || "简体中文") + "字幕版") : "原文字幕版";
                setNodes((prev) => [...prev, placeGeneratedResult(prev, fitVideoNode({ ...created, title }), node.id, connectionsRef.current)]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: created.id }]);
                updateTask({ status: "success", stage: "字幕已烧录到新视频", resultNodeId: created.id });
                message.success("字幕已烧录到新视频，原视频保留");
            } catch (error) {
                // 翻译或烧录失败也保留已识别的原文/译文，避免用户白等。
                if (originalCues && !originalSaved) addSrtNode(originalCues, "字幕 · 原文 SRT", node.position.y + 150);
                if (translatedCues && !translatedSaved) addSrtNode(translatedCues, "字幕 · 翻译 SRT", node.position.y + 490);
                const detail = error instanceof Error ? error.message : "未知错误";
                updateTask({ status: "error", stage, error: detail });
                message.error(`${stage}失败：${detail}`, 12);
            } finally {
                runningSubtitleNodes.current.delete(node.id);
                hide();
            }
        },
        [effectiveConfig, isAiConfigReady, message, setConnections, setNodes],
    );

    const saveSubtitleEdit=useCallback(async (nodeId:string,edited:EditableSubtitleCue[],copy=false):Promise<boolean>=>{
        const node=nodesRef.current.find(item=>item.id===nodeId && item.type===CanvasNodeType.Video);
        const originalTrack=node?.metadata?.subtitleTrack;
        if(!node||!originalTrack){message.error("此视频没有可编辑字幕轨，请从关联原片重新生成一次。");return false;}
        if(runningSubtitleNodes.current.has(nodeId)){message.warning("正在处理该视频，请稍等。");return false;}
        const projectAtStart=loadedProjectIdRef.current;
        const task=(subtitleTask:NonNullable<CanvasNodeData["metadata"]>["subtitleTask"])=>{if(loadedProjectIdRef.current===projectAtStart)setNodes(prev=>prev.map(item=>item.id===nodeId?{...item,metadata:{...item.metadata,subtitleTask}}:item));};
        runningSubtitleNodes.current.add(nodeId);
        const hide=message.loading("正在从原片重新烧录已校对的字幕…",0);
        task({status:"running",stage:"正在从原片重新烧录校对字幕"});
        try{
            const track:EditableSubtitleTrack={...originalTrack,cues:validateEditableSubtitleCues(edited)};
            const source=await getMediaBlob(track.source.storageKey);
            if(!source)throw new Error("无字幕的原始视频已不可用，请从原片重新生成字幕。");
            const {output,width,height}=await renderEditableSubtitleTrack(source,track);
            const storageKey=`video:${nanoid()}`;
            const url=await setMediaBlob(storageKey,output);
            const cover=await captureVideoCover(output).catch(()=>null);
            const poster=cover?await uploadImage(cover).catch(()=>null):null;
            if(loadedProjectIdRef.current!==projectAtStart){saveAs(output,"校对字幕版.mp4");message.success("已生成校对版并下载（已切换画布）");return true;}
            const metadata={...videoMetadata({url,storageKey,width,height,bytes:output.size,mimeType:"video/mp4",durationMs:track.source.durationMs}),posterKey:poster?.storageKey,subtitleTrack:track};
            if(copy){
                const created=fitVideoNode({...createCanvasNode(CanvasNodeType.Video,{x:node.position.x+node.width+120,y:node.position.y},{...metadata,subtitleTask:{status:"success",stage:"已校对并烧录"}}),title:node.title+" · 校对版"});
                setNodes(prev=>[...prev,placeGeneratedResult(prev,created,node.id,connectionsRef.current)]);
                const parent=nodesRef.current.some(item=>item.id===track.source.nodeId)?track.source.nodeId:node.id;
                setConnections(prev=>[...prev,{id:nanoid(),fromNodeId:parent,toNodeId:created.id}]);
                task({status:"success",stage:"校对版已生成",resultNodeId:created.id});
            }else{
                // Only replace the rendered asset after success; source storage, layout and other graph edges remain unchanged.
                setNodes(prev=>prev.map(item=>item.id===nodeId?{...item,metadata:{...item.metadata,...metadata,subtitleTask:{status:"success",stage:"字幕已校对并重新烧录",resultNodeId:item.id}}}:item));
            }
            message.success("字幕已校对并重新烧录，原片保留");return true;
        }catch(error){const detail=error instanceof Error?error.message:"未知错误";task({status:"error",stage:"校对字幕重新烧录",error:detail});message.error(detail,12);return false;}
        finally{runningSubtitleNodes.current.delete(nodeId);hide();}
    },[message,setNodes,setConnections]);

    useEffect(() => {
        subtitleNodeRef.current = async (request) => {
            const node = nodesRef.current.find((item) => item.id === request.sourceNodeId && item.type === CanvasNodeType.Video);
            if (!node) { message.error("没有找到要加字幕的原视频"); return; }
            if(request.edits){
                if(!node.metadata?.subtitleTrack){message.error("该视频没有可编辑字幕轨");return;}
                try{await saveSubtitleEdit(node.id,applySubtitleTextEdits(node.metadata.subtitleTrack.cues,request.edits),request.copy===true);}catch(error){message.error(error instanceof Error?error.message:"编辑字幕失败");}
                return;
            }
            if(node.metadata?.subtitleTrack){message.warning("该视频已有字幕轨，请编辑字幕而不是重复压制。");return;}
            const secondary = request.secondaryLanguage?.trim() || "";
            const appearance = normalizeSubtitleAppearance(request.appearance);
            await addSubtitleToVideo(node, "keep", appearance.style, "burn", request.targetLanguage?.trim() || "简体中文", "audio", request.languages ?? "zh,ko,fr,ja", request.keepSrt === true, request.pace === "whole" ? "whole" : "short", Boolean(secondary), secondary || "source", appearance);
        };
        return () => { subtitleNodeRef.current = null; };
    }, [addSubtitleToVideo, saveSubtitleEdit, message]);

    /** 音频/视频转文字：本地离线识别说话内容，生成一个文字节点连在右侧，方便拿来做脚本/配音稿/复用。 */
    const audioNodeToText = useCallback(async (node: CanvasNodeData) => {
        const source = node.metadata?.content;
        if (!source) {
            message.warning("这个节点还没有音频或视频");
            return;
        }
        const hide = message.loading("正在本地转写语音…", 0);
        try {
            warmLocalDictation();
            const response = await fetch(source);
            if (!response.ok) throw new Error("源文件读不出来（可能已被清理）");
            const blob = await response.blob();
            const result = await fetch("/local-asr", { method: "POST", headers: { "X-Canvas-Local": "1", "Content-Type": blob.type || "application/octet-stream" }, body: blob });
            if (!result.ok) {
                const detail = await result.json().catch(() => ({ error: "" }));
                throw new Error(detail.error || `识别失败（HTTP ${result.status}）`);
            }
            const data = await result.json() as { text?: string };
            const text = (data.text || "").trim();
            if (!text) {
                message.warning("没有识别到说话内容");
                return;
            }
            const created = createCanvasNode(
                CanvasNodeType.Text,
                { x: node.position.x + node.width + 120, y: node.position.y },
                { content: text, status: NODE_STATUS_SUCCESS, fontSize: 14 },
            );
            setNodes((prev) => [...prev, { ...created, title: `${node.title || "音频"} · 文字稿`, width: 360, height: 300 }]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: created.id }]);
            void navigator.clipboard?.writeText(text).catch(() => undefined);
            message.success("已识别并生成文字节点，内容也复制到了剪贴板");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "识别失败");
        } finally {
            hide();
        }
    }, [message, setConnections, setNodes]);

    /** 跨镜一致性：按从左到右两两比对结构/色调，弹出清单。离线计算，不花额度。 */
    const checkShotConsistency = useCallback(async () => {
        const picked = nodesRef.current
            .filter((node) => selectedNodeIds.has(node.id) && (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video) && node.metadata?.content)
            .sort((a, b) => a.position.x - b.position.x);
        if (picked.length < 2) {
            message.warning("至少选中两张图片或两段视频");
            return;
        }
        const titleOf = (node: CanvasNodeData, index: number) => node.title || `镜 ${index + 1}`;
        setConsistency({ open: true, loading: true, rows: picked.slice(1).map((node, index) => ({ id: node.id, left: { id: picked[index].id, title: titleOf(picked[index], index) }, right: { id: node.id, title: titleOf(node, index + 1) } })) });
        const sources: string[] = [];
        const signatures: Array<Awaited<ReturnType<typeof computeShotSignature>> | null> = [];
        for (const node of picked) {
            let url = "";
            if (node.type === CanvasNodeType.Video) {
                if (node.metadata?.posterKey) {
                    url = await resolveImageUrl(node.metadata.posterKey, "").catch(() => "");
                }
                if (!url) {
                    const videoBlob = await readStoredBlob(node.metadata?.storageKey, node.metadata?.content).catch(() => null);
                    const cover = videoBlob ? await captureVideoCover(videoBlob).catch(() => null) : null;
                    if (cover) url = URL.createObjectURL(cover);
                }
            } else {
                url = await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content || "").catch(() => "");
            }
            sources.push(url || "");
            signatures.push(url ? await computeShotSignature(url).catch(() => null) : null);
        }
        const rows: ConsistencyRow[] = picked.slice(1).map((node, index) => ({
            id: `${picked[index].id}-${node.id}`,
            left: { id: picked[index].id, title: titleOf(picked[index], index), thumb: sources[index] },
            right: { id: node.id, title: titleOf(node, index + 1), thumb: sources[index + 1] },
            comparison: signatures[index] && signatures[index + 1] ? compareShots(signatures[index]!, signatures[index + 1]!) : undefined,
        }));
        setConsistency({ open: true, loading: false, rows });
    }, [message, selectedNodeIds]);


    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(() => {
        const id = createProject(t("canvas.defaultTitle", { count: useCanvasStore.getState().projects.length + 1 }));
        navigate(`/canvas/${id}`);
    }, [createProject, navigate, t]);

    const deleteCurrentProject = useCallback(() => {
        const title = currentProject?.title || "当前画布";
        modal.confirm({
            title: `删除「${title}」？`,
            content: "删除后将无法恢复当前画布中的所有节点、图片与视频链接。",
            okText: "确认删除",
            cancelText: "取消",
            okButtonProps: { danger: true },
            onOk: () => {
                deleteProjects([projectId]);
                cleanupAssetImages();
                navigate("/canvas");
            },
        });
    }, [cleanupAssetImages, currentProject?.title, deleteProjects, modal, navigate, projectId]);

    const exportCurrentProject = useCallback(async () => {
        const project = useCanvasStore.getState().projects.find((item) => item.id === projectId);
        if (!project) return message.error(t("canvas.projectPage.notFound"));
        const hide = message.loading(t("canvas.projectPage.exporting"), 0);
        try {
            await exportCanvasProjects([project], project.title || t("canvas.title"));
            message.success(t("canvas.projectPage.exported"));
        } catch (error) {
            console.error(error);
            message.error(t("canvas.sidePanel.exportFailed"));
        } finally {
            hide();
        }
    }, [message, projectId, t]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    // Selection-only logic shared by the bubbling drag entry point and outer capture handler.
    // Returns the single target ID after the click, or null for multi-selection or deselection, to sync the toolbar.
    const selectNodeByEvent = useCallback((event: Pick<ReactMouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, nodeId: string) => {
        const nextSelected = new Set(selectedNodeIdsRef.current);
        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) nextSelected.delete(nodeId);
            else nextSelected.add(nodeId);
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }
        setSelectedNodeIds(nextSelected);
        const soloId = nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null;
        setToolbarNodeId(soloId);
        return { nextSelected, soloId };
    }, []);

    // Capture-phase selection lets any inner element, including textarea or iframe, select the node and show its toolbar.
    // It only selects; body onMouseDown still starts dragging, so text selection inside editors does not drag the node.
    // Cache the capture result for the following bubbling drag handler to avoid applying shift-selection twice.
    const pendingSelectionRef = useRef<Set<string> | null>(null);
    /** 整理前的位置快照，用于消息里的「撤销」 */
    const organizeUndoRef = useRef<Map<string, Pick<CanvasNodeData, "position" | "width" | "height">> | null>(null);
    const multiSelectHinted = useRef(false);
    const handleNodeSelectCapture = useCallback(
        (event: ReactMouseEvent, nodeId: string) => {
            if (event.button !== 0) return;
            setContextMenu(null);
            setHoveredNodeId(null);
            setSelectedConnectionId(null);
            const { nextSelected } = selectNodeByEvent(event, nodeId);
            pendingSelectionRef.current = nextSelected;
            // 多选这件事没有可见入口，第一次选中第二个节点时提示一次，之后不再打扰
            if ((event.ctrlKey || event.metaKey || event.shiftKey) && nextSelected.size > 1) {
                // 多选时把焦点从节点内的输入框/正文里挪开，否则按 Delete 会去删文字而不是删节点
                const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
                if (active && active.closest("[contenteditable='true'],input,textarea")) active.blur();
            }
            if ((event.ctrlKey || event.metaKey || event.shiftKey) && nextSelected.size > 1 && !multiSelectHinted.current) {
                multiSelectHinted.current = true;
                message.info("已多选：按住 Ctrl / ⌘ 继续点可以加选，按 Delete 删除全部选中");
            }
        },
        [message, selectNodeByEvent],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        // Capture already selected the node; this only starts dragging, with a fallback selection if capture did not run.
        const currentNodes = nodesRef.current;
        const nextSelected = pendingSelectionRef.current ?? selectNodeByEvent(event, nodeId).nextSelected;
        pendingSelectionRef.current = null;
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        const initialSelectedNodes = new Map(currentNodes.filter((node) => dragIds.has(node.id)).map((node): [string, { x: number; y: number }] => [node.id, { x: node.position.x, y: node.position.y }]));
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes,
            movedIds: new Set(initialSelectedNodes.keys()),
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) return;

        const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.size === 1;
        const clickedNodeId = dragRef.current.initialSelectedNodes.keys().next().value;
        const currentViewport = viewportRef.current;
        const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
        const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
        const initialPositions = dragRef.current.initialSelectedNodes;
        const movedIds = dragRef.current.movedIds;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        setDragPreview(null);
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            setNodes((prev) => {
                const moved = prev.map((node) => {
                    const initial = initialPositions.get(node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    if (node.metadata?.groupId === groupId) return node;
                    return { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.initialSelectedNodes = new Map();
        dragRef.current.movedIds = new Set();
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            const clickedDefinition = clickedNode ? getNodeDefinition(clickedNode.type) : undefined;
            if (clickedDefinition?.hidePanel) {
                // Clicking a display-only plugin node selects it without opening a lower panel.
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else if (clickedNode?.type !== CanvasNodeType.Group) {
                setDialogNodeId(clickedNodeId);
                if (useConfigStore.getState().config.autoFocusOnSelect) {
                    // Wait for the generation panel to render so centering accounts for it.
                    requestAnimationFrame(() => focusNodeRef.current(clickedNodeId));
                }
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                const movedIds = dragRef.current.movedIds;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                // Drop-target detection and node updates both run once per frame; mousemove can fire far more often than the display refreshes.
                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    setDragPreview({ initialPositions, movedIds, dx, dy });
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(previous => previous.size === nextSelected.size && [...nextSelected].every(id => previous.has(id)) ? previous : nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    /** 把拖进来 / 选中的图片存进角色库。和「保存选中人物」走同一套存储，刷新后还在。 */
    const importCharacterImages = async (files: FileList | File[] | null) => {
        const list = Array.from(files || []).filter((file) => file.type.startsWith("image/"));
        if (!list.length) {
            message.warning("只能拖入图片文件（png / jpg / webp）");
            return;
        }
        const note = characterDescription.trim();
        let added = 0;
        for (const [index, file] of list.entries()) {
            try {
                const stored = await uploadImage(file);
                const base = characterName.trim() || file.name.replace(/\.[^.]+$/, "") || "角色";
                addAsset({
                    kind: "image",
                    title: list.length > 1 ? `${base} ${index + 1}` : base,
                    coverUrl: stored.url,
                    tags: ["角色"],
                    source: "拖入",
                    note,
                    data: {
                        dataUrl: stored.url,
                        storageKey: stored.storageKey,
                        width: stored.width,
                        height: stored.height,
                        bytes: stored.bytes,
                        mimeType: stored.mimeType,
                    },
                    metadata: { role: "character", description: note },
                });
                added += 1;
            } catch {
                message.error(`「${file.name}」读取失败，换一张试试`);
            }
        }
        if (added) message.success(`已加入角色库：${added} 张`);
    };

    const createImageFileNode = useCallback(async (file: File, position: Position) => {
        const image = await uploadImage(file);
        const size = fitNodeSize(image.width, image.height);
        const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const newNode: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: file.name,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: imageMetadata(image),
        };

        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createVideoFileNode = useCallback(async (file: File, position: Position) => {
        const video = await uploadMediaFile(file, "video");
        const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
        const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Video,
                title: file.name,
                position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
                width: size.width,
                height: size.height,
                metadata: videoMetadata(video),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    /**
     * Flow Music 导入：每首歌按网格排布建成一个音频节点。
     * 一次可能进来好几首，所以从画布中心开始横向铺开、换行往下。
     */
    const importFlowMusicSongs = useCallback(
        async (songs: Array<{ title: string; blob: Blob }>) => {
            const center = getCanvasCenter();
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
            const gap = 24;
            const perRow = Math.max(1, Math.ceil(Math.sqrt(songs.length)));
            const startX = center.x - ((perRow - 1) * (spec.width + gap)) / 2;
            const rows = Math.ceil(songs.length / perRow);
            const startY = center.y - ((rows - 1) * (spec.height + gap)) / 2;
            const created: CanvasNodeData[] = [];
            for (let index = 0; index < songs.length; index += 1) {
                const song = songs[index];
                try {
                    const file = new File([song.blob], `${song.title || "flow-music"}.mp3`, { type: song.blob.type || "audio/mpeg" });
                    const audio = await uploadMediaFile(file, "audio");
                    const row = Math.floor(index / perRow);
                    const column = index % perRow;
                    created.push({
                        ...createCanvasNode(CanvasNodeType.Audio, { x: startX + column * (spec.width + gap), y: startY + row * (spec.height + gap) }, audioMetadata(audio)),
                        title: song.title || file.name,
                    });
                } catch (error) {
                    console.error("Flow Music 歌曲写入失败", error);
                }
            }
            if (!created.length) return;
            setNodes((prev) => [...prev, ...created]);
            setSelectedNodeIds(new Set(created.map((node) => node.id)));
            setSelectedConnectionId(null);
        },
        [getCanvasCenter, setNodes],
    );

    const createAudioFileNode = useCallback(async (file: File, position: Position) => {
        const audio = await uploadMediaFile(file, "audio");
        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
        const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        setNodes((prev) => [
            ...prev,
            {
                id,
                type: CanvasNodeType.Audio,
                title: file.name,
                position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                width: spec.width,
                height: spec.height,
                metadata: audioMetadata(audio),
            },
        ]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
    }, []);

    const createTextNodeFromClipboard = useCallback(
        (text: string) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || t("canvas.projectPage.clipboardText"),
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter, t],
    );

    const pasteSystemClipboard = useCallback(async () => {
        if (!navigator.clipboard) return;

        const items = await navigator.clipboard.read();
        const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
        if (imageItem) {
            const imageType = imageItem.types.find((type) => type.startsWith("image/"));
            if (!imageType) return;
            const blob = await imageItem.getType(imageType);
            const file = new File([blob], "clipboard-image.png", { type: imageType });
            void createImageFileNode(file, getCanvasCenter());
            message.success(t("canvas.projectPage.clipboardImageAdded"));
            return;
        }

        const text = await navigator.clipboard.readText();
        if (createTextNodeFromClipboard(text)) message.success(t("canvas.projectPage.clipboardTextAdded"));
    }, [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message, t]);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || target?.closest("[contenteditable='true'],[data-canvas-no-zoom],[data-canvas-shortcuts-ignore]")) return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (isModifierShortcut && key === "c" && window.getSelection()?.toString()) return;

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                if (event.shiftKey) {
                    if (canUngroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                        event.preventDefault();
                        ungroupSelection();
                    }
                    return;
                }
                if (canGroupSelectedNodes(selectedNodeIdsRef.current, nodesRef.current)) {
                    event.preventDefault();
                    groupSelection();
                }
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, deleteConnection, deleteNodes, groupSelection, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas, ungroupSelection]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const handleNodeResizeStart = useCallback(() => {
        setIsNodeResizing(true);
    }, []);
    const handleNodeResizeEnd = useCallback(() => setIsNodeResizing(false), []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || node.type !== CanvasNodeType.Image) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) =>
            prev.map((node) =>
                node.id === nodeId
                    ? { ...node, metadata: { ...node.metadata, content, texts: node.metadata?.texts?.map((text) => (text.id === node.metadata?.primaryTextId ? { ...text, content } : text)) } }
                    : node,
            ),
        );
    }, []);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        setExpandedBatchNodeIds((current) => {
            const next = new Set(current);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
        });
    }, []);

    const setBatchPrimary = useCallback((nodeId: string, itemId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                if (node.type === CanvasNodeType.Text) {
                    const text = node.metadata?.texts?.find((item) => item.id === itemId);
                    return text?.content ? { ...node, metadata: { ...node.metadata, content: text.content, primaryTextId: text.id } } : node;
                }
                const image = node.metadata?.images?.find((item) => item.id === itemId);
                if (!image?.content) return node;
                const edge = Math.max(node.width, node.height);
                const size = node.metadata?.freeResize ? { width: node.width, height: node.height } : fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
                return {
                    ...node,
                    position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 },
                    ...size,
                    metadata: {
                        ...node.metadata,
                        content: image.content,
                        storageKey: image.storageKey,
                        naturalWidth: image.naturalWidth,
                        naturalHeight: image.naturalHeight,
                        bytes: image.bytes,
                        mimeType: image.mimeType,
                        primaryImageId: image.id,
                    },
                };
            }),
        );
    }, []);

    const duplicateBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        const id = nanoid();
        const edge = Math.max(node.width, node.height);
        const size = fitNodeSize(image.naturalWidth, image.naturalHeight, edge, edge);
        const copy: CanvasNodeData = {
            id,
            type: CanvasNodeType.Image,
            title: node.title,
            position: { x: node.position.x + node.width * 2 + 96, y: node.position.y + node.height / 2 - size.height / 2 },
            ...size,
            metadata: {
                content: image.content,
                storageKey: image.storageKey,
                naturalWidth: image.naturalWidth,
                naturalHeight: image.naturalHeight,
                bytes: image.bytes,
                mimeType: image.mimeType,
                status: NODE_STATUS_SUCCESS,
                prompt: node.metadata?.prompt,
                generationType: node.metadata?.generationType,
                model: node.metadata?.model,
                size: node.metadata?.size,
                quality: node.metadata?.quality,
                background: node.metadata?.background,
                references: node.metadata?.references,
            },
        };
        setNodes((prev) => [...prev, copy]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt } } : node)));
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const downloadNodeImage = useCallback((node: CanvasNodeData) => {
        if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content) return;
        saveAs(node.metadata.content, `canvas-${node.type}-${node.id}.${node.type === CanvasNodeType.Video ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(node.metadata.mimeType) : imageExtension(node.metadata.content)}`);
    }, []);

    const downloadBatchImage = useCallback((node: CanvasNodeData, imageId: string) => {
        const image = node.metadata?.images?.find((item) => item.id === imageId);
        if (!image?.content) return;
        saveAs(image.content, `canvas-image-${node.id}-${image.id}.${imageExtension(image.content)}`);
    }, []);

    const captureVideoNodeFrame = useCallback(
        async (nodeId: string, position: VideoFramePosition) => {
            setContextMenu(null);
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const video = Array.from(containerRef.current!.querySelectorAll<HTMLVideoElement>("video[data-canvas-video]")).find((item) => item.dataset.canvasVideo === nodeId);
            if (node?.type !== CanvasNodeType.Video || (!node.metadata?.content && !node.metadata?.storageKey) || !video) return message.error(t("canvas.videoFrames.failed"));
            let tempUrl = "";
            try {
                const stored = await readStoredBlob(node.metadata?.storageKey, node.metadata?.content);
                if (stored) tempUrl = URL.createObjectURL(stored);
                const playable = tempUrl || node.metadata?.content || "";
                const image = await uploadImage(await captureVideoFrame(playable, position, video.currentTime));
                const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const x = node.position.x + node.width + 96;
                let y = node.position.y + node.height / 2 - size.height / 2;
                while (nodesRef.current.some((item) => item.id !== node.id && item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 24;
                const child: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Image,
                    title: t(`canvas.videoFrames.${position}Title`, { name: node.title || t("assets.kinds.video") }),
                    position: { x, y },
                    ...size,
                    metadata: imageMetadata(image),
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                setDialogNodeId(id);
                message.success(t("canvas.videoFrames.captured"));
            } catch {
                message.error(t("canvas.videoFrames.failed"));
            } finally {
                if (tempUrl) URL.revokeObjectURL(tempUrl);
            }
        },
        [message, t],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error(t("canvas.projectPage.noTextToSave"));
                addAsset({ kind: "text", title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasText"), coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", nodeId: node.id } });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error(t("canvas.projectPage.noVideoToSave"));
                addAsset({
                    kind: "video",
                    title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasVideo"),
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success(t("common.addedToAssets"));
                return;
            }
            if (!node.metadata?.content) return message.error(t("canvas.projectPage.noImageToSave"));
            const dataUrl = node.metadata.storageKey ? "" : node.metadata.content;
            addAsset({
                kind: "image",
                title: node.metadata?.prompt?.slice(0, 24) || t("canvas.projectPage.canvasImage"),
                coverUrl: node.metadata.content,
                tags: [],
                source: "Canvas",
                data: {
                    dataUrl,
                    storageKey: node.metadata.storageKey,
                    width: node.metadata.naturalWidth || node.width,
                    height: node.metadata.naturalHeight || node.height,
                    bytes: node.metadata.bytes || getDataUrlByteSize(dataUrl),
                    mimeType: node.metadata.mimeType || "image/png",
                },
                metadata: { source: "canvas", nodeId: node.id, prompt: node.metadata?.prompt },
            });
            message.success(t("common.addedToAssets"));
        },
        [addAsset, message, t],
    );

    /**
     * 视频反推：直接反推这个视频本身，不往画布上塞关键帧图片。
     *
     * 文本模型看不了视频，所以抽 4 帧拼图只在内存里做一次，作为一次带图的问答请求发出去，
     * 结果直接流式写进一个新的文本节点。画布上只多一个文本节点，不会多出一堆帧图。
     */
    const createVideoReversePromptNodes = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Video || !node.metadata?.content) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const gap = 96;
            const textNode: CanvasNodeData = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: node.position.y + node.height / 2 },
                    { content: "", prompt: "", status: NODE_STATUS_LOADING, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };
            setNodes((prev) => [...prev, textNode]);
            // 把线也连上：让人一眼看出这个提示词是从这条视频反推出来的，而不是凭空冒出来的一坨文字
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: textNode.id }]);
            setSelectedNodeIds(new Set([textNode.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            const writeNode = (patch: Partial<CanvasNodeData["metadata"]>) => {
                setNodes((prev) => prev.map((item) => (item.id === textNode.id ? { ...item, metadata: { ...item.metadata, ...patch } } : item)));
            };

            const generationConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
            if (!generationConfig.model) {
                writeNode({ status: NODE_STATUS_ERROR, errorDetails: "还没配置看图/文本模型：请先在右上角「配置」里选择一个支持视觉的模型（如 Muse Spark / Gemini / GPT-4o）", content: "" });
                return;
            }
            // 先通过 IndexedDB/原地址拿到稳定 Blob，避免页面刷新后旧 blob: 链接失效导致抽帧或读取失败
            const storedVideoBlob = await readStoredBlob(node.metadata?.storageKey, node.metadata?.content);
            const tempVideoUrl = storedVideoBlob ? URL.createObjectURL(storedVideoBlob) : "";
            const playableUrl = tempVideoUrl || node.metadata.content;

            try {
                // 优先把视频本身交给模型（Gemini 等支持视频输入），模型不支持或失败时自动退回 6 帧拼图
                const configState = useConfigStore.getState().config;
                const channelId = (generationConfig.model || "").split("::")[0];
                const channel = configState.channels.find((item) => item.id === channelId);
                const canSendVideo = channel ? /gemini|generativelanguage/i.test(`${channel.baseUrl} ${channel.apiFormat || ""}`) : false;
                const videoDataUrl = canSendVideo ? await fetchAsDataUrl(playableUrl).catch(() => null) : null;
                let grid = videoDataUrl ? null : await captureVideoGrid(playableUrl).catch(() => null);
                if (!videoDataUrl && !grid) {
                    writeNode({ status: NODE_STATUS_ERROR, errorDetails: "抽帧失败：视频可能还没生成完，或浏览器不允许读取本地视频画面", content: "" });
                    return;
                }

                const buildMessages = (withVideo: boolean, currentGrid: typeof grid) => [
                    {
                        role: "user" as const,
                        content: withVideo && videoDataUrl
                            ? ([
                                  {
                                      type: "text" as const,
                                      text: `${t("canvas.projectPage.reverseVideoPreset")}\n\n（这就是那条视频本身，请直接看它来反推。）`,
                                  },
                                  { type: "video_url" as const, video_url: { url: videoDataUrl } },
                              ])
                            : ([
                                  {
                                      type: "text" as const,
                                      text: `${t("canvas.projectPage.reverseVideoPreset")}\n\n（本视频时长 ${currentGrid?.duration ?? 0} 秒，上面这张图是同一视频按时间顺序抽取的 ${currentGrid?.frameCount ?? 0} 帧，各帧时间点：${(currentGrid?.timestamps ?? []).map((item) => `${item}s`).join(" / ")}。请把它当成这一条视频来反推，不要当成一张图片去描述。）`,
                                  },
                                  { type: "image_url" as const, image_url: { url: currentGrid?.dataUrl ?? "" } },
                              ]),
                    },
                ];

                let streamed = "";
                try {
                    try {
                        await requestImageQuestion(generationConfig, buildMessages(Boolean(videoDataUrl), grid), (delta) => {
                            streamed += delta;
                            writeNode({ content: streamed, status: NODE_STATUS_LOADING });
                        });
                    } catch (error) {
                        // 视频直传失败（渠道不支持 / 文件太大 / 上游拒绝）→ 立刻补抽 6 帧拼图重试
                        if (!videoDataUrl) throw error;
                        if (!grid) grid = await captureVideoGrid(playableUrl).catch(() => null);
                        if (!grid) throw error;
                        streamed = "";
                        writeNode({ content: "", status: NODE_STATUS_LOADING });
                        await requestImageQuestion(generationConfig, buildMessages(false, grid), (delta) => {
                            streamed += delta;
                            writeNode({ content: streamed, status: NODE_STATUS_LOADING });
                        });
                    }
                    writeNode({ content: streamed.trim(), status: NODE_STATUS_SUCCESS, errorDetails: undefined });
                } catch (error) {
                    const detail = error instanceof Error ? error.message : "反推失败";
                    writeNode({ content: streamed, status: NODE_STATUS_ERROR, errorDetails: detail });
                    message.error(detail);
                }
            } finally {
                if (tempVideoUrl) URL.revokeObjectURL(tempVideoUrl);
            }
        },
        [effectiveConfig, message, setNodes, setSelectedNodeIds, setSelectedConnectionId, setContextMenu, t],
    );

    const createImageReversePromptNodes = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type !== CanvasNodeType.Image || (!node.metadata?.content && !node.metadata?.storageKey)) {
                message.warning(t("canvas.projectPage.emptyReverse"));
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const centerY = node.position.y + node.height / 2;
            const textNode: CanvasNodeData = {
                ...createCanvasNode(
                    CanvasNodeType.Text,
                    { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY },
                    { content: "", prompt: "", status: NODE_STATUS_LOADING, fontSize: 14 },
                ),
                title: t("canvas.projectPage.reverseTitle"),
            };

            setNodes((prev) => [...prev, textNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: textNode.id }]);
            setSelectedNodeIds(new Set([textNode.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);

            const writeNode = (patch: Partial<CanvasNodeData["metadata"]>) => {
                setNodes((prev) => prev.map((item) => (item.id === textNode.id ? { ...item, metadata: { ...item.metadata, ...patch } } : item)));
            };

            const generationConfig = buildGenerationConfig(effectiveConfig, undefined, "text");
            if (!generationConfig.model) {
                writeNode({ status: NODE_STATUS_ERROR, errorDetails: "还没配置看图/文本模型：请先在右上角「配置」里选择一个支持视觉的模型（如 Muse Spark / Gemini / GPT-4o）", content: "" });
                return;
            }

            let streamed = "";
            try {
                const blob = await readStoredBlob(node.metadata?.storageKey, node.metadata?.content);
                if (!blob) throw new Error("这张图片读不出来，请刷新页面或重新上传后再试");
                const imageDataUrl = await blobToRenderDataUrl(blob, 1440);
                await requestImageQuestion(
                    generationConfig,
                    [
                        {
                            role: "user",
                            content: [
                                { type: "text", text: t("canvas.projectPage.reversePreset") },
                                { type: "image_url", image_url: { url: imageDataUrl } },
                            ],
                        },
                    ],
                    (delta) => {
                        streamed += delta;
                        writeNode({ content: streamed, status: NODE_STATUS_LOADING });
                    },
                );
                writeNode({ content: streamed.trim(), status: NODE_STATUS_SUCCESS, errorDetails: undefined });
            } catch (error) {
                const detail = error instanceof Error ? error.message : "图片反推失败";
                writeNode({ content: streamed, status: NODE_STATUS_ERROR, errorDetails: detail });
                message.error(detail);
            }
        },
        [effectiveConfig, message, setNodes, setConnections, setSelectedNodeIds, setSelectedConnectionId, setContextMenu, t],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content && !node.metadata?.storageKey) return;
        try {
            const src = (await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content || "")) || node.metadata?.content || "";
            if (!src) throw new Error("图片读取失败");
            const cropped = await cropDataUrl(src, crop);
            const image = await uploadImage(cropped);
            const width = Math.min(node.width, Math.max(220, image.width));
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "Cropped Image",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width,
                height: width * (image.height / image.width),
                metadata: {
                    ...imageMetadata(image),
                    prompt: node.metadata?.prompt,
                },
            };
            setNodes((prev) => [...prev, child]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            setCropNodeId(null);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "裁剪图片失败");
        }
    }, [message]);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content && !node.metadata?.storageKey) return;
            setSplitNodeId(null);
            try {
                const src = (await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content || "")) || node.metadata?.content || "";
                if (!src) throw new Error("图片读取失败");
                const pieces = await splitDataUrl(src, params);
                const gap = 16;
                const uploaded = await Promise.all(pieces.map(async (piece) => ({ piece, image: await uploadImage(piece.dataUrl) })));
                // 按每块的真实像素比例换算尺寸：自定义分割线不是等分时，等分计算会让子节点重叠或留缝。
                const columnWidths = Array.from({ length: params.columns }, (_, column) => uploaded.find((item) => item.piece.column === column)?.image.width || 1);
                const rowHeights = Array.from({ length: params.rows }, (_, row) => uploaded.find((item) => item.piece.row === row)?.image.height || 1);
                const scale = node.width / Math.max(1, columnWidths.reduce((sum, width) => sum + width, 0));
                const columnOffsets = columnWidths.map((_, column) => columnWidths.slice(0, column).reduce((sum, width) => sum + width, 0) * scale + column * gap);
                const rowOffsets = rowHeights.map((_, row) => rowHeights.slice(0, row).reduce((sum, height) => sum + height, 0) * scale + row * gap);
                const startX = node.position.x + node.width + 96;
                const startY = node.position.y;
                const childNodes = uploaded.map(({ piece, image }) => ({
                    id: nanoid(),
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.splitTitle", { name: node.title || t("assets.kinds.image"), row: piece.row + 1, column: piece.column + 1 }),
                    position: { x: startX + columnOffsets[piece.column], y: startY + rowOffsets[piece.row] },
                    width: columnWidths[piece.column] * scale,
                    height: rowHeights[piece.row] * scale,
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                }) satisfies CanvasNodeData);
                setNodes((prev) => [...prev, ...childNodes]);
                setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
                setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);
                message.success(t("canvas.projectPage.splitSuccess", { count: childNodes.length }));
            } catch (error) {
                message.error(error instanceof Error ? error.message : "切分图片失败");
            }
        },
        [message, t],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1", size: node.metadata?.size || "auto" };
            if (payload.generate && !isAiConfigReady(generationConfig, generationConfig.model)) {
                message.warning(t("canvas.projectPage.aiConfigMissing"));
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = t("canvas.projectPage.maskPrompt", { source: imageReferenceLabel(0), mask: imageReferenceLabel(1), prompt: userPrompt });
            setMaskEditNodeId(null);
            const maskImage = await uploadImage(payload.maskDataUrl);
            const maskNodeId = nanoid();
            const childId = nanoid();
            const source = { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey };
            const maskSource = { id: maskNodeId, name: "mask.png", type: maskImage.mimeType || "image/png", dataUrl: maskImage.url, storageKey: maskImage.storageKey };
            const references = [source, maskSource];
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, references);
            const childMetadata = payload.generate ? { prompt, status: NODE_STATUS_LOADING, ...generationMetadata } : { prompt };
            setNodes((prev) => [
                ...prev,
                {
                    id: maskNodeId,
                    type: CanvasNodeType.Image,
                    title: t("canvas.projectPage.maskNodeTitle"),
                    position: { x: node.position.x, y: node.position.y + node.height + 96 },
                    width: node.width,
                    height: node.height,
                    metadata: imageMetadata(maskImage),
                },
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: userPrompt.slice(0, 32) || t("canvas.projectPage.maskResult"),
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: node.width,
                    height: node.height,
                    metadata: childMetadata,
                },
            ]);
            setConnections((prev) => [
                ...prev,
                { id: nanoid(), fromNodeId: node.id, toNodeId: childId },
                { id: nanoid(), fromNodeId: maskNodeId, toNodeId: childId },
            ]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            if (!payload.generate) return;
            setRunningNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(generationConfig, prompt, references, { signal: controller.signal }).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                const size = fitNodeSize(uploaded.width, uploaded.height, node.width, node.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.maskFailed");
                message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );

    const upscaleImageNode = useCallback(async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
        if (!node.metadata?.content && !node.metadata?.storageKey) return;
        setUpscaleNodeId(null);
        try {
            const src = (await resolveImageUrl(node.metadata?.storageKey, node.metadata?.content || "")) || node.metadata?.content || "";
            if (!src) throw new Error("图片读取失败");
            const upscaled = await upscaleDataUrl(src, params);
            const image = await uploadImage(upscaled);
            const size = fitNodeSize(image.width, image.height);
            const childId = nanoid();
            const child: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: "Upscaled Image",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: size.width,
                height: size.height,
                metadata: {
                    ...imageMetadata(image),
                    prompt: node.metadata?.prompt,
                },
            };
            setNodes((prev) => [...prev, child]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "图片放大失败");
        }
    }, [message]);

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildGenerationConfig(effectiveConfig, node, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                message.warning(t("canvas.projectPage.aiConfigMissing"));
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [
                { id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey },
            ]);
            setAngleNodeId(null);
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            const controller = startGenerationRequest(childId, node.id, childId);
            try {
                const image = await requestEdit(
                    generationConfig,
                    prompt,
                    [{ id: node.id, name: `${node.title || node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }],
                    { signal: controller.signal },
                ).then((items) => items[0]);
                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                const size = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, width: size.width, height: size.height, metadata: { ...item.metadata, ...imageMetadata(uploaded), prompt, ...generationMetadata } } : item)));
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                finishGenerationRequest(childId, controller);
                setRunningNodeId(null);
            }
        },
        [effectiveConfig, finishGenerationRequest, openConfigDialog, startGenerationRequest, t],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files || []).filter(
                (f) => f.type.startsWith("image/") || f.type.startsWith("video/") || isAudioFile(f),
            );
            if (!files.length) {
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            const target = uploadTargetRef.current;
            const basePosition =
                target?.position ||
                screenToCanvas(
                    (containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2,
                    (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2,
                );
            const STAGGER = 40; // Offset between multiple imported files.

            // When replacing a target node, use the first file as the replacement and create the rest nearby.
            if (target?.nodeId) {
                const [first, ...rest] = files;

                // Replace the target node with the first file.
                if (isAudioFile(first)) {
                    const audio = await uploadMediaFile(first, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Audio,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                      width: spec.width,
                                      height: spec.height,
                                      metadata: { ...node.metadata, ...audioMetadata(audio), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else if (first.type.startsWith("video/")) {
                    const video = await uploadMediaFile(first, "video");
                    const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Video,
                                      title: first.name,
                                      position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                      width: nextSize.width,
                                      height: nextSize.height,
                                      metadata: { ...node.metadata, ...videoMetadata(video), errorDetails: undefined },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                } else {
                    const image = await uploadImage(first);
                    const s = fitNodeSize(image.width, image.height);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === target.nodeId
                                ? {
                                      ...node,
                                      type: CanvasNodeType.Image,
                                      title: first.name,
                                      width: s.width,
                                      height: s.height,
                                      metadata: {
                                          ...node.metadata,
                                          ...imageMetadata(image),
                                          errorDetails: undefined,
                                          freeResize: false,
                                          images: undefined,
                                          generationType: undefined,
                                          model: undefined,
                                          size: undefined,
                                          quality: undefined,
                                          count: undefined,
                                          references: undefined,
                                          primaryImageId: undefined,
                                      },
                                  }
                                : node,
                        ),
                    );
                    setSelectedNodeIds(new Set([target.nodeId]));
                    setSelectedConnectionId(null);
                }

                // Create the remaining files near the target node.
                for (let i = 0; i < rest.length; i++) {
                    const offsetPos = { x: basePosition.x + (i + 1) * STAGGER, y: basePosition.y + (i + 1) * STAGGER };
                    const f = rest[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            } else {
                // Without a replacement target, create all files near the canvas center.
                for (let i = 0; i < files.length; i++) {
                    const offsetPos = { x: basePosition.x + i * STAGGER, y: basePosition.y + i * STAGGER };
                    const f = files[i];
                    if (isAudioFile(f)) {
                        void createAudioFileNode(f, offsetPos);
                    } else if (f.type.startsWith("video/")) {
                        void createVideoFileNode(f, offsetPos);
                    } else {
                        void createImageFileNode(f, offsetPos);
                    }
                }
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas, size.height, size.width],
    );

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const files = Array.from(event.dataTransfer.files).filter(
                (item) => item.type.startsWith("image/") || item.type.startsWith("video/") || isAudioFile(item),
            );
            if (!files.length) return;

            const basePos = screenToCanvas(event.clientX, event.clientY);
            const STAGGER = 40;
            for (let i = 0; i < files.length; i++) {
                const pos = { x: basePos.x + i * STAGGER, y: basePos.y + i * STAGGER };
                const f = files[i];
                if (isAudioFile(f)) {
                    void createAudioFileNode(f, pos);
                } else if (f.type.startsWith("video/")) {
                    void createVideoFileNode(f, pos);
                } else {
                    void createImageFileNode(f, pos);
                }
            }
        },
        [createAudioFileNode, createImageFileNode, createVideoFileNode, screenToCanvas],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || t("canvas.projectPage.untitledCanvas"));
        setTitleEditing(true);
    }, [currentProject?.title, t]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const preventCanvasContextMenu = useCallback((event: ReactMouseEvent) => {
        if ((event.target as HTMLElement).closest("[data-node-id]")) return;
        event.preventDefault();
        setContextMenu(null);
    }, []);


    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string, options?: { parallelSlot?: string; onVideoError?: (detail:string)=>void }) => {
            const parallelSlot = options?.parallelSlot;
            const reqKey = parallelSlot ? `${nodeId}:${parallelSlot}` : nodeId;
            // 提示词里写 @角色名，就在这里展开成角色锁定段（角色库里有同名卡才生效）
            const characterMentions = expandCharacterMentions(prompt, characterAssets.map((asset) => ({ name: asset.title, description: asset.note || "" })));
            if (characterMentions.matched.length) prompt = characterMentions.prompt;
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            // 同一节点已在生成中就直接忽略（除非显式传入 parallelSlot 用于多账号并发出多条候选）。
            const busy = !parallelSlot && [...generationRequestsRef.current.values()].some((item) => item.originNodeId === nodeId);
            if (busy) {
                message.info(t("canvas.projectPage.generationInProgress"));
                return;
            }
            const generationConfig = buildGenerationConfig(effectiveConfig, sourceNode, mode);
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                // 以前这里只打开配置弹窗就 return：用户和 Agent 都只看到「点了没反应」，
                // 以为生成发出去了，其实一个请求都没发。现在明确提示，并在节点上留下原因。
                const reason = t("canvas.projectPage.aiConfigMissing");
                // 这个节点的模型失效了（比如老节点存着没配 Key 的渠道），但配置里有同能力的可用模型
                // （接上 Muse 之后一般就是 muse-image / muse-video）：给一个一键切换，别让用户自己去翻配置。
                const capability = mode === "video" ? "video" : mode === "audio" ? "audio" : mode === "text" ? "text" : "image";
                const fallbackModel = capability === "video" ? effectiveConfig.videoModel : capability === "audio" ? effectiveConfig.audioModel : capability === "text" ? effectiveConfig.textModel : effectiveConfig.imageModel;
                // 只认"确实能用"的模型：能力匹配还不够，渠道里没有 Key 的模型一样发不出去
                const canFallback = Boolean(fallbackModel) && fallbackModel !== generationConfig.model && modelCapabilityOf(effectiveConfig, fallbackModel || "") === capability && isAiConfigReady(effectiveConfig, fallbackModel || "");
                setNodes((prev) => prev.map((item) => (item.id === nodeId ? { ...item, metadata: { ...item.metadata, errorDetails: reason } } : item)));
                if (!canFallback) {
                    message.warning(reason);
                    openConfigDialog(true);
                    return;
                }
                const fallbackName = (fallbackModel || "").split("::").pop() || fallbackModel || "";
                message.warning({
                    content: (
                        <span>
                            {reason}
                            <button
                                type="button"
                                className="ml-2 underline"
                                onClick={() => {
                                    setNodes((prev) => prev.map((item) => (item.id === nodeId ? { ...item, metadata: { ...item.metadata, model: fallbackModel, errorDetails: undefined } } : item)));
                                    void generateNodeRef.current?.(nodeId, mode, prompt);
                                }}
                            >
                                改用 {fallbackName}
                            </button>
                        </span>
                    ),
                    duration: 15,
                });
                return;
            }

            // useBuiltinPanel.writeBackToSelf reuses built-in generation while writing the result back to the plugin node.
            // Image mode currently supports display-only nodes such as panoramas, with a useBuiltinPanel.promptPrefix.
            const builtinPanel = sourceNode ? getNodeDefinition(sourceNode.type)?.useBuiltinPanel : undefined;
            if (sourceNode && builtinPanel?.writeBackToSelf && builtinPanel.mode === "image") {
                const scene = prompt.trim();
                if (!scene) return;
                setRunningNodeId(nodeId);
                const controller = startGenerationRequest(nodeId, nodeId, nodeId);
                setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: scene, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
                try {
                    const fullPrompt = (builtinPanel.promptPrefix || "") + scene;
                    const context = await hydrateNodeGenerationContext(buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, fullPrompt));
                    const refs = context.referenceImages;
                    const image = refs.length
                        ? await requestEdit({ ...generationConfig, count: "1" }, context.prompt, refs, { signal: controller.signal }).then((items) => items[0])
                        : await requestGeneration({ ...generationConfig, count: "1" }, context.prompt, { signal: controller.signal }).then((items) => items[0]);
                    const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                    setNodes((prev) =>
                        prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...imageMetadata(uploaded), prompt: scene, model: generationConfig.model, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)),
                    );
                    setDialogNodeId(null);
                } catch (error) {
                    if (!isGenerationCanceled(error)) {
                        const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                        message.error(errorDetails);
                        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)));
                    }
                } finally {
                    finishGenerationRequest(nodeId, controller);
                }
                return;
            }

            setRunningNodeId(nodeId);
            const overwriteExisting = effectiveConfig.nodeRegenerateBehavior === "overwrite";
            const runController = startGenerationRequest(reqKey, nodeId, nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            const generationContext = await hydrateNodeGenerationContext(
                buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? t("canvas.projectPage.editTextPrompt", { source: sourceTextContent, prompt }) : prompt),
            );
            const effectivePrompt = generationContext.prompt.trim();
            if (runController.signal.aborted) {
                finishGenerationRequest(reqKey, runController);
                setRunningNodeId(null);
                return;
            }
            const markSourceStatus = sourceNode?.type !== CanvasNodeType.Image && !editingTextNode;
            if (!effectivePrompt && (mode === "text" || mode === "audio")) {
                finishGenerationRequest(reqKey, runController);
                setRunningNodeId(null);
                return;
            }
            let pendingChildIds: string[] = [];
            // React 批量更新时，连线 ref 可能仍是上一帧；同时利用正在生成的子节点，确保同源并发继续沿同一方向排。
            const placementLinks = [
                ...connectionsRef.current,
                ...Array.from(generationRequestsRef.current.values(), (request) => ({ fromNodeId: request.originNodeId, toNodeId: request.targetNodeId })),
            ];
            if (markSourceStatus) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...(node.type === CanvasNodeType.Config ? {} : { prompt }), status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)));
            // 运行前已有成品的节点，失败时不能被本次重试改成 error，避免覆盖已生成成功的结果。
            const doneNodeIds = new Set(nodesRef.current.filter((node) => node.metadata?.content).map((node) => node.id));
            const doneSourceIds = new Set(connectionsRef.current.filter((conn) => doneNodeIds.has(conn.toNodeId)).map((conn) => conn.fromNodeId));

            try {
                if (mode === "video" && (sourceNode?.metadata?.requiresProductFrame || (generationConfig.videoMode === "frames" && prompt.includes("以输入首帧直接起拍"))) && (generationConfig.videoMode !== "frames" || generationContext.referenceImages.length !== 1 || !generationContext.referenceImages[0].dataUrl)) {
                    throw new Error("商品视频需要一张有效首帧，请检查对应镜头的图片与连线。未提交生成。");
                }
                if (mode === "image") {
                    const count = getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const reuseImageNode = isImageNode && (overwriteExisting || isEmptyImageNode);
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content && !overwriteExisting
                            ? [{ id: sourceNode.id, name: `${sourceNode.title || sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = [...new Map([...sourceReference, ...generationContext.referenceImages].map((image) => [image.id, image])).values()];
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages);
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const rootId = reuseImageNode ? nodeId : nanoid();
                    const imageIds = Array.from({ length: count }, () => nanoid());
                    pendingChildIds = [rootId];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: effectivePrompt.slice(0, 32) || "Generated Image",
                        position: {
                            x: reuseImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - imageConfig.height / 2,
                        },
                        width: reuseImageNode ? sourceNode?.width || imageConfig.width : imageConfig.width,
                        height: reuseImageNode ? sourceNode?.height || imageConfig.height : imageConfig.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            images: imageIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "", naturalWidth: 0, naturalHeight: 0, bytes: 0, mimeType: "" })),
                            primaryImageId: undefined,
                            ...generationMetadata,
                        },
                    };

                    // 重跑前清掉这个配置下已经失败/为空的结果节点，避免旧的失败节点和新结果堆在一起
                    const staleResultIds = reuseImageNode ? new Set<string>() : new Set(
                        connectionsRef.current
                            .filter((conn) => conn.fromNodeId === nodeId)
                            .map((conn) => conn.toNodeId)
                            .filter((id) => {
                                const node = nodesRef.current.find((item) => item.id === id);
                                if (!node || ![CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type as CanvasNodeType)) return false;
                                if (node.metadata?.status === NODE_STATUS_LOADING) return false;
                                return node.metadata?.status === NODE_STATUS_ERROR || !node.metadata?.content;
                            }),
                    );
                    setNodes((prev) => [
                        ...prev.filter((node) => !staleResultIds.has(node.id)).map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined },
                                      }
                                    : reuseImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, content: undefined, storageKey: undefined, naturalWidth: undefined, naturalHeight: undefined, bytes: undefined, mimeType: undefined, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(reuseImageNode ? [] : [placeGeneratedResult(prev.filter((node) => !staleResultIds.has(node.id)), rootNode, nodeId, placementLinks)]),
                    ]);
                    setConnections((prev) => [
                        ...prev.filter((conn) => !staleResultIds.has(conn.toNodeId)),
                        ...(reuseImageNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]),
                    ]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                    let hasSuccess = false;
                    let hasFailure = false;
                    let firstError = "";
                    await Promise.all(
                        imageIds.map(async (imageId) => {
                            try {
                                const taskOptions = { signal: controller.signal, onTaskId: (taskId: string) => setNodes((prev) => prev.map((node) => node.id === rootId ? { ...node, metadata: { ...node.metadata, model: generationConfig.model, images: node.metadata?.images?.map((image) => image.id === imageId ? { ...image, taskId } : image) } } : node)) };
                                const image = referenceImages.length
                                    ? await requestEdit({ ...generationConfig, count: "1" }, effectivePrompt, referenceImages, taskOptions).then((items) => items[0])
                                    : await requestGeneration({ ...generationConfig, count: "1" }, effectivePrompt, taskOptions).then((items) => items[0]);
                                const uploaded = await uploadImage(image.dataUrl, { signal: controller.signal });
                                const imageSize = fitNodeSize(uploaded.width, uploaded.height, imageConfig.width, imageConfig.height);
                                const item: CanvasNodeImage = { id: imageId, status: NODE_STATUS_SUCCESS, content: uploaded.url, storageKey: uploaded.storageKey, naturalWidth: uploaded.width, naturalHeight: uploaded.height, bytes: uploaded.bytes, mimeType: uploaded.mimeType };
                                setNodes((prev) =>
                                    prev.map((node) => {
                                        if (node.id !== rootId) return node;
                                        const images = node.metadata?.images?.map((image) => (image.id === imageId ? item : image)) || [];
                                        if (node.metadata?.primaryImageId) return { ...node, metadata: { ...node.metadata, images } };
                                        const center = { x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 };
                                        return avoidResizedResultOverlap(prev, {
                                            ...node,
                                            position: { x: center.x - imageSize.width / 2, y: center.y - imageSize.height / 2 },
                                            ...imageSize,
                                            metadata: {
                                                ...node.metadata,
                                                content: item.content,
                                                storageKey: item.storageKey,
                                                naturalWidth: item.naturalWidth,
                                                naturalHeight: item.naturalHeight,
                                                bytes: item.bytes,
                                                mimeType: item.mimeType,
                                                images,
                                                primaryImageId: imageId,
                                            },
                                        });
                                    }),
                                );
                                hasSuccess = true;
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (isGenerationCanceled(error)) return false;
                                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                                if (!firstError) firstError = errorDetails;
                                hasFailure = true;
                                setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, images: node.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)) } } : node)));
                            }
                            return false;
                        }),
                    );
                    if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                    if (controller.signal.aborted) {
                        setNodes((prev) => prev.map((node) => (node.id === nodeId && isConfigNode && node.metadata?.status === NODE_STATUS_LOADING ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_IDLE, errorDetails: undefined } } : node)));
                        return;
                    }
                    if (hasFailure) {
                        message.error(hasSuccess ? t("canvas.projectPage.partialFailed") : firstError || t("canvas.projectPage.generationFailed"));
                    }
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : firstError || t("canvas.projectPage.generationFailed") } }
                                : node.id === rootId
                                  ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : firstError || t("canvas.projectPage.allFailed") } }
                                    : node,
                        ),
                    );
                    return;
                }

                if (mode === "video") {
                    const spec = nodeSizeFromRatio(generationConfig.size, NODE_DEFAULT_SIZE[CanvasNodeType.Video].width, NODE_DEFAULT_SIZE[CanvasNodeType.Video].height) || NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                    const isEmptyVideoNode = sourceNode?.type === CanvasNodeType.Video && !sourceNode.metadata?.content;
                    const reuseVideoNode = sourceNode?.type === CanvasNodeType.Video && (overwriteExisting || isEmptyVideoNode);
                    const videoId = reuseVideoNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const existingVideoCount = reuseVideoNode
                        ? 0
                        : connectionsRef.current
                              .filter((conn) => conn.fromNodeId === nodeId)
                              .map((conn) => nodesRef.current.find((item) => item.id === conn.toNodeId))
                              .filter((n) => n && n.type === CanvasNodeType.Video && (n.metadata?.content || n.metadata?.status === NODE_STATUS_LOADING))
                              .length;
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: existingVideoCount > 0 ? `${effectivePrompt.slice(0, 24) || "Video"} · 候选${existingVideoCount + 1}` : effectivePrompt.slice(0, 32) || "Generated Video",
                        position: reuseVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96 + existingVideoCount * (spec.width + 28), y: parent.y },
                        width: reuseVideoNode ? sourceNode.width : spec.width,
                        height: reuseVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            model: generationConfig.model,
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            references: generationReferenceUrls(generationContext),
                        },
                    };
                    pendingChildIds = [videoId];
                    // 重跑视频前清掉这个配置下已经失败/为空的旧视频节点，避免新旧叠在一起
                    const staleVideoIds = reuseVideoNode || ((parallelSlot || sourceNode?.metadata?.requiresProductFrame) && /muse/i.test(generationConfig.model || "")) ? new Set<string>() : new Set(
                        connectionsRef.current
                            .filter((conn) => conn.fromNodeId === nodeId)
                            .map((conn) => conn.toNodeId)
                            .filter((id) => {
                                const node = nodesRef.current.find((item) => item.id === id);
                                if (!node || node.type !== CanvasNodeType.Video) return false;
                                if (node.metadata?.status === NODE_STATUS_LOADING) return false;
                                return node.metadata?.status === NODE_STATUS_ERROR || !node.metadata?.content;
                            }),
                    );
                    setNodes((prev) =>
                        reuseVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode } : node))
                            : [
                                  ...prev.filter((node) => !staleVideoIds.has(node.id)).map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)),
                                  placeGeneratedResult(prev.filter((node) => !staleVideoIds.has(node.id)), videoNode, nodeId, placementLinks),
                              ],
                    );
                    setConnections((prev) => [
                        ...prev.filter((conn) => !staleVideoIds.has(conn.toNodeId)),
                        ...(reuseVideoNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: videoId }]),
                    ]);
                    const controller = startGenerationRequest(videoId, nodeId, nodeId, runController);
                    try {
                        await completeVideoNodeTask(videoId, generationConfig, effectivePrompt, generationContext.referenceImages, controller.signal, {
                            size: generationConfig.size,
                            seconds: generationConfig.videoSeconds,
                            vquality: generationConfig.vquality,
                            generateAudio: generationConfig.videoGenerateAudio,
                            watermark: generationConfig.videoWatermark,
                            videoMode: generationConfig.videoMode,
                            references: generationReferenceUrls(generationContext),
                        }, generationContext.referenceVideos, generationContext.referenceAudios);
                    } finally {
                        finishGenerationRequest(videoId, controller);
                    }
                    return;
                }

                if (mode === "audio") {
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const reuseAudioNode = sourceNode?.type === CanvasNodeType.Audio && (overwriteExisting || isEmptyAudioNode);
                    const audioId = reuseAudioNode ? nodeId : nanoid();
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: reuseAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: reuseAudioNode ? sourceNode.width : spec.width,
                        height: reuseAudioNode ? sourceNode.height : spec.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, ...buildAudioGenerationMetadata(generationConfig) },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        reuseAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), placeGeneratedResult(prev, audioNode, nodeId, placementLinks)],
                    );
                    if (!reuseAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    const controller = startGenerationRequest(audioId, nodeId, nodeId, runController);
                    try {
                        const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, effectivePrompt, { signal: controller.signal }), generationConfig.audioFormat);
                        setNodes((prev) => prev.map((node) => (node.id === audioId ? { ...node, metadata: { ...node.metadata, ...audioMetadata(audio), prompt: effectivePrompt, ...buildAudioGenerationMetadata(generationConfig) } } : node)));
                    } finally {
                        finishGenerationRequest(audioId, controller);
                    }
                    return;
                }

                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = getGenerationCount(String(sourceNode?.metadata?.textCount || 1));
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const isEmptyTextNode = sourceNode?.type === CanvasNodeType.Text && !sourceTextContent;
                const reuseTextNode = sourceNode?.type === CanvasNodeType.Text && (overwriteExisting || isEmptyTextNode);
                const rootId = reuseTextNode ? nodeId : nanoid();
                const textIds = Array.from({ length: textCount }, () => nanoid());
                const rootNode: CanvasNodeData = {
                    id: rootId,
                    type: CanvasNodeType.Text,
                    title: effectivePrompt.slice(0, 32) || "Generated Text",
                    position: reuseTextNode ? sourceNode.position : { x: parentPosition.x + parentConfig.width + 96, y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 },
                    width: reuseTextNode ? sourceNode.width : textConfig.width,
                    height: reuseTextNode ? sourceNode.height : textConfig.height,
                    metadata: {
                        prompt: effectivePrompt,
                        status: NODE_STATUS_LOADING,
                        fontSize: 14,
                        model: generationConfig.model,
                        reasoningEffort: generationConfig.reasoningEffort,
                        textCount,
                        texts: textIds.map((id) => ({ id, status: NODE_STATUS_LOADING, content: "" })),
                        primaryTextId: textIds[0],
                    },
                };
                pendingChildIds = [rootId];
                setNodes((prev) =>
                    reuseTextNode
                        ? prev.map((node) => (node.id === nodeId ? { ...node, ...rootNode } : node))
                        : [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), placeGeneratedResult(prev, rootNode, nodeId, placementLinks)],
                );
                if (!reuseTextNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]);
                setSelectedNodeIds(new Set([nodeId]));
                setSelectedConnectionId(null);
                setDialogNodeId(nodeId);

                const controller = rootId === nodeId ? runController : startGenerationRequest(rootId, nodeId, nodeId, runController);
                const results = await Promise.all(
                    textIds.map(async (textId): Promise<CanvasNodeText | null> => {
                        let streamed = "";
                        try {
                            const answer = await requestImageQuestion(
                                generationConfig,
                                buildNodeResponseMessages({ ...generationContext, prompt: effectivePrompt }),
                                (text) => {
                                    streamed = text;
                                    setNodes((prev) =>
                                        prev.map((node) =>
                                            node.id === rootId
                                                ? {
                                                      ...node,
                                                      metadata: {
                                                          ...node.metadata,
                                                          ...(node.metadata?.primaryTextId === textId ? { content: text } : {}),
                                                          texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content: text } : item)),
                                                      },
                                                  }
                                                : node,
                                        ),
                                    );
                                },
                                { signal: controller.signal },
                            );
                            const content = answer || streamed;
                            setNodes((prev) =>
                                prev.map((node) =>
                                    node.id === rootId
                                        ? {
                                              ...node,
                                              metadata: {
                                                  ...node.metadata,
                                                  ...(node.metadata?.primaryTextId === textId ? { content } : {}),
                                                  texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, content, status: NODE_STATUS_SUCCESS } : item)),
                                              },
                                          }
                                        : node,
                                ),
                            );
                            return { id: textId, status: NODE_STATUS_SUCCESS, content } satisfies CanvasNodeText;
                        } catch (error) {
                            if (isGenerationCanceled(error)) return null;
                            const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                            setNodes((prev) => prev.map((node) => (node.id === rootId ? { ...node, metadata: { ...node.metadata, texts: node.metadata?.texts?.map((item) => (item.id === textId ? { ...item, status: NODE_STATUS_ERROR, errorDetails } : item)) } } : node)));
                            return { id: textId, status: NODE_STATUS_ERROR, content: "", errorDetails } satisfies CanvasNodeText;
                        }
                    }),
                );
                if (rootId !== nodeId) finishGenerationRequest(rootId, controller);
                if (controller.signal.aborted) return;
                const completedTexts = results.flatMap((item) => (item?.status === NODE_STATUS_SUCCESS ? [item] : []));
                const failedTexts = results.filter((item) => item?.status === NODE_STATUS_ERROR);
                const firstText = completedTexts[0];
                if (completedTexts.length <= 1) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== rootId)));
                if (failedTexts.length) message.error(firstText ? t("canvas.projectPage.partialTextFailed") : failedTexts[0]?.errorDetails || t("canvas.projectPage.generationFailed"));
                setNodes((prev) =>
                    prev.map((node) => {
                        if (node.id === rootId) {
                            const primaryText = completedTexts.find((text) => text.id === node.metadata?.primaryTextId) || firstText;
                            return {
                                ...node,
                                metadata: {
                                    ...node.metadata,
                                    content: primaryText?.content || "",
                                    texts: completedTexts,
                                    primaryTextId: primaryText?.id,
                                    status: primaryText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                    errorDetails: primaryText ? undefined : t("canvas.projectPage.generationFailed"),
                                },
                            };
                        }
                        return node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, status: firstText ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: firstText ? undefined : t("canvas.projectPage.generationFailed") } } : node;
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                if (mode === "video") options?.onVideoError?.(errorDetails);
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((node) =>
                        node.id === nodeId || pendingChildIds.includes(node.id)
                            ? (node.id === nodeId && !markSourceStatus) || doneNodeIds.has(node.id) || doneSourceIds.has(node.id)
                                ? node
                                : {
                                      ...node,
                                      metadata: {
                                          ...node.metadata,
                                          status: NODE_STATUS_ERROR,
                                          errorDetails,
                                          ...(isVideoTaskFailed(error) && node.type === CanvasNodeType.Video ? { videoTaskId: undefined } : {}),
                                      },
                                  }
                            : node,
                    ),
                );
            } finally {
                finishGenerationRequest(reqKey, runController);
                // 只清掉本次请求占用的运行态，避免并发时把其它节点的「停止」按钮一起清掉。
                setRunningNodeId((current) => (current === nodeId ? null : current));
            }
        },
        [characterAssets, completeVideoNodeTask, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, startGenerationRequest, t],
    );
    useEffect(() => {
        generateNodeRef.current = handleGenerateNode;
    }, [handleGenerateNode]);

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData, imageId?: string) => {
            if (node.metadata?.backgroundRemakeId) { setTasksOpen(true); message.info("请在任务中心继续后台任务，避免重复提交。"); return; }
            if (node.metadata?.localProcessing === "upscale") {
                const sourceId = connectionsRef.current.find((edge) => edge.toNodeId === node.id)?.fromNodeId;
                const source = nodesRef.current.find((item) => item.id === sourceId);
                if (source?.type === CanvasNodeType.Video && source.metadata?.content) setUpscaleVideoNode(source);
                else message.error("无法找到超分原视频，请从原视频重新操作。");
                return;
            }
            if (hasResumableVideoTask(node)) {
                await pollVideoNodeTask(node);
                return;
            }
            const sourceNode = findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const savedImageMetadata = node.type === CanvasNodeType.Image ? node.metadata : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: savedImageMetadata.size || effectiveConfig.size,
                          background: savedImageMetadata.background ?? effectiveConfig.background,
                          count: "1",
                      }
                    : { ...buildGenerationConfig(effectiveConfig, sourceNode, node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                message.warning(t("canvas.projectPage.aiConfigMissing"));
                return;
            }

            const context = hasSavedImageMetadata ? null : await hydrateNodeGenerationContext(buildNodeGenerationContext(sourceNode.id, nodesRef.current, connectionsRef.current, sourceNode.metadata?.prompt || node.metadata?.prompt || ""));
            const prompt = (savedImageMetadata?.prompt || context?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.retryPromptMissing"));
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            const retryReferenceImages =
                hasSavedImageMetadata && savedImageMetadata ? await resolveMetadataReferences(savedImageMetadata) : useReferenceImages ? (context?.referenceImages.length ? context.referenceImages : sourceNodeReferenceImages(sourceNode)) : [];
            if (useReferenceImages && !retryReferenceImages) {
                message.error(t("canvas.projectPage.referenceMissing"));
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: item.metadata?.content ? undefined : t("canvas.projectPage.referenceMissing"), images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails: t("canvas.projectPage.referenceMissing") } : image)) } } : item)));
                return;
            }
            const retryImages = retryReferenceImages || [];

            setRunningNodeId(node.id);
            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined, images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_LOADING, errorDetails: undefined } : image)) } } : item)));
            const controller = startGenerationRequest(node.id, sourceNode.id, node.id);

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(
                        generationConfig,
                        buildNodeResponseMessages({ ...context, prompt }),
                        (text) => {
                            streamed = text;
                            setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                        },
                        { signal: controller.signal },
                    );
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    await completeVideoNodeTask(node.id, generationConfig, prompt, retryImages, controller.signal, {
                        size: generationConfig.size,
                        seconds: generationConfig.videoSeconds,
                        vquality: generationConfig.vquality,
                        generateAudio: generationConfig.videoGenerateAudio,
                        watermark: generationConfig.videoWatermark,
                        videoMode: generationConfig.videoMode,
                    }, context?.referenceVideos || [], context?.referenceAudios || []);
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const audio = await storeGeneratedAudio(await requestAudioGeneration(generationConfig, prompt, { signal: controller.signal }), generationConfig.audioFormat);
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, ...audioMetadata(audio), prompt, ...buildAudioGenerationMetadata(generationConfig) } } : item)));
                    return;
                }

                const image = useReferenceImages
                    ? await requestEdit(generationConfig, prompt, retryImages, { signal: controller.signal }).then((items) => items[0])
                    : await requestGeneration(generationConfig, prompt, { signal: controller.signal }).then((items) => items[0]);
                const uploadedImage = await uploadImage(image.dataUrl, { signal: controller.signal });
                const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                const retryImage: CanvasNodeImage = {
                    id: imageId || node.metadata?.primaryImageId || nanoid(),
                    status: NODE_STATUS_SUCCESS,
                    content: uploadedImage.url,
                    storageKey: uploadedImage.storageKey,
                    naturalWidth: uploadedImage.width,
                    naturalHeight: uploadedImage.height,
                    bytes: uploadedImage.bytes,
                    mimeType: uploadedImage.mimeType,
                };
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          ...(generationConfig.background ? { background: generationConfig.background } : {}),
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) =>
                    prev.map((item) => {
                        if (item.id !== node.id) return item;
                        const makePrimary = !imageId || !item.metadata?.content;
                        const edge = imageId ? Math.max(item.width, item.height) : 0;
                        const imageSize = imageId && item.metadata?.freeResize ? { width: item.width, height: item.height } : imageId ? fitNodeSize(uploadedImage.width, uploadedImage.height, edge, edge) : fitNodeSize(uploadedImage.width, uploadedImage.height, imageConfig.width, imageConfig.height);
                        return avoidResizedResultOverlap(prev, {
                            ...item,
                            type: CanvasNodeType.Image,
                            ...(makePrimary ? { width: imageSize.width, height: imageSize.height, ...(imageId ? { position: { x: item.position.x + item.width / 2 - imageSize.width / 2, y: item.position.y + item.height / 2 - imageSize.height / 2 } } : {}) } : {}),
                            metadata: {
                                ...item.metadata,
                                ...(makePrimary ? imageMetadata(uploadedImage) : { status: NODE_STATUS_SUCCESS }),
                                images: item.metadata?.images?.map((current) => (current.id === retryImage.id ? retryImage : current)),
                                primaryImageId: makePrimary ? retryImage.id : item.metadata?.primaryImageId,
                                prompt,
                                ...generationMetadata,
                            },
                        });
                    }),
                );
            } catch (error) {
                if (isGenerationCanceled(error)) return;
                const errorDetails = error instanceof Error ? error.message : t("canvas.projectPage.generationFailed");
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      status: item.metadata?.content ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR,
                                      errorDetails: item.metadata?.content ? undefined : errorDetails,
                                      images: item.metadata?.images?.map((image) => (image.id === imageId ? { ...image, status: NODE_STATUS_ERROR, errorDetails } : image)),
                                      ...(isVideoTaskFailed(error) && item.type === CanvasNodeType.Video ? { videoTaskId: undefined } : {}),
                                  },
                              }
                            : item,
                    ),
                );
            } finally {
                finishGenerationRequest(node.id, controller);
                setRunningNodeId((current) => (current === node.id ? null : current));
            }
        },
        [completeVideoNodeTask, effectiveConfig, finishGenerationRequest, isAiConfigReady, message, openConfigDialog, pollVideoNodeTask, startGenerationRequest, t],
    );

    const deleteBatchImage = useCallback((nodeId: string, imageId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        if ((node?.metadata?.images?.length || 0) <= 2) setExpandedBatchNodeIds((current) => new Set([...current].filter((id) => id !== nodeId)));
        setNodes((prev) =>
            prev.map((item) => {
                if (item.id !== nodeId) return item;
                const images = item.metadata?.images?.filter((image) => image.id !== imageId) || [];
                return { ...item, metadata: { ...item.metadata, images, count: images.length, primaryImageId: item.metadata?.primaryImageId === imageId ? images[0]?.id : item.metadata?.primaryImageId } };
            }),
        );
    }, []);

    const retryBatchImage = useCallback((node: CanvasNodeData, imageId: string) => void handleRetryNode(node, imageId), [handleRetryNode]);

    /**
     * 按分镜表跑全片：解析表 → 建/复用每镜的配置节点 → 串行生成首帧。
     *
     * 为什么要串行：Muse 是单浏览器串行处理，并发提交只会互相排队，还可能互相踩页面状态。
     * 单镜失败不中断（handleGenerateNode 自己会把错误写进节点），跑完统一提示。
     */
    const runStoryboardFromTextNode = useCallback(
        async (node: CanvasNodeData) => {
            const shots = parseStoryboardMarkdown(node.metadata?.content || "");
            if (!shots.length) {
                message.warning("这张表里没解析到分镜行：表头需要包含「画面内容」列");
                return;
            }
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const linked = connectionsRef.current
                .filter((connection) => connection.fromNodeId === node.id)
                .map((connection) => nodesRef.current.find((item) => item.id === connection.toNodeId))
                .filter((item): item is CanvasNodeData => Boolean(item) && item!.type === CanvasNodeType.Config)
                .slice(0, shots.length);
            let configs: CanvasNodeData[] = linked;
            if (configs.length < shots.length) {
                const created: CanvasNodeData[] = [];
                for (let index = configs.length; index < shots.length; index += 1) {
                    const shot = shots[index];
                    const configNode = createCanvasNode(
                        CanvasNodeType.Config,
                        { x: node.position.x + node.width + 140 + configSpec.width / 2, y: node.position.y + index * 220 + configSpec.height / 2 },
                        { generationMode: "image", model: effectiveConfig.imageModel || defaultConfig.imageModel, count: 1, prompt: shotToPrompt(shot) },
                    );
                    created.push({ ...configNode, title: `镜${shot.index} · ${shot.shotSize || "分镜"}` });
                }
                setNodes((prev) => [...prev, ...created]);
                setConnections((prev) => [...prev, ...created.map((item) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: item.id }))]);
                configs = [...configs, ...created];
            }

            let done = 0;
            for (let index = 0; index < configs.length; index += 1) {
                const configNode = configs[index];
                const prompt = (configNode.metadata?.prompt || "").trim() || shotToPrompt(shots[index]);
                message.info(`第 ${index + 1}/${configs.length} 镜生成中：${configNode.title}`, 3);
                try {
                    await generateNodeRef.current?.(configNode.id, "image", prompt);
                    done += 1;
                } catch {
                    // 单镜失败继续跑下一镜
                }
            }
            message.success(`按表跑完：${done}/${configs.length} 镜首帧完成，失败的镜保留错误信息，可单独重试`);
        },
        [effectiveConfig.imageModel, message, setConnections, setNodes],
    );

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning(t("canvas.projectPage.emptyTextImage"));
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message, t],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage) => {
            const storedImage = image.storageKey ? { url: image.dataUrl, storageKey: image.storageKey, width: 1, height: 1, bytes: 0, mimeType: "image/png" } : await uploadImage(image.dataUrl);
            await ensureImagePreview(storedImage.storageKey);
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: image.prompt.slice(0, 32) || "Generated Image",
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssistantText = useCallback(
        (text: string, title?: string) => {
            const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const node = {
                ...createCanvasNode(CanvasNodeType.Text, center, { content: text, status: NODE_STATUS_SUCCESS }),
                title: title || text.slice(0, 32) || "Assistant Text",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
        },
        [screenToCanvas, size.height, size.width],
    );

    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            if (payload.kind === "text") {
                insertAssistantText(payload.content, payload.title);
            } else if (payload.kind === "video") {
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
                const center = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: payload.title,
                        position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                        width: nextSize.width,
                        height: nextSize.height,
                        metadata: { content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, naturalWidth: payload.width, naturalHeight: payload.height },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
            } else {
                insertAssistantImage({ id: `asset-${Date.now()}`, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey });
            }
            setAssetPickerOpen(false);
        },
        [insertAssistantImage, insertAssistantText, screenToCanvas, size.height, size.width],
    );

    // Memoize every callback and render function passed to CanvasNode.
    // CanvasNode uses React.memo, but new prop references would invalidate it on every render and rerender every node
    // during click, hover, or viewport changes, which is especially expensive for Markdown. These useCallback values
    // and their memoized map/handler dependencies remain stable during interaction, so unchanged nodes do not rerender.
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (nodeDraggingRef.current) return;
        setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeViewImage = useCallback((node: CanvasNodeData, imageId?: string) => {
        setPreviewNodeId(node.id);
        setPreviewImageId(imageId || null);
    }, []);
    const handleNodeRetry = useCallback(
        (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Text && (node.metadata?.textCount || 1) > 1) {
                void generateNodeRef.current?.(node.id, "text", node.metadata?.prompt || "");
                return;
            }
            void handleRetryNode(node);
        },
        [handleRetryNode],
    );
    const handleNodeContextMenu = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedNodeIds((current) => (current.has(nodeId) ? current : new Set([nodeId])));
        setSelectedConnectionId(null);
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId });
    }, []);

    const renderNodePanel = useCallback(
        (panelNode: CanvasNodeData) =>
            getNodeDefinition(panelNode.type)?.Panel ? (
                renderPluginPanel(panelNode)
            ) : panelNode.type === CanvasNodeType.Config ? (
                <CanvasConfigComposer
                    nodeId={panelNode.id}
                    nodes={nodes}
                    value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                    inputs={configInputsById.get(panelNode.id) || []}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                    onClose={() => setDialogNodeId(null)}
                    onDisconnectReference={disconnectNodeReference}
                    onStartReferenceSelection={startNodeReferenceSelection}
                />
            ) : (
                <CanvasNodePromptPanel
                    node={panelNode}
                    nodes={nodes}
                    isRunning={runningNodeId === panelNode.id}
                    mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || EMPTY_REFERENCES}
                    connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                    onPromptChange={handleNodePromptChange}
                    onConfigChange={handleConfigNodeChange}
                    onGenerate={handleGenerateNode}
                    onStop={confirmStopGeneration}
                    onDisconnectReference={disconnectNodeReference}
                    onStartReferenceSelection={startNodeReferenceSelection}
                    modeOverride={getNodeDefinition(panelNode.type)?.useBuiltinPanel?.mode}
                    onImageSettingsOpenChange={(open) => {
                        setNodeImageSettingsOpen(open);
                        if (open) setToolbarNodeId(null);
                    }}
                />
            ),
        [configInputsById, confirmStopGeneration, connectedNodesByNodeId, disconnectNodeReference, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, mentionReferencesByNodeId, nodes, renderPluginPanel, runningNodeId, startNodeReferenceSelection],
    );

    const renderNodeContentPanel = useCallback(
        (contentNode: CanvasNodeData) => (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeId === contentNode.id}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                onConfigChange={handleConfigNodeChange}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onStop={confirmStopGeneration}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
        [configInputsById, confirmStopGeneration, handleConfigNodeChange, handleGenerateNode, runningNodeId],
    );

    const hoverPreviewNode = hoverPreviewNodeId ? nodeById.get(hoverPreviewNodeId) || null : null;
    const hoverPreviewMedia =
        hoverPreviewNode && (hoverPreviewNode.type === CanvasNodeType.Image || hoverPreviewNode.type === CanvasNodeType.Video) && hoverPreviewNode.metadata?.content
            ? {
                  video: hoverPreviewNode.type === CanvasNodeType.Video,
                  src: hoverPreviewNode.metadata.content,
                  width: hoverPreviewNode.metadata.naturalWidth || hoverPreviewNode.width,
                  height: hoverPreviewNode.metadata.naturalHeight || hoverPreviewNode.height,
              }
            : null;
    const showHoverPreview = Boolean(hoverPreviewMedia);
    const retainedPreviewRef = useRef<{ video: boolean; src: string; title: string; width: number; height: number } | null>(null);
    // Written during render on purpose: the overlay stays mounted while it fades out, so the last preview has to be
    // retained after the hovered node clears. Sizing reuses the measured container size instead of reading layout here.
    if (hoverPreviewMedia) {
        const previewSize = fitNodeSize(hoverPreviewMedia.width, hoverPreviewMedia.height, size.width * 0.9, size.height * 0.9);
        retainedPreviewRef.current = { video: hoverPreviewMedia.video, src: hoverPreviewMedia.src, title: hoverPreviewNode?.title || "", width: previewSize.width, height: previewSize.height };
    }
    const retainedPreview = retainedPreviewRef.current;

    const canvasTextNodes = useMemo(
        () =>
            nodes
                .filter((node) => node.type === CanvasNodeType.Text && (node.metadata?.content || "").trim())
                .sort((a, b) => (Math.abs(a.position.y - b.position.y) > 40 ? a.position.y - b.position.y : a.position.x - b.position.x)),
        [nodes],
    );

    const canvasAudioNodes = useMemo(
        () =>
            nodes
                .filter((node) => node.type === CanvasNodeType.Audio && (node.metadata?.content || node.metadata?.storageKey))
                .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y),
        [nodes],
    );

    const selectedCanvasTextIds = useMemo(
        () => canvasTextNodes.filter((node) => selectedNodeIds.has(node.id)).map((node) => node.id),
        [canvasTextNodes, selectedNodeIds],
    );

    const posterInitialMeta = useMemo(() => {
        const textNode = canvasTextNodes.find((node) => selectedNodeIds.has(node.id));
        const lines = (textNode?.metadata?.content || "")
            .split(/\n+/)
            .map((line) => line.trim())
            .filter(Boolean);
        const rawLine = lines[0] || currentProject?.title || "封面";
        const firstClause = rawLine.split(/[。！？；，,.!?;]/)[0].trim() || rawLine;
        const restLine = rawLine.slice(firstClause.length).replace(/^[。！？；，,.!?;\s]+/, "").trim();
        return {
            title: firstClause.slice(0, 18),
            subtitle: (lines[1] || restLine || "").slice(0, 22),
            lines,
        };
    }, [canvasTextNodes, selectedNodeIds, currentProject?.title]);

    const captionInitialIds = useMemo(() => {
        const selectedTexts = canvasTextNodes.filter((node) => selectedNodeIds.has(node.id));
        const timelinePick = selectedTexts.find((node) => parseTimelineSheet(node.metadata?.content || "").length > 0);
        const audioNode = canvasAudioNodes.find((node) => selectedNodeIds.has(node.id));
        return {
            audioId: audioNode?.id,
            textId: (timelinePick || selectedTexts[0])?.id,
        };
    }, [canvasTextNodes, canvasAudioNodes, selectedNodeIds]);

    const runVoiceScript = () => {
        setVoiceScriptOpen(true);
        // 用户开始准备配音时再加载，打开画布、切回窗口和麦克风听写都不需要配音模型。
        warmLocalVoice(config.audioModel);
    };

    const executeVoiceScript = ({ script, sourceNodeIds }: VoiceScriptConfirmPayload) => {
        if (!script.trim()) {
            message.warning("请先输入或导入剧本内容。");
            return;
        }
        setVoiceScriptOpen(false);
        const picked = nodes.filter((node) => sourceNodeIds.includes(node.id));
        const key = `voice-script-${Date.now()}`;
        const jobId = `voice-script-job-${Date.now()}`;
        const jobsStore = useCanvasJobsStore.getState();
        jobsStore.startJob(jobId, "配全本 · 多角色配音", "正在逐句合成音轨…");
        message.open({ key, type: "loading", content: "正在配全本，一句一句合成…", duration: 0 });
        void (async () => {
            try {
                const health = (await fetch("/tts/health", { method: "POST", cache: "no-store" })
                    .then((response) => (response.ok ? response.json() : null))
                    .catch(() => null)) as { ready?: boolean } | null;
                const engine = health?.ready ? "cosy" : "edge";
                const result = (await fetch("/tts/script", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: script, engine }),
                }).then((response) => response.json())) as {
                    audio?: string;
                    duration?: number;
                    voices?: Record<string, string>;
                    segments?: Array<{ role: string; text: string; start: number; end: number }>;
                    error?: { message?: string };
                };
                if (!result.audio) throw new Error(result.error?.message || "配全本失败");
                const blob = await (await fetch(result.audio)).blob();
                const audio = await uploadMediaFile(blob, "audio");
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                const center = getCanvasCenter();
                const right = picked.length > 0 ? Math.max(...picked.map((node) => node.position.x + node.width)) + 96 : center.x - spec.width / 2;
                const top = picked.length > 0 ? Math.min(...picked.map((node) => node.position.y)) : center.y - spec.height / 2;
                const audioId = nanoid();
                const sheetId = nanoid();
                const sheet = (result.segments || [])
                    .map((item) => `[${item.start.toFixed(2)}–${item.end.toFixed(2)}] ${item.role}：${item.text}`)
                    .join("\n");
                const cast = Object.entries(result.voices || {}).map(([role, voice]) => `${role} → ${voice}`).join("\n");
                setNodes((prev) => [
                    ...prev,
                    {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: `配全本 · ${Object.keys(result.voices || {}).length} 个角色`,
                        position: { x: right, y: top },
                        width: spec.width,
                        height: spec.height,
                        metadata: audioMetadata(audio),
                    },
                    {
                        ...createCanvasNode(CanvasNodeType.Text, { x: right, y: top + spec.height + 48 }, { content: `【配音表】\n${cast}\n\n【时间轴】\n${sheet}` }),
                        id: sheetId,
                        title: "配音时间轴",
                    },
                ]);
                setConnections((prev) => [
                    ...prev,
                    ...picked.map((node) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: audioId })),
                    { id: nanoid(), fromNodeId: audioId, toNodeId: sheetId },
                ]);
                setSelectedNodeIds(new Set([audioId]));
                setSelectedConnectionId(null);
                const doneMsg = `配好了：${result.segments?.length || 0} 句 / ${Math.round(result.duration || 0)} 秒（${engine === "cosy" ? "本地真人音色" : "Edge 音色"}）`;
                jobsStore.finishJob(jobId, doneMsg, audioId);
                message.success({ key, content: doneMsg, duration: 5 });
            } catch (error) {
                const errMsg = error instanceof Error ? error.message : "配全本失败";
                jobsStore.failJob(jobId, errMsg);
                message.error({ key, content: errMsg, duration: 8 });
            }
        })();
    };

    const promoCanvasImages = useMemo(
        () =>
            nodes
                .filter((node) => node.type === CanvasNodeType.Image && (node.metadata?.content || node.metadata?.storageKey))
                .sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y),
        [nodes],
    );

    const promoInitialSelectedIds = useMemo(
        () => promoCanvasImages.filter((node) => selectedNodeIds.has(node.id)).map((node) => node.id),
        [promoCanvasImages, selectedNodeIds],
    );

    const runPromoFilm = () => {
        setMediaPickerMode("promo");
    };

    const runPoster = () => {
        setMediaPickerMode("poster");
    };

    const executePromoFilm = (pickedItems: PromoFilmItem[]) => {
        if (pickedItems.length < 6) {
            message.warning("至少选 6 张图：牌流正好六拍，最多取前 12 张。");
            return;
        }
        setMediaPickerMode(null);
        const sources = pickedItems.slice(0, 12);
        const key = `guanmo-${Date.now()}`;
        const jobId = `promo-${Date.now()}`;
        const jobsStore = useCanvasJobsStore.getState();
        jobsStore.startJob(jobId, `15 秒片 · ${sources.length} 张图`, "正在把画面送去渲染…");
        message.open({ key, type: "loading", content: "正在把画面送去渲染…", duration: 0 });
        void (async () => {
            try {
                const cards: Array<{ title: string; sub: string; image: string }> = [];
                for (const [index, item] of sources.entries()) {
                    const blob = item.source === "file"
                        ? item.file || null
                        : await readStoredBlob(item.storageKey, item.contentUrl);
                    if (!blob) throw new Error(`第 ${index + 1} 张图读不出来，请重新选择`);
                    const rawTitle = (item.title || "").trim();
                    const generic = !rawTitle || /^(图片|图像|画布图片|生成图片|image)$/i.test(rawTitle);
                    cards.push({
                        title: generic ? `画面 ${index + 1}` : rawTitle.slice(0, 6),
                        sub: `Frame ${String(index + 1).padStart(2, "0")}`,
                        image: await blobToRenderDataUrl(blob),
                    });
                }

                const start = (await fetch("/guanmo/render", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ cards }),
                }).then((response) => response.json())) as { id?: string; error?: { message?: string } };
                if (!start.id) throw new Error(start.error?.message || "渲染任务没能启动");

                let state = "rendering";
                let frames = 0;
                let total = 0;
                while (state === "rendering") {
                    await new Promise((resolve) => setTimeout(resolve, 3000));
                    const status = (await fetch("/guanmo/status", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: start.id }),
                    }).then((response) => response.json())) as { state?: string; frames?: number; total?: number; error?: string };
                    state = status.state || "error";
                    frames = status.frames || 0;
                    total = status.total || 0;
                    if (state === "error") throw new Error(status.error || "渲染失败");
                    const left = total ? Math.max(1, Math.ceil(((total - frames) * 0.4) / 60)) : 6;
                    const progressText = total ? `正在渲染 ${frames}/${total} 帧，还要约 ${left} 分钟` : "正在渲染，还要约 6 分钟";
                    jobsStore.updateJob(jobId, {
                        detail: progressText,
                        progress: total ? Math.min(99, Math.round((frames / total) * 100)) : undefined,
                    });
                    message.open({ key, type: "loading", content: progressText, duration: 0 });
                }

                const response = await fetch(`/guanmo/file?id=${start.id}`);
                if (!response.ok) throw new Error("成片读不出来");
                const video = await uploadMediaFile(await response.blob(), "video");
                const size = fitNodeSize(video.width || 1920, video.height || 1080, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const canvasSourceIds = new Set(sources.filter((item) => item.source === "canvas" && item.nodeId).map((item) => item.nodeId!));
                const canvasSourceNodes = nodes.filter((node) => canvasSourceIds.has(node.id));
                const center = getCanvasCenter();
                const position = canvasSourceNodes.length > 0
                    ? {
                        x: Math.max(...canvasSourceNodes.map((node) => node.position.x + node.width)) + 96,
                        y: Math.min(...canvasSourceNodes.map((node) => node.position.y)),
                    }
                    : {
                        x: center.x - size.width / 2,
                        y: center.y - size.height / 2,
                    };
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: "15 秒片",
                        position,
                        ...size,
                        metadata: videoMetadata(video),
                    },
                ]);
                if (canvasSourceNodes.length > 0) {
                    setConnections((prev) => [...prev, ...canvasSourceNodes.map((node) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: id }))]);
                }
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                jobsStore.finishJob(jobId, `15 秒片已就绪（${size.width}×${size.height}）`, id);
                message.success({
                    key,
                    content: canvasSourceNodes.length > 0
                        ? `成片出来了：${size.width}×${size.height}，已连在这几张图后面`
                        : `成片出来了：${size.width}×${size.height}，已放到画布中央`,
                    duration: 5,
                });
            } catch (error) {
                const errMsg = error instanceof Error ? error.message : "出片失败";
                jobsStore.failJob(jobId, errMsg);
                message.error({ key, content: errMsg, duration: 8 });
            }
        })();
    };

    const runCaption = () => {
        setCaptionDialogOpen(true);
    };

    const executeCaption = ({ audio: audioSource, script, timings, textNodeId }: CaptionConfirmPayload) => {
        if (script.length > 3000) {
            message.warning(`稿子太长了（${script.length} 字），先控制在 3000 字以内。`);
            return;
        }
        setCaptionDialogOpen(false);
        const key = `caption-${Date.now()}`;
        const jobId = `caption-job-${Date.now()}`;
        const jobsStore = useCanvasJobsStore.getState();
        jobsStore.startJob(jobId, "字幕片 · 竖版逐字字幕", "正在读这段音、排字幕…");
        message.open({ key, type: "loading", content: "正在读这段音、排字幕…", duration: 0 });
        void (async () => {
            try {
                const blob = audioSource.source === "file"
                    ? audioSource.file
                    : audioSource.storageKey
                        ? await getMediaBlob(audioSource.storageKey)
                        : await (await fetch(audioSource.contentUrl || "")).blob();
                if (!blob) throw new Error("这条音频读不出来，请重新选择");
                const audio = await new Promise<string>((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result || ""));
                    reader.onerror = () => reject(new Error("音频读不出来"));
                    reader.readAsDataURL(blob);
                });

                const start = (await fetch("/guanmo/caption", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ text: script, audio, style: "paper", ...(timings.length ? { timings } : {}) }),
                }).then((response) => response.json())) as { id?: string; error?: { message?: string } };
                if (!start.id) throw new Error(start.error?.message || "字幕片没能启动");

                let state = "rendering";
                let frames = 0;
                let total = 0;
                while (state === "rendering") {
                    await new Promise((resolve) => setTimeout(resolve, 3000));
                    const status = (await fetch("/guanmo/status", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: start.id }),
                    }).then((response) => response.json())) as { state?: string; frames?: number; total?: number; error?: string };
                    state = status.state || "error";
                    frames = status.frames || 0;
                    total = status.total || 0;
                    if (state === "error") throw new Error(status.error || "出字幕片失败");
                    const left = total ? Math.max(1, Math.ceil(((total - frames) * 0.35) / 60)) : 3;
                    const progressText = total ? `正在出字幕 ${frames}/${total} 帧，还要约 ${left} 分钟` : "正在出字幕，约 3 分钟";
                    jobsStore.updateJob(jobId, {
                        detail: progressText,
                        progress: total ? Math.min(99, Math.round((frames / total) * 100)) : undefined,
                    });
                    message.open({ key, type: "loading", content: progressText, duration: 0 });
                }

                const response = await fetch(`/guanmo/file?id=${start.id}`);
                if (!response.ok) throw new Error("字幕片读不出来");
                const video = await uploadMediaFile(await response.blob(), "video");
                const size = fitNodeSize(video.width || 1080, video.height || 1920, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const anchorNodes = [
                    ...(audioSource.source === "canvas" ? nodes.filter((node) => node.id === audioSource.nodeId) : []),
                    ...(textNodeId ? nodes.filter((node) => node.id === textNodeId) : []),
                ];
                const center = getCanvasCenter();
                const position = anchorNodes.length > 0
                    ? {
                        x: Math.max(...anchorNodes.map((node) => node.position.x + node.width)) + 96,
                        y: Math.min(...anchorNodes.map((node) => node.position.y)),
                    }
                    : {
                        x: center.x - size.width / 2,
                        y: center.y - size.height / 2,
                    };
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Video,
                        title: "字幕片",
                        position,
                        ...size,
                        metadata: videoMetadata(video),
                    },
                ]);
                if (anchorNodes.length > 0) {
                    setConnections((prev) => [...prev, ...anchorNodes.map((node) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: id }))]);
                }
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                const doneMsg = timings.length
                    ? `字幕片出来了：${size.width}×${size.height}，字幕已按配音时间轴精确对齐`
                    : `字幕片出来了：${size.width}×${size.height}，字幕已经按这段音排好`;
                jobsStore.finishJob(jobId, doneMsg, id);
                message.success({ key, content: doneMsg, duration: 5 });
            } catch (error) {
                const errMsg = error instanceof Error ? error.message : "出字幕片失败";
                jobsStore.failJob(jobId, errMsg);
                message.error({ key, content: errMsg, duration: 8 });
            }
        })();
    };

    const runCardset = () => {
        setMediaPickerMode("cardset");
    };

    const executePoster = (result: MediaPickerResult) => {
        const picked = result.items[0];
        if (!picked) {
            message.warning("请先选一张封面底图。");
            return;
        }
        setMediaPickerMode(null);
        const title = (result.title || currentProject?.title || "封面").slice(0, 18);
        const subtitle = (result.subtitle || "").slice(0, 22);
        const key = `poster-${Date.now()}`;
        message.open({ key, type: "loading", content: "正在排版封面…", duration: 0 });
        void (async () => {
            try {
                const blob = picked.source === "file"
                    ? picked.file || null
                    : await readStoredBlob(picked.storageKey, picked.contentUrl);
                if (!blob) throw new Error("这张图读不出来，请重新选择");
                const response = (await fetch("/guanmo/poster", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ image: await blobToRenderDataUrl(blob, 1440), title, subtitle, kicker: currentProject?.title || "灵境画布" }),
                }).then((item) => item.json())) as { id?: string; files?: string[]; error?: { message?: string } };
                if (!response.id || !response.files?.length) throw new Error(response.error?.message || "封面没出来");

                const sourceNode = picked.source === "canvas" && picked.nodeId ? nodes.find((node) => node.id === picked.nodeId) : undefined;
                const center = getCanvasCenter();
                const originX = sourceNode ? sourceNode.position.x + sourceNode.width + 96 : center.x - 180;
                let top = sourceNode ? sourceNode.position.y : center.y - 240;
                const created: CanvasNodeData[] = [];
                for (const [index, name] of response.files.entries()) {
                    const png = await fetch(`/guanmo/poster-file?id=${response.id}&name=${name}`);
                    if (!png.ok) throw new Error(`第 ${index + 1} 张封面读不出来`);
                    const uploaded = await uploadImage(await png.blob());
                    created.push({
                        id: nanoid(),
                        type: CanvasNodeType.Image,
                        title: `封面 · ${["斜卡", "侧栏", "压色", "胶带"][index] || name}`,
                        position: { x: originX, y: top },
                        ...fitNodeSize(uploaded.width, uploaded.height, 360, 480),
                        metadata: imageMetadata(uploaded),
                    });
                    top += 500;
                }
                setNodes((prev) => [...prev, ...created]);
                if (sourceNode) {
                    setConnections((prev) => [...prev, ...created.map((node) => ({ id: nanoid(), fromNodeId: sourceNode.id, toNodeId: node.id }))]);
                }
                setSelectedNodeIds(new Set(created.map((node) => node.id)));
                setSelectedConnectionId(null);
                message.success({ key, content: `出了 ${created.length} 张封面（1080×1440）`, duration: 4 });
            } catch (error) {
                message.error({ key, content: error instanceof Error ? error.message : "出封面失败", duration: 7 });
            }
        })();
    };

    const executeCardset = (pickedItems: PromoFilmItem[]) => {
        if (pickedItems.length < 2) {
            message.warning("至少选 2 张图：第一张当封面，中间是内容，最后一张当收尾。");
            return;
        }
        setMediaPickerMode(null);
        const picks = pickedItems.slice(0, 9);
        const key = `cardset-${Date.now()}`;
        message.open({ key, type: "loading", content: "正在排图文卡…", duration: 0 });
        void (async () => {
            try {
                const cards: Array<{ title: string; body: string; image: string }> = [];
                for (const [index, item] of picks.entries()) {
                    const blob = item.source === "file"
                        ? item.file || null
                        : await readStoredBlob(item.storageKey, item.contentUrl);
                    if (!blob) throw new Error(`第 ${index + 1} 张图读不出来，请重新选择`);
                    const rawTitle = (item.title || "").trim();
                    const generic = !rawTitle || /^(图片|图像|画布图片|生成图片|image)$/i.test(rawTitle);
                    cards.push({
                        title: (generic ? "" : rawTitle).slice(0, 40),
                        body: "",
                        image: await blobToRenderDataUrl(blob, 1440),
                    });
                }

                const response = (await fetch("/guanmo/cardset", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ kicker: currentProject?.title || "灵境画布", cards }),
                }).then((item) => item.json())) as { id?: string; files?: string[]; error?: { message?: string } };
                if (!response.id || !response.files?.length) throw new Error(response.error?.message || "没有生成卡片");

                const sourceIds = new Set(picks.filter((item) => item.source === "canvas" && item.nodeId).map((item) => item.nodeId!));
                const sourceNodes = nodes.filter((node) => sourceIds.has(node.id));
                const center = getCanvasCenter();
                const originX = sourceNodes.length > 0 ? Math.max(...sourceNodes.map((node) => node.position.x + node.width)) + 96 : center.x - 540;
                const originY = sourceNodes.length > 0 ? Math.min(...sourceNodes.map((node) => node.position.y)) : center.y - 260;
                const created: CanvasNodeData[] = [];
                for (const [index, name] of response.files.entries()) {
                    const png = await fetch(`/guanmo/cardset-file?id=${response.id}&name=${name}`);
                    if (!png.ok) throw new Error(`第 ${index + 1} 张卡读不出来`);
                    const uploaded = await uploadImage(await png.blob());
                    created.push({
                        id: nanoid(),
                        type: CanvasNodeType.Image,
                        title: `图文 ${String(index + 1).padStart(2, "0")}`,
                        position: { x: originX + (index % 3) * 380, y: originY + Math.floor(index / 3) * 520 },
                        ...fitNodeSize(uploaded.width, uploaded.height, 360, 480),
                        metadata: imageMetadata(uploaded),
                    });
                }
                setNodes((prev) => [...prev, ...created]);
                setSelectedNodeIds(new Set(created.map((node) => node.id)));
                setSelectedConnectionId(null);
                message.success({ key, content: `出了 ${created.length} 张图文卡（1080×1440）`, duration: 5 });
            } catch (error) {
                message.error({ key, content: error instanceof Error ? error.message : "出图文失败", duration: 7 });
            }
        })();
    };

    const chooseStudio=(next:StudioMode)=>{
        if(next!==autoFilmMode){
            setAutoFilmMode(next);
            setAutoDirectorPlan(null);
            setBoardCards([]);
            if(next==="product" && autoSegments>6) setAutoSegments(4);
        }
        setAutoFilmOpen(true);
    };
    const studioOpened = useRef("");
    useEffect(()=>{
        if (!projectLoaded || studioOpened.current===projectId) return;
        const mode=searchParams.get("studio");
        if(mode==="story"||mode==="product"||mode==="music"){
            studioOpened.current=projectId;
            chooseStudio(mode);
            const url=new URL(window.location.href);
            url.searchParams.delete("studio");
            window.history.replaceState(window.history.state,"",url.href);
        }
    },[projectLoaded,projectId,searchParams]);

    const handleViewportChange = useCallback((next: ViewportTransform) => {
        setViewport(next);
        setContextMenu(null);
    }, []);
    const readCanvasScale = useCallback(() => viewportRef.current.k, []);
    const selectConnection = useCallback((id: string) => {
        setSelectedConnectionId(id);
        setSelectedNodeIds(new Set());
        setContextMenu(null);
    }, []);
    const openConnectionMenu = useCallback((event: ReactMouseEvent, id: string) => {
        setSelectedConnectionId(id);
        setSelectedNodeIds(new Set());
        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId: id });
    }, []);
    // 框选时画布即时高亮，侧栏在松开后同步，避免每帧重绘整份素材列表。
    const sidebarSelection = selectionBox ? selectionBox.initialSelectedNodeIds : null;
    const sidebarIds = useMemo(() => sidebarSelection && new Set(sidebarSelection), [sidebarSelection]) ?? selectedNodeIds;
    const sidePanel = useMemo(() => (
        <CanvasSidePanel key={projectId} nodes={nodes} selectedNodeIds={sidebarIds} onFocusNode={focusNode} onPreviewNode={setPreviewNodeId} onHoverNode={setHoverPreviewNodeId} onInsertAsset={handleAssetInsert} onPublishVideo={(node, platforms) => { setPublishPlatforms(platforms); setPublishVideoNode(node); }} />
    ), [projectId, nodes, sidebarIds, focusNode, handleAssetInsert]);

    if (!projectLoaded) return <CanvasRefreshShell />;

    return (
        <main className="flex h-full min-h-0 overflow-hidden" style={{ background: theme.canvas.background, color: theme.node.text }}>
            {sidePanel}
            <section className="relative min-w-0 flex-1 overflow-hidden">
                <CanvasTopBar
                    title={currentProject?.title || t("canvas.projectPage.untitledCanvas")}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    onHome={() => navigate("/")}
                    onProjects={() => navigate("/canvas")}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onExportProject={exportCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onOpenPlugins={() => setPluginManagerOpen(true)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    agentOpen={agentPanelOpen}
                    compactAgentStatus={{ connected: localAgentConnected, enabled: localAgentEnabled, activity: localAgentActivity }}
                    onToggleAgent={toggleAgentPanel}
                    projects={projectOptions}
                    activeProjectId={projectId}
                    onSwitchProject={(id) => navigate(`/canvas/${id}`)}
                />

                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={handleViewportChange}
                    onCanvasMouseDown={(event) => {
                        if (!referencePickerNodeId) handleCanvasMouseDown(event);
                    }}
                    onCanvasDeselect={referencePickerNodeId ? undefined : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={preventCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", zIndex: 0 }}>
                        {visibleConnections.map(({ connection, from, to }) => (
                            <ConnectionPath
                                key={connection.id}
                                connection={connection}
                                from={from}
                                to={to}
                                active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                animated={(visibleConnections.length <= 40 && viewport.k >= 0.45) || selectedConnectionId === connection.id}
                                onSelect={selectConnection}
                                onContextMenu={openConnectionMenu}
                            />
                        ))}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={node}
                            scale={dialogNodeId === node.id || node.type === CanvasNodeType.Image || !nativeNodeTypes.has(node.type) ? viewport.k : 1}
                            readCanvasScale={readCanvasScale}
                            videoPreviewFallback={posterFallbacks.has(node.id) && posterFallbacks.get(node.id) === node.metadata?.content}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            referenceSelectionState={!referencePickerNodeId ? undefined : node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node, nodes) ? "disabled" : "available"}
                            showPanel={!isNodeResizing && dialogNodeId === node.id && !selectionBox && !getNodeDefinition(node.type)?.hidePanel}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={expandedBatchNodeIds.has(node.id)}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || EMPTY_REFERENCES}
                            pluginHost={pluginHost}
                            registryVersion={nodeRegistryVersion}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeContentPanel}
                            onMouseDown={handleNodeMouseDown}
                            onSelectCapture={handleNodeSelectCapture}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResizeStart={handleNodeResizeStart}
                            onResize={handleNodeResize}
                            onResizeEnd={handleNodeResizeEnd}
                            onContentChange={handleNodeContentChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onDuplicateBatchImage={duplicateBatchImage}
                            onDownloadBatchImage={downloadBatchImage}
                            onRetryBatchImage={retryBatchImage}
                            onDeleteBatchImage={deleteBatchImage}
                            onRetry={handleNodeRetry}
                            onViewImage={handleNodeViewImage}
                            onSelectReference={selectNodeReference}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeOpacity={0.55} strokeWidth={1 / viewport.k} strokeDasharray={`${6 / viewport.k} ${4 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} scale={viewport.k} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            scale={viewport.k}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                {referencePickerNodeId ? <button type="button" className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg backdrop-blur" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }} onClick={exitNodeReferenceSelection}>{t("canvas.references.selectingHint")}</button> : null}

                <div
                    className="pointer-events-none absolute inset-0 z-[80] flex items-center justify-center transition-opacity duration-200 ease-out"
                    style={{ background: `color-mix(in srgb, ${theme.canvas.background} 76%, transparent)`, opacity: showHoverPreview ? 1 : 0 }}
                >
                    <div
                        className="flex flex-col overflow-hidden rounded-2xl border transition-transform duration-200 ease-out"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, boxShadow: "0 24px 60px rgba(0,0,0,.32)", transform: showHoverPreview ? "scale(1)" : "scale(0.95)" }}
                    >
                        {retainedPreview ? (
                            <>
                                <div className="max-w-full truncate px-3.5 py-2 text-sm font-medium" style={{ color: theme.node.text }}>
                                    {retainedPreview.title || t(retainedPreview.video ? "assets.kinds.video" : "assets.kinds.image")}
                                </div>
                                <div className="overflow-hidden" style={{ width: retainedPreview.width, height: retainedPreview.height }}>
                                    {retainedPreview.video ? <video src={retainedPreview.src} muted playsInline preload="metadata" className="size-full object-contain" /> : <img src={retainedPreview.src} alt={retainedPreview.title} className="size-full object-contain" />}
                                </div>
                            </>
                        ) : null}
                    </div>
                </div>

                {continueBackground ? (
                    <div className="fixed bottom-6 right-6 z-[95] flex items-center gap-3 rounded-xl border px-4 py-3 shadow-xl" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}>
                        <div className="text-sm">尾帧续接 {continueBackground.done}/{continueBackground.total} 段</div>
                        <Button size="small" onClick={() => { continueVideoStopRef.current = true; message.info("将在当前段完成后停止"); }}>停止</Button>
                    </div>
                ) : null}

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || isNodeResizing || nodeImageSettingsOpen || Boolean(referencePickerNodeId) || expandedBatchNodeIds.has(toolbarNode?.id || "") ? null : toolbarNode}
                    viewport={viewport}
                    onAddSubtitle={openSubtitleDialog}
                    onAutoBgmVideo={(node) => {
                        if (!node.metadata?.content) {
                            message.warning("这个节点还没有视频");
                            return;
                        }
                        setFilmDialog((prev) => ({
                            ...prev,
                            open: true,
                            videoIds: [node.id],
                            audioId: null,
                            audioTitle: "自动匹配免费配乐",
                            ratio: "keep",
                            transition: 0,
                            burnSubtitles: false,
                            autoBgm: true,
                        }));
                    }}
                    onAudioToText={audioNodeToText}
                    onSpeakText={(node) => {
                        // 「开口」：文本节点直接出声。走的是生成音频那条现成链路
                        // （新音频节点建在右侧、自动连线、加载态与失败原因都有），不另写一套。
                        const text = (node.metadata?.content || "").trim();
                        if (!text) {
                            message.warning("这个文本节点还是空的，先写点内容再开口。");
                            return;
                        }
                        void handleGenerateNode(node.id, "audio", text);
                    }}
                    onRemakeVideo={(node) => {
                        if (!remakeVideoBusy) {
                            setRemakeVideoNode(node);
                            remakeUploadId.current = null;
                            // 以前比例固定跟着上次保存的 16:9，竖屏源视频会被强行做成横屏，
                            // 画面整个对不上原片。打开时按源视频真实宽高推断最接近的比例。
                            const width = node.metadata?.naturalWidth || node.width;
                            const height = node.metadata?.naturalHeight || node.height;
                            if (width > 0 && height > 0) setRemakeVideoRatio(inferVideoRatio(`${Math.round(width)}x${Math.round(height)}`));
                        }
                        setRemakeVideoVisible(true);
                    }}
                    onSplitScenes={async (node) => {
                        if (!node.metadata?.content) return;
                        const notice = message.loading({ content: "正在检测并拆分镜头，请勿刷新页面…", duration: 0 });
                        try {
                            const source = await fetch(node.metadata.content); if (!source.ok) throw new Error("无法读取视频");
                            const response = await fetch("/local-depth/scenes", { method: "POST", headers: { "X-Canvas-Local": "1", "Content-Type": "application/octet-stream" }, body: await source.blob() });
                            if (!response.ok) throw new Error("镜头拆分失败，请检查视频文件和磁盘空间。");
                            const data = await response.json() as { scenes: Array<{ start: number; end: number; video: string; image: string }> };
                            const items: CanvasNodeData[] = [], links: CanvasConnection[] = [];
                            const x = Math.max(...nodesRef.current.map((item) => item.position.x + item.width), node.position.x + node.width) + 96;
                            for (const [index, scene] of data.scenes.entries()) {
                                const frame = await uploadImage(`data:image/jpeg;base64,${scene.image}`);
                                const video = await uploadMediaFile(await (await fetch(`data:video/mp4;base64,${scene.video}`)).blob(), "video");
                                const frameId = nanoid(), videoId = nanoid(), textId = nanoid(), configId = nanoid(), y = node.position.y + index * (Math.max(node.height, 240) + 80);
                                items.push({ id: textId, type: CanvasNodeType.Text, title: `镜头 ${index + 1} · 复刻提示词`, position: { x, y }, width: 340, height: 240, metadata: { content: `逐镜头精准复刻参考视频的这一段，输出与原片同构的实拍级画面。\n【主体】保持人物实际可见的外观、发型、服装、配饰和道具一致，不更换人物、不改服装。原片人脸打码、模糊、戴头套或面罩时，保留相同遮挡，不要求展示或还原被遮挡的五官。\n【表演】动作轨迹、姿态、走位方向、手势、表情与视线变化逐帧对齐原片，动作的开始和结束时间点一致。\n【镜头】机位高度与角度、景别、构图、焦段感，运镜方式及其速度和方向与原片一致；本段内不新增剪辑点或转场。\n【环境】场景布局、背景元素、前景遮挡、天气与时间段与原片一致。\n【光影质感】光源方向、明暗反差、色温色调、饱和度、景深虚化与画面质感与原片一致，保持真实摄影质感。\n【节奏】动作速度与整体节奏和原片一致，时长与本段相同，首尾画面与原片对应。\n【禁止】不添加原片没有的人物、物品、文字、字幕、水印、特效或情节；画面不出现黑边、拉伸或变形。\n【对白】原片如有台词或旁白，内容照原片说，使用自然清楚的标准普通话，语气和情绪跟原片一致，不要播音腔。`, status: NODE_STATUS_SUCCESS } });
                                items.push({ id: frameId, type: CanvasNodeType.Image, title: `镜头 ${index + 1} · 首帧`, position: { x: x + 420, y }, width: 340, height: 240, metadata: imageMetadata(frame) });
                                items.push({ id: configId, type: CanvasNodeType.Config, title: `镜头 ${index + 1} · 复刻配置`, position: { x: x + 840, y }, width: 340, height: 240, metadata: { status: "idle", generationMode: "video", videoMode: "reference", composerContent: `@[node:${textId}]\n@[node:${videoId}]`, prompt: `@[node:${textId}]\n@[node:${videoId}]` } });
                                items.push({ id: videoId, type: CanvasNodeType.Video, title: `镜头 ${index + 1} · 原片段`, position: { x: x + 1260, y }, width: node.width, height: node.height, metadata: { content: video.url, storageKey: video.storageKey, bytes: video.bytes, mimeType: video.mimeType, status: NODE_STATUS_SUCCESS } });
                                links.push({ id: nanoid(), fromNodeId: node.id, toNodeId: videoId }, { id: nanoid(), fromNodeId: textId, toNodeId: configId }, { id: nanoid(), fromNodeId: videoId, toNodeId: configId });
                            }
                            setNodes((prev) => [...prev, ...items]); setConnections((prev) => [...prev, ...links]); message.success(`已拆分 ${items.length / 4} 个镜头，请检查切点并补充分镜。`);
                        } catch (error) { message.error(error instanceof Error ? error.message : "镜头拆分失败"); } finally { notice(); }
                    }}
                    onPublishVideo={(node) => { setPublishPlatforms(undefined); setPublishVideoNode(node); }}
                    onUpscaleVideo={(node) => setUpscaleVideoNode(node)}
                    onDepthVideo={async (node) => {
                        if (!node.metadata?.content) return;
                        const id = nanoid();
                        const x = Math.max(...nodesRef.current.map((item) => item.position.x + item.width), node.position.x + node.width) + 96;
                        const child: CanvasNodeData = { id, type: CanvasNodeType.Video, title: `${node.title || "视频"} · 深度`, position: { x, y: node.position.y }, width: node.width, height: node.height, metadata: { status: NODE_STATUS_LOADING } };
                        setNodes((prev) => [...prev, child]); setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                        try {
                            const source = await fetch(node.metadata.content);
                            if (!source.ok) throw new Error("无法读取源视频");
                            const response = await fetch("/local-depth/video", { method: "POST", headers: { "X-Canvas-Local": "1", "Content-Type": "application/octet-stream" }, body: await source.blob() });
                            if (!response.ok) { const detail = await response.json().catch(() => ({})); throw new Error(detail.error || "深度解析失败"); }
                            const result = await uploadMediaFile(await response.blob(), "video");
                            setNodes((prev) => prev.map((item) => item.id === id ? { ...item, metadata: { ...item.metadata, content: result.url, storageKey: result.storageKey, mimeType: result.mimeType, bytes: result.bytes, status: NODE_STATUS_SUCCESS } } : item));
                            message.success("深度视频已生成");
                        } catch (error) { setNodes((prev) => prev.map((item) => item.id === id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: error instanceof Error ? error.message : "深度解析失败" } } : item)); }
                    }}
                    onContinueVideo={(node) => { if (continueBackground) { message.info("后台还在续接，等它完成再开新任务。"); return; } setContinueVideoStory(""); setContinueVideoAnalysis(""); setContinueVideoScripts([]); setContinueVideoNode(node); }}
                    extraTools={toolbarNode ? buildNodeToolbarItems(toolbarNode) : undefined}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onRunStoryboard={runStoryboardFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onMaskEdit={(node) => setMaskEditNodeId(node.id)}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={handleNodeViewImage}
                    onReversePrompt={createImageReversePromptNodes}
                    onReverseVideoPrompt={createVideoReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onUngroup={(node) => ungroupSelection(new Set([node.id]))}
                />

                {hasMultipleSelectedNodes && !selectionBox ? (
                    <CanvasSelectionToolbar
                        onAlign={alignSelectedNodes}
                        onDistribute={distributeSelectedNodes}
                        canStitch={selectedNodes.filter((node) => node.type === CanvasNodeType.Video).length >= 2}
                        onStitch={stitchSelectedVideos}
                        onOneClickFilm={oneClickFilm}
                        hasAudioInSelection={selectedNodes.some((node) => node.type === CanvasNodeType.Audio && node.metadata?.content)}
                        onBeatSync={beatSyncedFilm}
                        canBatchFilm={selectedNodes.filter((node) => node.type === CanvasNodeType.Config && (node.metadata?.generationMode || "video") === "video").length >= 1}
                        onBatchFilm={batchFilm}
                        canPromoFilm={studioReady}
                        onVoiceScript={runVoiceScript}
                        onCaption={runCaption}
                        onPromoFilm={runPromoFilm}
                        onCardset={runCardset}
                        canCheckConsistency={selectedNodes.filter((node) => node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video).length >= 2}
                        onCheckConsistency={checkShotConsistency}
                        nodes={selectedNodes}
                        viewport={viewport}
                        showToolbar={!isNodeDragging && !isNodeResizing}
                        canGroup={canGroupSelection}
                        canUngroup={canUngroupSelection}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                    />
                ) : null}

                <ShotConsistencyModal
                    open={consistency.open}
                    loading={consistency.loading}
                    rows={consistency.rows}
                    onClose={() => setConsistency((prev) => ({ ...prev, open: false }))}
                    onFocus={(nodeId) => {
                        const target = nodesRef.current.find((node) => node.id === nodeId);
                        if (!target) return;
                        focusNode(nodeId);
                    }}
                    onRedo={(nodeId) => {
                        const target = nodesRef.current.find((node) => node.id === nodeId);
                        if (!target) return;
                        setConsistency((prev) => ({ ...prev, open: false }));
                        void handleRetryNode(target);
                    }}
                />

                <Modal
                    open={filmDialog.open}
                    onCancel={() => setFilmDialog((prev) => ({ ...prev, open: false }))}
                    title={filmDialog.videoIds.length === 1 ? "视频自动配乐" : "一键成片"}
                    centered
                    width={560}
                    okText={filmDialog.videoIds.length === 1 ? "开始配乐" : "开始合成"}
                    onOk={() => void runOneClickFilm()}
                    destroyOnHidden
                >
                    <p className="mb-3 text-xs text-stone-500">
                        {filmDialog.videoIds.length === 1
                            ? "为这条视频自动匹配或叠加背景音乐（说话自动压低音乐音量），生成带配乐的新视频节点。"
                            : `${filmDialog.videoIds.length} 段视频，按画布从左到右拼接。音乐：${filmDialog.audioTitle}。`}
                    </p>

                    <div className="mb-3 text-xs text-stone-500">画幅</div>
                    <Radio.Group value={filmDialog.ratio} onChange={(event) => setFilmDialog((prev) => ({ ...prev, ratio: event.target.value as TimelineRatio }))} optionType="button" buttonStyle="solid" size="small">
                        <Radio.Button value="9:16">竖屏 9:16</Radio.Button>
                        <Radio.Button value="keep">保持原比例</Radio.Button>
                        <Radio.Button value="1:1">方形 1:1</Radio.Button>
                        <Radio.Button value="16:9">横屏 16:9</Radio.Button>
                    </Radio.Group>

                    {filmDialog.videoIds.length > 1 ? (
                        <div className="mt-4 mb-2 flex items-center gap-3 text-xs text-stone-500">
                            <span className="flex items-center gap-2">
                                转场
                                <Switch size="small" checked={filmDialog.transition > 0} onChange={(checked) => setFilmDialog((prev) => ({ ...prev, transition: checked ? 0.3 : 0 }))} />
                            </span>
                            <Select
                                size="small"
                                value={filmDialog.transitionStyle}
                                disabled={!filmDialog.transition}
                                style={{ width: 104 }}
                                onChange={(value) => setFilmDialog((prev) => ({ ...prev, transitionStyle: value }))}
                                options={[
                                    { value: "fade", label: "淡化" },
                                    { value: "fadeblack", label: "黑场过渡" },
                                    { value: "fadewhite", label: "闪白" },
                                    { value: "slideleft", label: "左滑" },
                                    { value: "slideup", label: "上推" },
                                    { value: "circleopen", label: "圆形展开" },
                                    { value: "dissolve", label: "溶解" },
                                    { value: "wipeleft", label: "擦除" },
                                    { value: "pixelize", label: "像素化" },
                                    { value: "smoothleft", label: "平滑左移" },
                                ]}
                            />
                            <Select
                                size="small"
                                value={filmDialog.transition ? String(filmDialog.transition) : "0"}
                                disabled={!filmDialog.transition}
                                style={{ width: 72 }}
                                onChange={(value) => setFilmDialog((prev) => ({ ...prev, transition: Number(value) }))}
                                options={[
                                    { value: "0", label: "无" },
                                    { value: "0.3", label: "0.3s" },
                                    { value: "0.5", label: "0.5s" },
                                    { value: "0.8", label: "0.8s" },
                                ]}
                            />
                        </div>
                    ) : null}

                    <div className="mb-1 flex items-center gap-3 text-xs text-stone-500">
                        <span className="flex items-center gap-2">
                            烧字幕
                            <Switch size="small" checked={filmDialog.burnSubtitles} onChange={(checked) => setFilmDialog((prev) => ({ ...prev, burnSubtitles: checked }))} />
                        </span>
                        <Select
                            size="small"
                            value={filmDialog.subtitleStyle}
                            disabled={!filmDialog.burnSubtitles}
                            style={{ width: 96 }}
                            onChange={(value) => setFilmDialog((prev) => ({ ...prev, subtitleStyle: value }))}
                            options={[
                                { value: "outline", label: "经典描边" },
                                { value: "bar", label: "底条" },
                                { value: "punch", label: "大字" },
                                { value: "yellow", label: "黄字" },
                                { value: "minimal", label: "细字" },
                            ]}
                        />
                    </div>

                    {filmDialog.audioId ? (
                        <div className="mt-2 space-y-1">
                            <div className="mb-1 flex items-center gap-2 text-xs text-stone-500">
                                <span>音频循环铺满整片（配音/旁白建议关闭）</span>
                                <Switch size="small" checked={filmDialog.loopMusic} onChange={(checked) => setFilmDialog((prev) => ({ ...prev, loopMusic: checked }))} />
                            </div>
                            <label className="block text-[11px] text-stone-500">
                                音乐音量 {filmDialog.musicVolume}%
                                <Slider min={0} max={100} value={filmDialog.musicVolume} onChange={(value) => setFilmDialog((prev) => ({ ...prev, musicVolume: value }))} tooltip={{ formatter: (value) => `${value}%` }} />
                            </label>
                            <label className="block text-[11px] text-stone-500">
                                说话时压低 {filmDialog.duckDepth} dB
                                <Slider min={0} max={24} value={filmDialog.duckDepth} onChange={(value) => setFilmDialog((prev) => ({ ...prev, duckDepth: value }))} tooltip={{ formatter: (value) => (value ? `${value} dB` : "不压") }} />
                            </label>
                        </div>
                    ) : (
                        <div className="mt-2 space-y-2 rounded-lg border border-stone-200/70 p-2.5 dark:border-white/10">
                            <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                                <span>自动匹配免费电影配乐（说话自动压低音乐）</span>
                                <Switch size="small" checked={filmDialog.autoBgm} onChange={(checked) => setFilmDialog((prev) => ({ ...prev, autoBgm: checked }))} />
                            </div>
                            {filmDialog.autoBgm ? (
                                <>
                                    <div className="flex items-center gap-2 text-xs text-stone-500">
                                        <span>配乐风格</span>
                                        <Select
                                            size="small"
                                            value={filmDialog.autoBgmStyle}
                                            style={{ width: 210 }}
                                            onChange={(value) => setFilmDialog((prev) => ({ ...prev, autoBgmStyle: value }))}
                                            options={[
                                                { value: "auto", label: "智能看片选乐（按视频画面自动识别）" },
                                                { value: "悬疑", label: "悬疑谍战" },
                                                { value: "古风", label: "古风权谋" },
                                                { value: "科幻", label: "科幻太空" },
                                                { value: "动作", label: "动作燃向" },
                                                { value: "治愈", label: "都市治愈" },
                                                { value: "反转", label: "紧张反转" },
                                                { value: "咖啡馆", label: "爵士轻音乐" },
                                            ]}
                                        />
                                    </div>
                                    <label className="block text-[11px] text-stone-500">
                                        音乐音量 {filmDialog.musicVolume}%
                                        <Slider min={0} max={100} value={filmDialog.musicVolume} onChange={(value) => setFilmDialog((prev) => ({ ...prev, musicVolume: value }))} tooltip={{ formatter: (value) => `${value}%` }} />
                                    </label>
                                    <label className="block text-[11px] text-stone-500">
                                        说话时压低 {filmDialog.duckDepth} dB
                                        <Slider min={0} max={24} value={filmDialog.duckDepth} onChange={(value) => setFilmDialog((prev) => ({ ...prev, duckDepth: value }))} tooltip={{ formatter: (value) => (value ? `${value} dB` : "不压") }} />
                                    </label>
                                </>
                            ) : (
                                <p className="text-[11px] text-stone-400">未开启自动配乐，本次保留原片声音。</p>
                            )}
                        </div>
                    )}
                </Modal>

                {subtitleEditorTarget&&<SubtitleEditor key={subtitleEditorTarget.nodeId} track={subtitleEditorTarget.track} title={subtitleEditorTarget.title} onCancel={()=>setSubtitleEditorTarget(null)} onSave={(cues,copy)=>saveSubtitleEdit(subtitleEditorTarget.nodeId,cues,copy)}/>}
                <Modal
                    open={subtitleDialog.open}
                    onCancel={() => setSubtitleDialog((prev) => ({ ...prev, open: false }))}
                    title="提取／翻译字幕"
                    centered
                    width={620}
                    styles={{body:{maxHeight:"70vh",overflowY:"auto",paddingRight:4}}}
                    okText={subtitleDialog.running ? "识别中…" : "开始处理"}
                    okButtonProps={{ loading: subtitleDialog.running, disabled: (subtitleDialog.mode === "translate" || subtitleDialog.mode === "burn") && subtitleDialog.bilingual && subtitleDialog.secondaryLanguage === "custom" && !subtitleDialog.secondaryCustom.trim() }}
                    onOk={() => {
                        const target = subtitleDialog.node;
                        if (!target) return;
                        setSubtitleDialog((prev) => ({ ...prev, open: false }));
                        void addSubtitleToVideo(target, subtitleDialog.ratio, subtitleDialog.appearance.style, subtitleDialog.mode, subtitleDialog.targetLanguage, subtitleDialog.source, subtitleDialog.languages, subtitleDialog.keepSrt, subtitleDialog.pace, subtitleDialog.bilingual, subtitleDialog.secondaryLanguage === "custom" ? subtitleDialog.secondaryCustom.trim() : subtitleDialog.secondaryLanguage, subtitleDialog.appearance);
                    }}
                >
                    <p className="mb-3 text-xs text-stone-500">默认把混合语种对白逐段自动识别、翻译成简体中文后直接烧录到视频。翻译仅向配置的文本模型发送字幕文字，不发送视频。</p>
                    <Radio.Group value={subtitleDialog.mode} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, mode: event.target.value as SubtitleMode }))} optionType="button" buttonStyle="solid">
                        <Radio.Button value="original">提取原文 SRT</Radio.Button>
                        <Radio.Button value="translate">提取并翻译</Radio.Button>
                        <Radio.Button value="burn">翻译并烧录</Radio.Button>
                        <Radio.Button value="originalBurn">原文烧录</Radio.Button>
                    </Radio.Group>
                    <div className="mt-4 mb-2 text-xs text-stone-500">字幕来源</div>
                    <Radio.Group value={subtitleDialog.source} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, source: event.target.value }))} optionType="button">
                        <Radio.Button value="auto">自动（优先字幕轨）</Radio.Button>
                        <Radio.Button value="audio">识别视频对白</Radio.Button>
                    </Radio.Group>
                    <div className="mt-4 mb-2 text-xs text-stone-500">对白语种（每段自动判断）</div>
                    <Radio.Group value={subtitleDialog.languages} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, languages: event.target.value }))} optionType="button">
                        <Radio.Button value="zh,ko,fr,ja">中韩法日混合</Radio.Button>
                        <Radio.Button value="">全部语种自动识别</Radio.Button>
                    </Radio.Group>
                    {(subtitleDialog.mode === "translate" || subtitleDialog.mode === "burn") && <div className="mt-4">
                        <div className="mb-2 text-xs text-stone-500">{subtitleDialog.bilingual ? "上行字幕语言" : "目标语言"}</div>
                        <Input value={subtitleDialog.targetLanguage} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, targetLanguage: event.target.value }))} placeholder="简体中文，例如英语、日语、韩语" />
                        <label className="mt-3 flex items-center gap-2 text-xs text-stone-500"><Switch size="small" checked={subtitleDialog.bilingual} onChange={(checked) => setSubtitleDialog((prev) => ({ ...prev, bilingual: checked }))} /> 双语字幕（上行＋下行同步）</label>
                        {subtitleDialog.bilingual && <div className="mt-2">
                            <div className="mb-2 text-xs text-stone-500">下行第二语言</div>
                            <Select className="w-full" value={subtitleDialog.secondaryLanguage} onChange={(value) => setSubtitleDialog((prev) => ({ ...prev, secondaryLanguage: value }))} options={[
                                { value: "source", label: "各段原声语言（混合原文）" },
                                { value: "英语", label: "全部英语" },
                                { value: "韩语", label: "全部韩语" },
                                { value: "日语", label: "全部日语" },
                                { value: "法语", label: "全部法语" },
                                { value: "custom", label: "其他语言" },
                            ]} />
                            {subtitleDialog.secondaryLanguage === "custom" && <Input className="mt-2" value={subtitleDialog.secondaryCustom} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, secondaryCustom: event.target.value }))} placeholder="输入第二语言，例如西班牙语" />}
                        </div>}
                    </div>}
                    {(subtitleDialog.mode === "burn" || subtitleDialog.mode === "originalBurn") && <div className="mt-4">
                    <label className="mb-3 flex items-center gap-2 text-xs text-stone-500"><Switch size="small" checked={subtitleDialog.keepSrt} onChange={(checked) => setSubtitleDialog((prev) => ({ ...prev, keepSrt: checked }))} /> 同时保留字幕 SRT 节点</label>
                    <div className="mb-2 text-xs text-stone-500">字幕节奏</div>
                    <Radio.Group className="mb-4" value={subtitleDialog.pace} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, pace: event.target.value }))} optionType="button">
                        <Radio.Button value="short">短句依次显示（推荐）</Radio.Button>
                        <Radio.Button value="whole">整句显示</Radio.Button>
                    </Radio.Group>
                    <p className="mb-3 text-xs text-stone-500">画幅决定字幕落在什么尺寸的画面上：选「保持原比例」就完全不裁剪。</p>
                    <Radio.Group value={subtitleDialog.ratio} onChange={(event) => setSubtitleDialog((prev) => ({ ...prev, ratio: event.target.value as SubtitleRatio }))} optionType="button" buttonStyle="solid">
                        <Radio.Button value="keep">保持原比例</Radio.Button>
                        <Radio.Button value="9:16">竖屏 9:16</Radio.Button>
                        <Radio.Button value="1:1">方形 1:1</Radio.Button>
                        <Radio.Button value="16:9">横屏 16:9</Radio.Button>
                    </Radio.Group>
                    <SubtitleAppearancePanel value={subtitleDialog.appearance} onChange={(appearance) => setSubtitleDialog(prev=>({...prev,appearance}))} bilingual={subtitleDialog.bilingual && subtitleDialog.mode === "burn"} secondaryLanguage={subtitleDialog.secondaryLanguage === "custom" ? subtitleDialog.secondaryCustom.trim() : subtitleDialog.secondaryLanguage} videoUrl={subtitleDialog.node?.metadata?.content} ratio={subtitleDialog.ratio === "9:16" ? 9/16 : subtitleDialog.ratio === "1:1" ? 1 : subtitleDialog.ratio === "16:9" ? 16/9 : (subtitleDialog.node?.metadata?.naturalWidth || 1920)/(subtitleDialog.node?.metadata?.naturalHeight || 1080)}/>
                    </div>}
                </Modal>

                {selectedNodeIds.size > 1 ? (
                    <div
                        className="absolute bottom-24 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full border px-3 py-1.5 text-xs shadow-lg backdrop-blur"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <span className="font-medium">已选 {selectedNodeIds.size} 个节点</span>
                        <span className="opacity-45">Ctrl / ⌘ + 点击可加选，Delete 直接删</span>
                        <button
                            type="button"
                            className="rounded-full bg-red-500/90 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-red-600"
                            onClick={() => deleteNodes(new Set(selectedNodeIds))}
                        >
                            删除
                        </button>
                        <button
                            type="button"
                            className="rounded-full px-2 py-1 text-[11px] opacity-60 transition hover:opacity-100"
                            onClick={() => { setSelectedNodeIds(new Set()); setToolbarNodeId(null); }}
                        >
                            取消选择
                        </button>
                    </div>
                ) : null}

                {!nodes.length && showStudio && !autoFilmOpen && <StartStudio choose={chooseStudio} close={()=>setShowStudio(false)}/>}
                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    onFocusSelected={focusSelectedNode}
                    onOrganize={() => {
                        const selectedGroups = new Set(nodesRef.current.filter((node) => node.type === CanvasNodeType.Group && selectedNodeIds.has(node.id)).map((node) => node.id));
                        const next = organizeLayout(nodesRef.current, connectionsRef.current, selectedGroups);
                        if (!next) { message.info("至少需要两个可整理节点（支持组内节点）。"); return; }
                        setNodes(next);
                        // 视图按"整块画布"取全貌：只按被移动的节点取景，没动的节点会被挤出屏幕，
                        // 看上去就像"东西都没了"。
                        const all = next.filter((node) => (!selectedGroups.size || selectedGroups.has(node.id)) && Number.isFinite(node.position.x) && Number.isFinite(node.position.y));
                        if (all.length) {
                            const left = Math.min(...all.map((node) => node.position.x));
                            const right = Math.max(...all.map((node) => node.position.x + (node.width || 0)));
                            const top = Math.min(...all.map((node) => node.position.y));
                            const bottom = Math.max(...all.map((node) => node.position.y + (node.height || 0)));
                            const padding = 80;
                            const fit = Math.min(size.width / Math.max(1, right - left + padding * 2), size.height / Math.max(1, bottom - top + padding * 2), 1);
                            const scale = fit > 0 ? fit : viewportRef.current.k;
                            // viewport.x/y 是平移量：screen = canvas * k + viewport，所以要让内容中心落在屏幕中心，得反着算
                            setViewport({
                                x: size.width / 2 - ((left + right) / 2) * scale,
                                y: size.height / 2 - ((top + bottom) / 2) * scale,
                                k: scale,
                            });
                        }
                        // 撤销走画布自带的撤销栈（工具条 ↶ / Ctrl+Z），实测能回到整理前：
                        // 之前在这里塞过提示条里的「撤销」按钮，点了不生效，已经去掉，避免给假按钮。
                        message.open({ type: "success", key: "canvas-organize", content: "已整理并按全貌缩放（Ctrl+Z 可撤销）" });
                    }}
                    onTasks={() => setTasksOpen(true)}
                    taskCount={batchQueueCount + canvasTasks.running.length + canvasTasks.paused.length}
                    onCharacters={() => setCharactersOpen(true)}
                    onFilmRemix={() => openFilmRemix()}
                    onFlowMusic={() => setFlowMusicOpen(true)}
                    onFreeBgm={() => setFreeBgmOpen(true)}
                    onAutoShortFilm={() => setAutoFilmOpen(true)}
                    onSmartNextStep={() => {
                        const picked = nodes.filter((node) => selectedNodeIds.has(node.id));
                        const configCount = picked.filter((node) => node.type === CanvasNodeType.Config).length;
                        const videoCount = picked.filter((node) => node.type === CanvasNodeType.Video && Boolean(node.metadata?.content)).length;
                        const imageCount = picked.filter((node) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content)).length;
                        const textCount = picked.filter((node) => node.type === CanvasNodeType.Text && (node.metadata?.content || "").trim()).length;
                        const audioCount = picked.filter((node) => node.type === CanvasNodeType.Audio && Boolean(node.metadata?.content)).length;
                        if (configCount) {
                            void batchFilm();
                            return;
                        }
                        if (videoCount) {
                            openFilmRemix();
                            return;
                        }
                        if (imageCount >= 2) {
                            runCardset();
                            return;
                        }
                        if (textCount && audioCount) {
                            runCaption();
                            return;
                        }
                        if (textCount) {
                            runVoiceScript();
                            return;
                        }
                        setAutoFilmOpen(true);
                    }}
                    canPromoFilm={studioReady}
                    onSpeakSelection={() => {
                        // 「开口」：选中的文本节点各自念一遍。串行跑，一是本机语音本来就单实例排队，
                        // 二是失败时错误顺序能对上节点顺序。走的是现成的生成音频链路。
                        const picked = nodes.filter((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Text && (node.metadata?.content || "").trim());
                        if (!picked.length) {
                            message.warning("先选中一个写着正文的文本节点（或框选几段），再点「开口」。");
                            return;
                        }
                        void (async () => {
                            // 用本地真人音色时先看一眼运行时在不在：客户机器没有这套 venv 和 3GB 权重，
                            // 不拦的话要等 5 分钟超时才报错。
                            const audioConfig = buildGenerationConfig(effectiveConfig, picked[0], "audio");
                            if (/cosy/i.test(audioConfig.model)) {
                                const health = (await fetch("/tts/health", { method: "POST", cache: "no-store" })
                                    .then((response) => (response.ok ? response.json() : null))
                                    .catch(() => null)) as { ready?: boolean } | null;
                                if (health && health.ready === false) {
                                    message.error("这台机器还没装本地语音运行时（venvs/indextts + cosy-models），「开口」暂时出不了声。装好之后再点。");
                                    return;
                                }
                            }
                            for (const node of picked) {
                                await handleGenerateNode(node.id, "audio", (node.metadata?.content || "").trim());
                            }
                        })();
                    }}
                    onVoiceScript={runVoiceScript}
                    onDoubaoVoice={() => setDoubaoVoiceOpen(true)}
                    onPromoFilm={runPromoFilm}
                    onPoster={runPoster}
                    onCaption={runCaption}
                    onCardset={runCardset}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onAddGroup={() => createNode(CanvasNodeType.Group)}
                    onAddExtensionNode={(type) => createNode(type)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                />

                {isMiniMapOpen ? <Minimap nodes={displayNodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                <CanvasZoomControls scale={viewport.k} onScaleChange={setZoomScale} onReset={resetViewport} isMiniMapOpen={isMiniMapOpen} onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)} />

                {contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        canCaptureVideoFrame={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content)}
                        canGroup={contextMenu.type === "node" && canGroupSelection}
                        canUngroup={contextMenu.type === "node" && canUngroupSelection}
                        onClose={() => setContextMenu(null)}
                        onCaptureVideoFrame={(position) => {
                            if (contextMenu.type !== "node") return;
                            void captureVideoNodeFrame(contextMenu.nodeId, position);
                        }}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onGroup={groupSelection}
                        onUngroup={ungroupSelection}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />
                <CanvasPluginManagerModal open={pluginManagerOpen} onClose={() => setPluginManagerOpen(false)} />

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => void cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode?.metadata?.content ? (
                    <CanvasNodeMaskEditDialog dataUrl={maskEditNode.metadata.content} open={Boolean(maskEditNode)} onClose={() => setMaskEditNodeId(null)} onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)} />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => void splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                <Modal title="角色库" open={charactersOpen} onCancel={() => { setCharactersOpen(false); setEditingCharacterId(null); setCharacterName(""); setCharacterDescription(""); }} footer={null}>
                    <p className="mb-3 text-xs opacity-60">把人物图片直接拖进来，或在画布选中一张保存。角色会记住名字和固定特征，放入画布后可在 Agent 中引用；实际一致性取决于生成模型。</p>
                    <div
                        role="button"
                        tabIndex={0}
                        onClick={() => characterFileRef.current?.click()}
                        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") characterFileRef.current?.click(); }}
                        onDragOver={(event) => { event.preventDefault(); setCharacterDrop(true); }}
                        onDragLeave={() => setCharacterDrop(false)}
                        onDrop={(event) => { event.preventDefault(); setCharacterDrop(false); void importCharacterImages(event.dataTransfer.files); }}
                        className={`mb-3 cursor-pointer rounded-lg border border-dashed px-4 py-6 text-center text-xs transition ${characterDrop ? "border-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-stone-300 opacity-70 hover:border-amber-400 hover:opacity-100 dark:border-stone-700"}`}
                    >
                        {characterDrop ? "松手即可加入角色库" : "把人物图片拖到这里 · 也可以点一下选文件 · 支持多张"}
                    </div>
                    <input
                        ref={characterFileRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(event) => { void importCharacterImages(event.target.files); event.target.value = ""; }}
                    />
                    <div className="space-y-2">
                        <Input placeholder="角色名称" value={characterName} onChange={(event) => setCharacterName(event.target.value)} />
                        <Input.TextArea placeholder="固定外貌、发型、服装及配件" value={characterDescription} onChange={(event) => setCharacterDescription(event.target.value)} />
                        <div className="flex gap-2"><Button type="primary" onClick={() => {
                            const name = characterName.trim(), description = characterDescription.trim();
                            if (!name) return void message.warning("请填写角色名称");
                            if (editingCharacterId) {
                                const asset = characterAssets.find((item) => item.id === editingCharacterId);
                                if (!asset) return void message.error("角色不存在或已删除");
                                updateAsset(asset.id, { title: name, note: description, metadata: { ...asset.metadata, role: "character", description } });
                            } else {
                                const selection = nodes.filter((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Image && node.metadata?.content);
                                if (selection.length !== 1) return void message.warning("请先在画布选中一张人物图片");
                                const node = selection[0], meta = node.metadata!;
                                addAsset({ kind: "image", title: name, coverUrl: meta.content!, tags: ["角色"], source: "Canvas", note: description, data: { dataUrl: meta.content!, storageKey: meta.storageKey, width: meta.naturalWidth || node.width, height: meta.naturalHeight || node.height, bytes: meta.bytes || 0, mimeType: meta.mimeType || "image/png" }, metadata: { role: "character", description } });
                            }
                            setEditingCharacterId(null); setCharacterName(""); setCharacterDescription(""); message.success("角色已保存");
                        }}>{editingCharacterId ? "保存修改" : "保存选中人物"}</Button>{editingCharacterId ? <Button onClick={() => { setEditingCharacterId(null); setCharacterName(""); setCharacterDescription(""); }}>取消编辑</Button> : null}</div>
                    </div>
                    <p className="mt-3 text-xs opacity-60">{CHARACTER_REFERENCE_TIPS}</p>
                    <div className="mt-4 max-h-[45vh] space-y-2 overflow-y-auto">{characterAssets.map((asset) => asset.kind === "image" ? <div key={asset.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-2" style={{ borderColor: theme.toolbar.border }}>
                        <img src={asset.data.dataUrl || asset.coverUrl} alt={asset.title} className="size-12 rounded object-cover" />
                        <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{asset.title}</div><div className="break-words text-xs opacity-60">{asset.note || "未填写固定特征"}</div></div>
                        <div className="flex gap-1"><Button size="small" onClick={async () => { try { const url = await resolveImageUrl(asset.data.storageKey, asset.data.dataUrl || asset.coverUrl); if (!url) throw new Error("找不到角色图片"); await insertAssistantImage({ id: asset.id, prompt: `角色｜${asset.title}${asset.note ? `：${asset.note}` : ""}`, dataUrl: url, storageKey: asset.data.storageKey }); setCharactersOpen(false); } catch { message.error("角色图片无法读取，请重新保存人物图"); } }}>放入画布</Button><Button size="small" onClick={async () => { try { await navigator.clipboard.writeText(buildCharacterLockPrompt({ name: asset.title, description: asset.note })); message.success("已复制锁脸提示词：粘到生成提示词开头，参考图第 1 张放这张脸"); } catch { message.error("复制失败，请检查浏览器剪贴板权限"); } }}>锁脸提示词</Button><Button size="small" onClick={() => {
                                            const target = nodes.find((node) => selectedNodeIds.has(node.id) && node.type === CanvasNodeType.Config);
                                            if (!target) { message.warning("先在画布上选中一个配置节点，再写入。"); return; }
                                            const block = buildCharacterLockPrompt({ name: asset.title, description: asset.note });
                                            setNodes((previous) => previous.map((node) => {
                                                if (node.id !== target.id) return node;
                                                const existing = node.metadata?.prompt || "";
                                                if (existing.includes(`【人物锁定】画面里的人物是「${asset.title}」`)) return node;
                                                return { ...node, metadata: { ...node.metadata, prompt: `${existing}${existing ? "\n\n" : ""}${block}` } };
                                            }));
                                            message.success(`已写入「${asset.title}」的角色锁定，可在配置节点里继续编辑`);
                                        }}>写入配置</Button><Button size="small" onClick={() => { setEditingCharacterId(asset.id); setCharacterName(asset.title); setCharacterDescription(asset.note || ""); }}>编辑</Button><Button size="small" danger onClick={() => modal.confirm({ title: "删除角色？", content: `将从角色库移除“${asset.title}”，画布中已有图片会保留。`, okText: "删除", cancelText: "取消", onOk: () => { removeAsset(asset.id); if (editingCharacterId === asset.id) { setEditingCharacterId(null); setCharacterName(""); setCharacterDescription(""); } } })}>删除</Button></div>
                    </div> : null)}{!characterAssets.length ? <div className="py-4 text-center text-xs opacity-60">还没有保存角色</div> : null}</div>
                </Modal>
                {publishVideoNode ? <PublicationDialog key={`${projectId}:${publishVideoNode.id}`} node={publishVideoNode} projectId={projectId} platforms={publishPlatforms} onClose={() => { setPublishVideoNode(null); setPublishPlatforms(undefined); }} /> : null}
                <CanvasTasksModal
                    queueCount={batchQueueCount}
                    onQueue={() => { setTasksOpen(false); setBatchQueueOpen(true); }}
                    open={tasksOpen}
                    onClose={() => setTasksOpen(false)}
                    tasks={canvasTasks}
                    inputs={connectedNodesByNodeId}
                    onResume={(job) => {
                        void remakeCommand(job.id, job.segments.some((segment) => segment.state === "failed") ? "retry" : "resume")
                            .then(() => message.success("已恢复后台任务"))
                            .catch((error) => message.error(error.message));
                    }}
                    onDelete={(job) => {
                        modal.confirm({
                            title: "删除这条任务？",
                            content: "会删掉任务记录、它切出的分段/结果文件，以及画布上由它生成的节点；源视频节点保留。",
                            okText: "删除",
                            okButtonProps: { danger: true },
                            cancelText: "取消",
                            onOk: async () => {
                                try {
                                    await remakeCommand(job.id, "delete");
                                    const prefix = `remake-${job.id}-`;
                                    const removed = new Set(
                                        nodes
                                            .filter((node) => node.id.startsWith(prefix) || node.metadata?.backgroundRemakeId === job.id)
                                            .map((node) => node.id),
                                    );
                                    if (removed.size) {
                                        setNodes((prev) => prev.filter((node) => !removed.has(node.id)));
                                        setConnections((prev) => prev.filter((connection) => !removed.has(connection.fromNodeId) && !removed.has(connection.toNodeId)));
                                    }
                                    message.success("任务已删除");
                                } catch (error) {
                                    message.error(error instanceof Error ? error.message : "删除失败");
                                }
                            },
                        });
                    }}
                    onFilm={(task) => {
                        const job = backgroundRemake.jobs.find((item) => item.id === task.id);
                        if (!job) return;
                        let transition: "crossfade" | "none" = "crossfade";
                        modal.confirm({
                            title: "拼成一条成片？",
                            content: (
                                <div className="space-y-2 pt-1">
                                    <div className="text-xs opacity-60">段与段之间怎么接：</div>
                                    <Select
                                        defaultValue="crossfade"
                                        style={{ width: "100%" }}
                                        onChange={(value: "crossfade" | "none") => { transition = value; }}
                                        options={[
                                            { value: "crossfade", label: "交叉溶解 0.3 秒（衔接更顺，总时长略短）" },
                                            { value: "none", label: "直接拼接（保留原时长）" },
                                        ]}
                                    />
                                </div>
                            ),
                            okText: "拼接",
                            cancelText: "取消",
                            onOk: async () => {
                                try {
                                    const film = await remakeFilm(job.id, transition);
                                    // 放在这条任务结果列的右边，尺寸按第一条结果的比例推算
                                    const segments = nodes.filter((node) => node.id.startsWith(`remake-${job.id}-`) && node.type === CanvasNodeType.Video);
                                    const source = segments[segments.length - 1];
                                    const size = source ? nodeSizeFromRatio(job.ratio, source.width, source.height) : { width: 720, height: 1280 };
                                    const id = `remake-${job.id}-film`;
                                    if (!nodes.some((node) => node.id === id)) {
                                        setNodes((previous) => [...previous, {
                                            id,
                                            type: CanvasNodeType.Video,
                                            title: "成片",
                                            position: source ? { x: source.position.x + source.width + 96, y: source.position.y } : { x: job.x, y: job.y },
                                            ...(size || { width: 720, height: 1280 }),
                                            metadata: { content: film.url, mimeType: "video/mp4", status: "success", prompt: job.prompt, seconds: String(Math.round(film.seconds)) },
                                        }]);
                                        setSelectedNodeIds(new Set([id]));
                                    }
                                    message.success("已拼成成片");
                                } catch (error) {
                                    message.error(error instanceof Error ? error.message : "拼接失败");
                                }
                            },
                        });
                    }}
                    onFrames={setRemakeFramesJob}
                    onLocate={(nodeId) => { setTasksOpen(false); focusNode(nodeId); }}
                />
                {remakeFramesJob ? <RemakeFramesModal key={remakeFramesJob.id} job={backgroundRemake.jobs.find((item) => item.id === remakeFramesJob.id) || remakeFramesJob} onClose={() => setRemakeFramesJob(null)} /> : null}
                <Modal title="拆段复刻" open={remakeVideoVisible && Boolean(remakeVideoNode)} confirmLoading={remakeVideoBusy} okText="拆分并开始复刻" cancelText={remakeVideoBusy ? "收起窗口" : "取消"} closable mask={{ closable: true }} onCancel={() => { setRemakeVideoVisible(false); if (!remakeVideoBusy) setRemakeVideoNode(null); }} onOk={async () => {
                    const node = remakeVideoNode;
                    if (!node?.metadata?.content || remakeVideoBusy) return;
                    if (!remakeVideoPrompt.trim()) { message.warning("请填写复刻提示词"); return; }
                    const model = remakeVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model;
                    const config = resolveModelRequestConfig(buildGenerationConfig(effectiveConfig, undefined, "video"), model);
                    const museBase = config.baseUrl.replace(/\/+$/, "").toLowerCase();
                    // 本机 Muse 有两条通道：新版随包的 /muse2api/v1，和旧版 MuseCanvas 的 /muse/v1。
                    // 以前只认后者，客户在 Muse 面板选的好好的，点开始却弹「请使用本机 Muse 视频模型」。
                    if (!["/muse2api/v1", "/muse/v1"].includes(museBase) || !/^muse-video/.test(config.model) || resolveModelScript(config, model)) { message.warning("后台复刻只支持本机 Muse 视频模型（muse-video）。请到「配置 → Muse」选择 Muse 通道后再试。"); return; }
                    setRemakeVideoBusy(true); setRemakeVideoProgress("正在上传原视频；上传完成前请保持页面打开");
                    const id = remakeUploadId.current || nanoid();
                    remakeUploadId.current = id;
                    try {
                        const agent = useAgentStore.getState();
                        const analysisModel = agent.models.some((item) => item.model === agent.model)
                            ? agent.model
                            : agent.models.find((item) => item.isDefault)?.model || agent.models[0]?.model || undefined;
                        const request = await fetch("/local-remake/jobs", { method: "POST", headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" }, body: JSON.stringify({
                            id, projectId, ...(analysisModel ? { analysisModel } : {}), sourceId: node.id, prompt: remakeVideoPrompt.trim(), model: config.model, modelOption: model, ratio: remakeVideoRatio,
                            resolution: config.vquality === "low" ? "480p" : ["auto", "high", "medium"].includes(config.vquality) ? "720p" : (config.vquality.replace(/p$/i, "") || "720") + "p",
                            size: computeVideoSize(config.vquality || "720", remakeVideoRatio) || "1280x720",
                            generateAudio: boolConfig(config.videoGenerateAudio, true), watermark: boolConfig(config.videoWatermark, false),
                            x: Math.max(...nodesRef.current.map((item) => item.position.x + item.width), node.position.x + node.width) + 96, y: node.position.y, width: node.width, height: node.height,
                        }) });
                        const job = await request.json();
                        if (!request.ok) throw new Error(job.error || "后台任务创建失败");
                        if (job.state === "uploading") {
                            const source = await fetch(node.metadata.content);
                            if (!source.ok) throw new Error("无法读取原视频");
                            const response = await fetch(`/local-remake/jobs/${id}/source`, { method: "PUT", headers: { "X-Canvas-Local": "1", "Content-Type": "application/octet-stream" }, body: await source.blob() });
                            if (!response.ok) { const data = await response.json(); throw new Error(data.error || "原视频上传失败"); }
                        }
                        try { localStorage.setItem(REMAKE_PROMPT_STORAGE_KEY, remakeVideoPrompt); localStorage.setItem("canvas-remake-video-model", model); localStorage.setItem("canvas-remake-video-ratio", remakeVideoRatio); } catch { message.warning("任务已提交，但提示词设置未能保存。"); }
                        remakeUploadId.current = null;
                        setRemakeVideoVisible(false); setRemakeVideoNode(null); setTasksOpen(true);
                        message.success("已交给后台，可以关闭或刷新画布；请保持电脑和 Muse 服务运行。");
                    } catch (error) { message.error(error instanceof Error ? error.message : "后台提交失败"); }
                    finally { setRemakeVideoBusy(false); setRemakeVideoProgress(""); }
                }}>
                    <p className="mb-3 text-sm opacity-70">每段切分为 10 秒，最后一段保留实际时长；上传完成后在后台逐段生成，失败后暂停并保留结果。可以关闭或刷新画布，重新打开后自动同步。生成会消耗 Muse 额度。</p>
                    <p className="mb-3 text-xs opacity-70">每段先由已登录的 Codex 查看首、中、尾帧，识别头套、面罩、打码等遮挡，自动补充专用提示词。采样画面会发送给 Codex；采样不能覆盖所有瞬间。分析失败会暂停，不直接提交 Muse。</p>
                    <Input.TextArea rows={10} disabled={remakeVideoBusy} value={remakeVideoPrompt} onChange={(event) => setRemakeVideoPrompt(event.target.value)} />
                    <div className="flex flex-wrap items-center gap-3">
                        <Button type="link" disabled={remakeVideoBusy} className="px-0" onClick={() => { setRemakeVideoPrompt(REMAKE_VIDEO_PROMPT); setRemakePromptOutdated(false); }}>恢复默认提示词</Button>
                        {remakePromptOutdated ? <span className="text-xs opacity-60">提示词模板已更新为六段式（节拍 / 人物 / 镜头 / 声音），点左边可用新版</span> : null}
                    </div>
                    <p className="mb-2 text-xs opacity-60">人物外观与服装描述请全片保持一致、不要逐段改写：同一段描述原样复用，是跨段不换脸最有效的一条。</p>
                    <div className="mb-2">生成模型</div>
                    <div style={remakeVideoBusy ? { pointerEvents: "none", opacity: 0.6 } : undefined}><ModelPicker config={effectiveConfig} value={remakeVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model} onChange={setRemakeVideoModel} capability="video" onMissingConfig={() => openConfigDialog(true)} fullWidth /></div>
                    <div className="mb-2 mt-3">输出比例</div>
                    <Select className="w-full" disabled={remakeVideoBusy} value={remakeVideoRatio} onChange={setRemakeVideoRatio} options={videoRatioOptions.filter((item) => item.value !== "auto").map((item) => ({ value: item.value, label: item.value }))} />
                    {remakeVideoProgress ? <p className="mt-3 text-sm">{remakeVideoProgress}</p> : null}
                    
                    <p className="mt-3 text-xs opacity-60">参考视频按 10 秒切片提交（Muse 单条参考视频上限 120 秒）；Muse 对参考视频的复刻效果尚未充分验证，建议先跑 1 段确认。不足 4 秒的尾段会受模型最小时长限制，输出可能比原片长。</p>
                </Modal>
                <Modal title="尾帧续接" open={Boolean(continueVideoNode)} confirmLoading={continueVideoBusy} okText="开始续接" cancelText={continueVideoBusy ? "当前段完成后停止" : "取消"} closable={!continueVideoBusy && !continueVideoAnalysisBusy} mask={{ closable: !continueVideoBusy && !continueVideoAnalysisBusy }} onCancel={() => { if (continueVideoAnalysisBusy) return; if (continueVideoBusy) { continueVideoStopRef.current = true; setContinueVideoProgress("将在当前段完成后停止"); } else setContinueVideoNode(null); }} onOk={() => {
                    const node = continueVideoNode;
                    if (!node?.metadata?.content || continueVideoBusy) return;
                    const count = Number(continueVideoCount);
                    if (!Number.isSafeInteger(count) || count < 1) { message.warning("请输入有效的续接段数"); return; }
                    const generationConfig = { ...buildGenerationConfig(effectiveConfig, undefined, "video"), videoMode: "frames", videoSeconds: "10" };
                    if (!isAiConfigReady(generationConfig, generationConfig.model)) { message.warning(t("canvas.projectPage.aiConfigMissing")); openConfigDialog(true); return; }
                    const story = continueVideoStory, scripts = [...continueVideoScripts];
                    const sourceContent = node.metadata?.content;
                    if (!sourceContent) return;
                    // 立刻收起弹窗，把生成放到页面后台跑：节点会自己一个个补上，
                    // 用户可以继续拖画布/做别的，不用守着这个窗。
                    setContinueVideoNode(null);
                    setContinueBackground({ total: count, done: 0 });
                    continueVideoStopRef.current = false;
                    void (async () => {
                    setContinueVideoBusy(true);
                    let outputId = "";
                    try {
                        try { localStorage.setItem("canvas-continue-video-prompt", continueVideoPrompt); } catch { message.warning("提示词未能保存到浏览器。"); }
                        let sourceUrl = sourceContent, sourceId = node.id;
                        const startX = Math.max(...nodesRef.current.map((item) => item.position.x + item.width), node.position.x + node.width) + 96;
                        const text = `${continueVideoPrompt.trim()}${story.trim() ? `\n【后续情节】${story.trim()}` : ""}`;
                        for (let index = 0; index < count; index += 1) {
                            if (continueVideoStopRef.current) break;
                            setContinueVideoProgress(`正在续接第 ${index + 1} / ${count} 段`);
                            const image = await uploadImage(await captureVideoFrame(sourceUrl, "last", 0));
                            const frameId = nanoid(), configId = nanoid(); outputId = nanoid();
                            const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                            const x = startX + index * (size.width * 2 + 340 + 288), y = node.position.y;
                            const frame: CanvasNodeData = { id: frameId, type: CanvasNodeType.Image, title: `续接 ${index + 1} · 首帧`, position: { x, y }, ...size, metadata: imageMetadata(image) };
                            const segmentText = `${text}${scripts[index]?.trim() ? `\n【本段剧本】${scripts[index].trim()}` : ""}`;
                            const prompt = `@[node:${frameId}]\n${segmentText}`;
                            const config: CanvasNodeData = { id: configId, type: CanvasNodeType.Config, title: `续接 ${index + 1} · 配置`, position: { x: x + size.width + 96, y }, width: 340, height: 240, metadata: { status: "idle", generationMode: "video", videoMode: "frames", seconds: "10", model: generationConfig.model, composerContent: prompt, prompt } };
                            const output: CanvasNodeData = { id: outputId, type: CanvasNodeType.Video, title: `续接 ${index + 1} · 视频`, position: { x: x + size.width + 532, y }, ...size, metadata: { status: NODE_STATUS_LOADING, prompt: segmentText, model: generationConfig.model, seconds: "10", videoMode: "frames", references: [image.storageKey || image.url] } };
                            setNodes((prev) => [...prev, frame, config, output]);
                            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: sourceId, toNodeId: frameId }, { id: nanoid(), fromNodeId: frameId, toNodeId: configId }, { id: nanoid(), fromNodeId: configId, toNodeId: outputId }]);
                            const controller = startGenerationRequest(outputId, configId, outputId);
                            let video: UploadedFile;
                            try { video = await completeVideoNodeTask(outputId, generationConfig, segmentText, [{ id: frameId, name: "first.png", type: image.mimeType || "image/png", dataUrl: image.url, storageKey: image.storageKey }], controller.signal, { seconds: "10", videoMode: "frames", references: [image.storageKey || image.url] }); }
                            finally { finishGenerationRequest(outputId, controller); }
                            sourceUrl = video.url; sourceId = outputId; outputId = "";
                            setContinueBackground({ total: count, done: index + 1 });
                        }
                        message.success(continueVideoStopRef.current ? "已在当前段完成后停止续接。" : "尾帧续接已完成。");
                        setContinueVideoNode(null);
                    } catch (error) {
                        const detail = error instanceof Error ? error.message : "续接失败";
                        if (outputId) setNodes((prev) => prev.map((item) => item.id === outputId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: detail, ...(isVideoTaskFailed(error) ? { videoTaskId: undefined } : {}) } } : item));
                        message.error(`续接已停止：${detail}`);
                    } finally { setContinueVideoBusy(false); setContinueVideoProgress(""); setContinueBackground(null); }
                    })();
                }}>
                    <p className="mb-3 text-sm opacity-70">每段 10 秒，依次生成并使用上一段尾帧。点开始后窗口会收起、转到后台，节点会在画布上依次补上；刷新页面会中断后续段。生成会消耗所选视频模型额度。</p>
                    <div className="mb-2">续接段数</div>
                    <Input type="number" min={1} value={continueVideoCount} disabled={continueVideoBusy || continueVideoAnalysisBusy} onChange={(event) => { setContinueVideoCount(event.target.value); setContinueVideoScripts([]); setContinueVideoAnalysis(""); }} />
                    {continueVideoProgress ? <p className="mt-2 text-sm">{continueVideoProgress}</p> : null}
                    <div className="mb-2">接下来要发生什么（可选）</div>
                    <Input.TextArea rows={3} disabled={continueVideoBusy || continueVideoAnalysisBusy} value={continueVideoStory} onChange={(event) => { setContinueVideoStory(event.target.value); setContinueVideoScripts([]); setContinueVideoAnalysis(""); }} placeholder="描述下一段情节" />
                    <Button className="mt-3" loading={continueVideoAnalysisBusy} disabled={continueVideoBusy} onClick={async () => {
                        const source = continueVideoNode?.metadata?.content, count = Number(continueVideoCount);
                        if (!source || !Number.isSafeInteger(count) || count < 1) { message.warning("请先输入有效的续接段数"); return; }
                        setContinueVideoAnalysisBusy(true);
                        setContinueVideoAnalysisSeconds(0);
                        const startedAt = Date.now();
                        const ticker = window.setInterval(() => setContinueVideoAnalysisSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
                        try {
                            const [first, last] = await Promise.all([captureVideoFrame(source, "first", 0), captureVideoFrame(source, "last", 0)]);
                            const image = await composeStoryFrame(first, last);
                            const response = await fetch("/local-video-story", { method: "POST", headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" }, body: JSON.stringify({ image, count, story: continueVideoStory, model: useAgentStore.getState().model }) });
                            const result = await response.json();
                            if (!response.ok) throw new Error(result.error || "分析失败");
                            setContinueVideoAnalysis(result.analysis); setContinueVideoScripts(result.segments); message.success("已生成分段剧本，可检查修改后开始续接。");
                        } catch (error) { message.error(error instanceof Error ? error.message : "视频分析失败"); } finally { window.clearInterval(ticker); setContinueVideoAnalysisSeconds(0); setContinueVideoAnalysisBusy(false); }
                    }}>{continueVideoAnalysisBusy ? `分析中… ${continueVideoAnalysisSeconds} 秒` : "AI 分析并写剧本（约 1 分钟，可跳过）"}</Button>
                    <p className="mt-2 text-xs opacity-60">分析只读首帧和尾帧，看不到中间动作或对白，通常 10–30 秒。可以直接跳过：下面的分段剧本能自己写，不写就让模型按尾帧自由续接。</p>
                    {continueVideoAnalysis ? <div className="mt-3"><div className="mb-2">原视频分析</div><Input.TextArea rows={3} readOnly value={continueVideoAnalysis} /></div> : null}
                    {Array.from({ length: Math.max(1, Number(continueVideoCount) || 1) }).map((_, index) => <div key={index} className="mt-3"><div className="mb-2">第 {index + 1} 段剧本（可留空）</div><Input.TextArea rows={3} disabled={continueVideoBusy || continueVideoAnalysisBusy} value={continueVideoScripts[index] || ""} placeholder="留空则按尾帧自由续接" onChange={(event) => { const length = Math.max(1, Number(continueVideoCount) || 1); const next = Array.from({ length }, (_, i) => continueVideoScripts[i] || ""); next[index] = event.target.value; setContinueVideoScripts(next); }} /></div>)}
                    <div className="mb-2 mt-4">衔接要求</div>
                    <Input.TextArea rows={9} disabled={continueVideoBusy} value={continueVideoPrompt} onChange={(event) => setContinueVideoPrompt(event.target.value)} />
                    <Button type="link" disabled={continueVideoBusy} className="px-0" onClick={() => setContinueVideoPrompt(CONTINUE_VIDEO_PROMPT)}>恢复默认提示词</Button>
                    <p className="text-xs opacity-60">画面连续性由生成模型决定；如需其他语言，可修改或删除对白要求。</p>
                </Modal>
                <Modal title="视频 AI 超分" open={Boolean(upscaleVideoNode)} centered footer={null} onCancel={() => setUpscaleVideoNode(null)}>
                    <p className="mb-3 text-sm opacity-70">选择处理方式和输出长边尺寸。处理期间请勿刷新。</p>
                    <div className="mb-2 flex gap-2"><Button type={upscaleVideoMode === "natural" ? "primary" : "default"} onClick={() => setUpscaleVideoMode("natural")}>自然放大</Button><Button type={upscaleVideoMode === "ai" ? "primary" : "default"} onClick={() => setUpscaleVideoMode("ai")}>AI 增强</Button></div>
                    <p className="mb-4 text-xs opacity-70">{upscaleVideoMode === "natural" ? "保留原画面质感，使用常规缩放，不虚构细节；清晰度提升有限。" : "逐帧使用 Real-ESRGAN 增强细节，可能产生不真实纹理或画面闪烁，处理较慢并占用临时磁盘。"}</p>
                    <div className="flex gap-2">{(["1k", "2k", "4k"] as const).map((level) => <Button key={level} onClick={async () => {
                        const node = upscaleVideoNode; setUpscaleVideoNode(null); if (!node?.metadata?.content) return;
                        const id = nanoid(); const x = Math.max(...nodesRef.current.map((item) => item.position.x + item.width), node.position.x + node.width) + 96;
                        setNodes((prev) => [...prev, { id, type: CanvasNodeType.Video, title: `${node.title || "视频"} · ${level.toUpperCase()} 超分`, position: { x, y: node.position.y }, width: node.width, height: node.height, metadata: { status: NODE_STATUS_LOADING, localProcessing: "upscale" } }]);
                        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: id }]);
                        try { const source = await fetch(node.metadata.content); if (!source.ok) throw new Error("无法读取源视频"); const response = await fetch(`/local-depth/upscale/${level}/${upscaleVideoMode}`, { method: "POST", headers: { "X-Canvas-Local": "1", "Content-Type": "application/octet-stream" }, body: await source.blob() }); if (!response.ok) { const detail = await response.json().catch(() => ({})); throw new Error(detail.error || "超分失败"); } const result = await uploadMediaFile(await response.blob(), "video"); setNodes((prev) => prev.map((item) => item.id === id ? { ...item, metadata: { ...item.metadata, ...videoMetadata(result), localProcessing: "upscale" } } : item)); message.success("视频放大完成，可在节点信息中查看实际尺寸。"); } catch (error) { setNodes((prev) => prev.map((item) => item.id === id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails: error instanceof Error ? error.message : "超分失败" } } : item)); }
                    }}>{level.toUpperCase()}</Button>)}</div>
                </Modal>
                <Modal title={t("canvas.projectPage.superResolve")} open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">{t("canvas.projectPage.notImplemented")}</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                <Modal
                    title={t("canvas.projectPage.imageDetails")}
                    open={Boolean(previewContent)}
                    centered
                    onCancel={() => setPreviewNodeId(null)}
                    footer={null}
                    width="auto"
                    styles={{ body: { padding: 0, display: "flex", justifyContent: "center", alignItems: "center", maxHeight: "80vh" } }}
                >
                    {previewContent ? <img src={previewContent} alt={previewNode?.title || t("assets.kinds.image")} style={{ maxWidth: "100%", maxHeight: "80vh", objectFit: "contain" }} /> : null}
                </Modal>

                <Modal
                    title={t("canvas.projectPage.clearTitle")}
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>{t("common.cancel")}</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                {t("canvas.projectPage.clear")}
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">{t("canvas.projectPage.clearDescription")}</p>
                </Modal>

                <AssetPickerModal open={assetPickerOpen} onInsert={handleAssetInsert} onClose={() => setAssetPickerOpen(false)} />
                <FlowMusicDialog open={flowMusicOpen} onClose={() => setFlowMusicOpen(false)} onImported={importFlowMusicSongs} />
                <FreeBgmDialog
                    open={freeBgmOpen}
                    onClose={() => setFreeBgmOpen(false)}
                    onImportTrack={async (track, blob) => {
                        const file = new File([blob], `${track.title.slice(0, 40) || "bgm"}.mp3`, { type: blob.type || "audio/mpeg" });
                        const uploaded = await uploadMediaFile(file, "audio");
                        const center = getCanvasCenter();
                        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                        const id = nanoid();
                        setNodes((prev) => [
                            ...prev,
                            {
                                id,
                                type: CanvasNodeType.Audio,
                                title: track.title,
                                position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                                width: spec.width,
                                height: spec.height,
                                metadata: audioMetadata(uploaded),
                            },
                        ]);
                        setSelectedNodeIds(new Set([id]));
                        setSelectedConnectionId(null);
                        if (autoFilmOpen && autoFilmMode === "music") {
                            setMvTrackNodeId(id);
                            setMvTrackFile(file);
                            setMvTrackName(track.title);
                            setMvStartOffsetSec(0);
                            setMvCustomLyrics("");
                            setFreeBgmOpen(false);
                            void analyzeMvTrack({ file, nodeId: id, name: track.title }, 0);
                        }
                    }}
                />
                <PromoFilmDialog
                    open={mediaPickerMode !== null}
                    mode={mediaPickerMode || "promo"}
                    canvasImages={promoCanvasImages}
                    canvasTexts={canvasTextNodes}
                    initialSelectedNodeIds={promoInitialSelectedIds}
                    initialTitle={posterInitialMeta.title}
                    initialSubtitle={posterInitialMeta.subtitle}
                    initialLines={posterInitialMeta.lines}
                    onClose={() => setMediaPickerMode(null)}
                    onConfirm={(result) => {
                        if (mediaPickerMode === "poster") {
                            executePoster(result);
                        } else if (mediaPickerMode === "cardset") {
                            executeCardset(result.items);
                        } else {
                            executePromoFilm(result.items);
                        }
                    }}
                />
                {doubaoVoiceOpen && <DoubaoVoiceDialog
                    key={currentProject?.id}
                    selected={canvasTextNodes.filter(node => selectedNodeIds.has(node.id)).map(node => ({ id: node.id, text: node.metadata?.content || "" }))}
                    onClose={() => setDoubaoVoiceOpen(false)}
                    onSave={async (blob, label, ids) => {
                        const audio = await storeGeneratedAudio(blob);
                        const target = { ...createCanvasNode(CanvasNodeType.Audio, getCanvasCenter(), audioMetadata(audio)), title: "豆包配音 · " + label };
                        const sources = ids.filter(id => nodesRef.current.some(n => n.id === id));
                        setNodes(prev => [...prev, sources.length ? placeGeneratedResult(prev, target, sources[0], connectionsRef.current) : avoidResizedResultOverlap(prev, target)]);
                        if (sources.length) setConnections(prev => [...prev, ...sources.map(fromNodeId => ({ id: nanoid(), fromNodeId, toNodeId: target.id }))]);
                        setSelectedNodeIds(new Set([target.id]));
                        setSelectedConnectionId(null);
                        setDoubaoVoiceOpen(false);
                        message.success("配音已放入画布");
                    }}
                />}
                <VoiceScriptDialog
                    open={voiceScriptOpen}
                    canvasTexts={canvasTextNodes}
                    initialSelectedNodeIds={selectedCanvasTextIds}
                    onClose={() => setVoiceScriptOpen(false)}
                    onConfirm={executeVoiceScript}
                />
                <CaptionFilmDialog
                    open={captionDialogOpen}
                    canvasAudios={canvasAudioNodes}
                    canvasTexts={canvasTextNodes}
                    initialAudioNodeId={captionInitialIds.audioId}
                    initialTextNodeId={captionInitialIds.textId}
                    onClose={() => setCaptionDialogOpen(false)}
                    onConfirm={executeCaption}
                />
                <CanvasJobCapsule onLocate={focusNode} />
            <Modal
                open={autoFilmOpen}
                title={<div className="ds-title">灵境导演台 <small>DIRECTOR / STUDIO</small></div>}
                width={1080}
                centered
                onCancel={() => setAutoFilmOpen(false)}
                footer={
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        {autoFilmMode === "product" && (
                            <div className="w-full border-t border-current/10 py-2 text-left text-sm">
                                {autoFilmOpen && <Select className="mb-2 w-full" placeholder="继续已有任务 · 补镜 / 挑片合成" value={null}
                                    notFoundContent="当前画布未找到连线完整的商品分镜"
                                    options={productBatches(nodes,connections).reverse().map(g=>{
                                        const state=resumeState(g);
                                        return {value:g[0].cfg.id,label:g[0].cfg.title+" · 已有 "+(g.length-state.missing.length)+"/"+g.length+" 镜视频 · "+g[0].cfg.id.slice(-5)+(state.busy?" · 生成中":"")};
                                    })}
                                    onChange={(id:string)=>{
                                        const group=productBatches(nodes,connections).find(g=>g[0].cfg.id===id);
                                        if(group) resumeProduct(group.map(s=>s.cfg.id),"recover-"+id);
                                    }} />}
                                {autoSegments} 段 · 每段 {filmShotDuration(autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model, autoShotSeconds)} 秒 · 约 {autoSegments * filmShotDuration(autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model, autoShotSeconds)} 秒
                                <span className="ml-3 font-medium">预计生成 {autoSegments * autoTakes} 条候选视频</span>
                            </div>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                            <Button disabled={autoFilmMode === "product" && tvcRecognizing} onClick={() => void triggerRandomSmartFilm(true)}>
                                {autoFilmMode === "product" ? "随机并生成" : "🎲 随机一键成片"}
                            </Button>
                            {autoFilmMode !== "music" ? (
                                <Button size="small" onClick={() => void enqueueCurrentSmartFilm()}>
                                    加入并查看队列
                                </Button>
                            ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button onClick={() => setAutoFilmOpen(false)}>取消</Button>
                            <Button loading={autoPlanning} disabled={autoFilmMode === "product" && tvcRecognizing} onClick={() => void openDirectorBoard(false)}>
                                预览分镜
                            </Button>
                            <Button type="primary" disabled={autoFilmMode === "product" && tvcRecognizing} onClick={() => void autoShortFilm()}>开始生成</Button>
                        </div>
                    </div>
                }
            >
                {/* 隐藏文件选择器：本地上传角色图 / 场景图 / 剧本文件 */}
                <input
                    ref={autoCharFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        const targetId = autoCharUploadTargetRef.current;
                        if (file && targetId) {
                            setAutoCharacters((prev) =>
                                prev.map((item) => (item.id === targetId ? { ...item, localFile: file, nodeId: "" } : item)),
                            );
                        }
                        event.target.value = "";
                    }}
                />
                <input
                    ref={autoSceneFileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) {
                            setAutoSceneLocalFile(file);
                            setAutoSceneRefMode("local");
                        }
                        event.target.value = "";
                    }}
                />
                <input
                    ref={autoScriptFileRef}
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    className="hidden"
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) {
                            void file.text().then((text) => {
                                const trimmed = text.trim();
                                if (trimmed) {
                                    setAutoPremise(trimmed);
                                    setAutoDirectorPlan(null);
                                    message.success(`已导入剧本「${file.name}」（${trimmed.length} 字）`);
                                }
                            });
                        }
                        event.target.value = "";
                    }}
                />
                <div className="ds-layout">
                    <StudioRail
                        onClone={() => { setAutoFilmOpen(false); setViralCloneInitialTargetType("product"); setViralCloneOpen(true); }}
                        onProductRemake={() => { setAutoFilmOpen(false); setViralCloneInitialTargetType("product"); setViralCloneOpen(true); }}
                        onStoryRemake={() => { setAutoFilmOpen(false); setViralCloneInitialTargetType("story"); setViralCloneOpen(true); }}
                        onRoleReplace={() => { setAutoFilmOpen(false); setViralCloneInitialTargetType("character"); setViralCloneOpen(true); }}
                        mode={autoFilmMode}
                        choose={chooseStudio}
                        count={autoFilmMode==="music" && mvAnalysis ? mvAnalysis.segments.length : autoSegments}
                        seconds={filmShotDuration(autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model, autoShotSeconds)}
                        takes={autoTakes} ratio={autoRatio} ready={museVideoCount} preview={autoFilmMode==="product"?tvcPreviewUrl:undefined}
                    />
                    <div key={autoFilmMode} className="ds-form space-y-2.5 text-sm">
                    {autoFilmMode === "product" ? (
                        <div className="space-y-3">
                            <div className="space-y-2 rounded-lg border border-stone-500/30 p-3">
                                <div className="flex flex-wrap items-center gap-3">
                                    <span>识别与审片</span>
                                    <Segmented value={productEngine} options={[{label:"Codex",value:"codex"},{label:"WorkBuddy",value:"workbuddy"}]}
                                        onChange={v=>{ productRequest.current++; setTvcRecognizing(false); setProductEngine(v as AgentEngine); setTvcRecognizeNote("已切换引擎。需要看图填写时请点「AI 自动填写」。"); }} />
                                </div>
                                <p className="text-xs opacity-80">选图仅预览。点「AI 自动填写」后，所选 Agent 才会看图并更新文案和生成设置，不会自动提交 Muse 任务。</p>
                                <div className="flex flex-wrap items-center gap-3">
                                    <Segmented disabled={tvcRecognizing} value={liveCut ? "live" : ugc ? "ugc" : "tvc"} options={[{ label:"品牌广告", value:"tvc" },{ label:"真人带货 UGC", value:"ugc" },{ label:"直播切片", value:"live" }]} onChange={v => {
                                        const mode = String(v);
                                        const isLive = mode === "live";
                                        const isUgc = mode === "ugc" || isLive;
                                        editProductBrief(setUgc, isUgc);
                                        setLiveCut(isLive);
                                        if (isUgc) {
                                            setAutoRatio("9:16");
                                            setAutoVoiceMode("ai");
                                            setShowProductAudio(true);
                                        }
                                        if (isLive) {
                                            setAutoRatio("1:1");
                                            setAutoSegments(1);
                                            setAutoShotSeconds(10);
                                        }
                                    }} />
                                </div>
                                <div className="ds-check">
                                    <strong>镜头检查</strong>
                                    <label><input type="checkbox" checked={inspectProduct} onChange={e=>setInspectProduct(e.target.checked)} /> AI 首帧审图</label>
                                    <label><input type="checkbox" checked={autoReview} onChange={e=>setAutoReview(e.target.checked)} /> AI 成片评分</label>
                                    <p className="w-full text-xs opacity-75">生成前可在「预览分镜」中点「AI 分镜预审」，先检查重复镜头和商品一致性。Muse 自动分镜按候选变化运镜节奏；开启审图后，按画面可见特征约束商品。勾选后将商品图和对应画面交给所选 Agent，消耗模型额度。</p>
                                </div>
                                {ugc && <p className="text-xs opacity-75">竖屏生活演示 · 第一人称旁白。已有台词会保留，可在配音区点击 AI 重写。</p>}
                                {liveCut && <p className="text-xs opacity-75">直播切片 · 1:1 近景优先。只保留参考素材里已有的直播界面和互动，不凭空生成礼物、评论或平台标志。</p>}
                                {autoReview && <p className="text-xs opacity-75">按商品一致性、构图和画面完整度评分，优先选中通过审片且得分最高的候选。抽帧无法判断声音和连续运动，合成前请预览。</p>}
                                <details>
                                    <summary className="cursor-pointer">商品创作偏好 · {creatorMemory ? "已记住" : "未设置"}</summary>
                                    <textarea className="my-2 w-full rounded border border-stone-500/40 bg-transparent p-2" maxLength={500} value={memoryDraft} onChange={e=>setMemoryDraft(e.target.value)} placeholder="例如：少用广告腔，先拍使用动作，再说卖点" />
                                    <div className="flex items-center gap-2">
                                        <Button size="small" disabled={tvcRecognizing} onClick={()=>{
                                            localStorage.setItem(creatorMemoryKey, memoryDraft.trim());
                                            editProductBrief(setCreatorMemory, memoryDraft.trim());
                                            message.success("偏好已保存到当前浏览器");
                                        }}>记住偏好</Button>
                                        <Button size="small" onClick={()=>{localStorage.removeItem(creatorMemoryKey);setMemoryDraft("");editProductBrief(setCreatorMemory,"");}}>清除</Button>
                                        <span className="text-xs opacity-70">此浏览器的商品项目共用，会随生成提示词发送。</span>
                                    </div>
                                </details>
                            </div>
                        <ProductTvcPanel
                            productName={tvcProductName}
                            sellingPoints={tvcSellingPoints}
                            scene={tvcScene}
                            audience={tvcAudience}
                            slogan={tvcSlogan}
                            category={tvcCategory}
                            tone={tvcTone}
                            productNodeId={tvcImageNodeId}
                            productPreviewUrl={tvcPreviewUrl}
                            imageNodes={autoImageNodes.map((n) => ({ id: n.id, title: n.title || "图片节点" }))}
                            recognizing={tvcRecognizing}
                            recognizeNote={tvcRecognizeNote}
                            onProductNameChange={(value) => editProductBrief(setTvcProductName, value)}
                            onSellingPointsChange={(value) => editProductBrief(setTvcSellingPoints, value)}
                            onSceneChange={(value) => editProductBrief(setTvcScene, value)}
                            onAudienceChange={(value) => editProductBrief(setTvcAudience, value)}
                            onSloganChange={(value) => editProductBrief(setTvcSlogan, value)}
                            onCategoryChange={(value) => editProductBrief(setTvcCategory, value)}
                            onToneChange={(value) => editProductBrief(setTvcTone, value)}
                            onSelectLocalImage={(file) => {
                                resetProductImageContext(true);
                                setTvcImageFile(file);
                                setTvcImageNodeId("");
                                setTvcPreviewUrl(URL.createObjectURL(file));
                            }}
                            onSelectCanvasImage={(nodeId) => {
                                resetProductImageContext(Boolean(nodeId));
                                setTvcImageNodeId(nodeId);
                                setTvcImageFile(null);
                                const found = autoImageNodes.find((n) => n.id === nodeId);
                                setTvcPreviewUrl(found?.metadata?.content || "");
                            }}
                            onRecognize={() => void recognizeTvcProduct()}
                            onRandomCopy={() => {
                                if (tvcImageFile || tvcImageNodeId) {
                                    void recognizeTvcProduct(true);
                                    return;
                                }
                                const brief = randomizeProductBrief({
                                    category: tvcCategory,
                                    keepName: tvcProductName.trim() || undefined,
                                    previous: {
                                        productName: tvcProductName,
                                        sellingPoints: tvcSellingPoints,
                                        scene: tvcScene,
                                        audience: tvcAudience,
                                        slogan: tvcSlogan,
                                        tone: tvcTone,
                                    },
                                });
                                if (!tvcProductName.trim()) setTvcProductName(brief.productName);
                                setTvcCategory(brief.category);
                                setTvcSellingPoints(brief.sellingPoints);
                                setTvcScene(brief.scene);
                                setTvcAudience(brief.audience);
                                setTvcSlogan(brief.slogan);
                                setTvcTone(brief.tone);
                                setAutoIntroTitle(brief.slogan.slice(0, 10));
                                setAutoDirectorPlan(null);
                                setBoardCards([]);
                                message.success("🎲 已按品类随机刷新卖点、场景、人群与广告语");
                            }}
                            onRandomProduct={() => {
                                const brief = randomizeProductBrief({
                                    category: "auto",
                                    previous: {
                                        productName: tvcProductName,
                                        sellingPoints: tvcSellingPoints,
                                        scene: tvcScene,
                                        audience: tvcAudience,
                                        slogan: tvcSlogan,
                                        tone: tvcTone,
                                    },
                                });
                                setTvcProductName(brief.productName);
                                setTvcCategory(brief.category);
                                setTvcSellingPoints(brief.sellingPoints);
                                setTvcScene(brief.scene);
                                setTvcAudience(brief.audience);
                                setTvcSlogan(brief.slogan);
                                setTvcAppearance("");
                                setTvcTone(brief.tone);
                                setAutoIntroTitle(brief.slogan.slice(0, 10));
                                setAutoDirectorPlan(null);
                                setBoardCards([]);
                                message.success(`🎲 已随机换品：《${brief.productName}》`);
                            }}
                            onClearImage={() => {
                                productRequest.current++; setTvcRecognizing(false);
                                setTvcImageFile(null);
                                setTvcImageNodeId("");
                                setTvcPreviewUrl("");
                                setTvcAppearance("");
                                setTvcRecognizeNote("");
                                setAutoDirectorPlan(null);
                                setBoardCards([]);
                            }}
                            onMatrixGenerate={() => void handleProductMatrix()}
                            onEvidencePlan={() => void handleEvidenceProductPlan()}
                        />
                        </div>
                    ) : null}

                    {autoFilmMode === "music" ? (
                        <MusicVideoPanel
                            mvMode={mvMode}
                            onMvModeChange={(mode) => {
                                setMvMode(mode);
                                setAutoDirectorPlan(null);
                            }}
                            trackName={mvTrackName}
                            trackNodeId={mvTrackNodeId}
                            audioNodes={autoAudioNodes.map((n) => ({ id: n.id, title: n.title || "音频节点" }))}
                            analyzing={mvAnalyzing}
                            analysis={mvAnalysis}
                            startOffsetSec={mvStartOffsetSec}
                            customLyrics={mvCustomLyrics}
                            burnLyrics={mvBurnLyrics}
                            generateKeyframes={mvGenerateKeyframes}
                            onSelectLocalFile={(file) => {
                                const cleanName = file.name.replace(/\.[^.]+$/, "");
                                setMvTrackNodeId("");
                                setMvTrackName(cleanName);
                                setMvStartOffsetSec(0);
                                setMvCustomLyrics("");
                                setAutoDirectorPlan(null);
                                const isVideoContainer = file.type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/i.test(file.name);
                                if (isVideoContainer) {
                                    setMvAnalyzing(true);
                                    const fd = new FormData();
                                    fd.append("media", file);
                                    void fetch("/local-extract-audio", { method: "POST", body: fd })
                                        .then(async (res) => {
                                            if (!res.ok) throw new Error("抽取音轨失败");
                                            const mp3Blob = await res.blob();
                                            const mp3File = new File([mp3Blob], `${cleanName}.mp3`, { type: "audio/mpeg" });
                                            setMvTrackFile(mp3File);
                                            await analyzeMvTrack({ file: mp3File, name: mp3File.name }, 0);
                                        })
                                        .catch(async () => {
                                            setMvTrackFile(file);
                                            await analyzeMvTrack({ file, name: file.name }, 0);
                                        });
                                } else {
                                    setMvTrackFile(file);
                                    void analyzeMvTrack({ file, name: file.name }, 0);
                                }
                            }}
                            onSelectAudioNode={(nodeId) => {
                                setMvTrackNodeId(nodeId);
                                setMvTrackFile(null);
                                const found = autoAudioNodes.find((n) => n.id === nodeId);
                                const title = found?.title || "";
                                setMvTrackName(title);
                                setMvStartOffsetSec(0);
                                setMvCustomLyrics("");
                                setAutoDirectorPlan(null);
                                if (nodeId) {
                                    void analyzeMvTrack({ nodeId, name: title }, 0);
                                } else {
                                    setMvAnalysis(null);
                                }
                            }}
                            onOpenBgmLibrary={() => setFreeBgmOpen(true)}
                            onReanalyze={(offsetSec) => {
                                void analyzeMvTrack({ file: mvTrackFile, nodeId: mvTrackNodeId, name: mvTrackName }, offsetSec);
                            }}
                            onStartOffsetChange={(sec) => setMvStartOffsetSec(sec)}
                            onCustomLyricsChange={(text) => setMvCustomLyrics(text)}
                            onBurnLyricsChange={(checked) => setMvBurnLyrics(checked)}
                            onGenerateKeyframesChange={(checked) => setMvGenerateKeyframes(checked)}
                        />
                    ) : null}

                    {autoFilmMode === "story" && seriesSnapshots.length > 0 ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/[0.06] px-3 py-2 text-xs">
                            <div className="min-w-0 flex-1">
                                <span className="font-semibold text-indigo-400">📺 多集连载工作台</span>
                                <span className="ml-2 opacity-75">
                                    上一集：《{seriesSnapshots[0].seriesTitle}》第 {seriesSnapshots[0].episodeNumber} 集（已锁 {seriesSnapshots[0].characters.length} 角 + 画风 + 音色）
                                </span>
                            </div>
                            <Button
                                size="small"
                                type="primary"
                                ghost
                                onClick={() => handleContinueNextEpisode(seriesSnapshots[0])}
                            >
                                续拍第 {seriesSnapshots[0].episodeNumber + 1} 集
                            </Button>
                        </div>
                    ) : null}
                    {autoFilmMode === "product" && <div className="pt-1 font-medium">生成设置</div>}
                    {/* 系列剧模板栏：一键保存/套用全套画风、多角色、场景与配音设置 */}
                    <details className="rounded-lg border border-current/10 px-3 py-2"><summary className="cursor-pointer text-xs opacity-75">系列模板与随机方案</summary>
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200/70 px-2.5 py-1.5 dark:border-white/10">
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="shrink-0 text-xs text-stone-500">系列模板</span>
                            {autoTemplateSaving ? (
                                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                    <Input
                                        size="small"
                                        className="min-w-0 flex-1"
                                        placeholder="输入模板名，如：古风权谋系列"
                                        value={autoTemplateName}
                                        onChange={(e) => setAutoTemplateName(e.target.value)}
                                        onPressEnter={saveAutoTemplate}
                                        autoFocus
                                    />
                                    <Button size="small" type="primary" onClick={saveAutoTemplate}>保存</Button>
                                    <Button size="small" onClick={() => setAutoTemplateSaving(false)}>取消</Button>
                                </div>
                            ) : (
                                <Select
                                    size="small"
                                    className="min-w-0 flex-1"
                                    allowClear
                                    placeholder={autoTemplates.length ? "选择已保存的系列剧模板一键套用" : "尚无模板，点右侧可保存当前全套配置"}
                                    value={autoSelectedTemplateId || undefined}
                                    onChange={(val) => {
                                        if (val) applyAutoTemplate(val);
                                        else setAutoSelectedTemplateId("");
                                    }}
                                    options={autoTemplates.map((tpl) => ({
                                        value: tpl.id,
                                        label: `${tpl.name}（${tpl.segments}段×${tpl.shotSeconds}s · ${tpl.characters.length}角）`,
                                    }))}
                                />
                            )}
                        </div>
                        {!autoTemplateSaving ? (
                            <div className="flex shrink-0 items-center gap-1">
                                <Button size="small" onClick={() => void triggerRandomSmartFilm(false)}>🎲 随机全套</Button>
                                <Button size="small" onClick={() => setAutoTemplateSaving(true)}>存为模板</Button>
                                {autoSelectedTemplateId ? (
                                    <Button size="small" danger type="text" onClick={() => deleteAutoTemplate(autoSelectedTemplateId)}>删</Button>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                    </details>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">图片模型</span>
                            <ModelPicker className="min-w-0 flex-1" config={effectiveConfig} value={autoImageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model} onChange={setAutoImageModel} capability="image" onMissingConfig={() => openConfigDialog(true)} fullWidth />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">视频模型</span>
                            <ModelPicker
                                className="min-w-0 flex-1"
                                config={effectiveConfig}
                                value={autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model}
                                onChange={(nextModel) => {
                                    setAutoVideoModel(nextModel);
                                    if (!/muse/i.test(nextModel) && autoShotSeconds >= 15) {
                                        setAutoShotSeconds(10);
                                        setAutoDirectorPlan(null);
                                        setBoardCards([]);
                                        if (autoDraftOpen) setAutoDraftShots(buildSegmentShots(autoPremise,autoSegments,autoGenre,10));
                                    }
                                    if (/muse/i.test(nextModel) && (autoShotSeconds === 5 || autoShotSeconds === 8)) {
                                        const snapped = autoShotSeconds === 5 ? 6 : 10;
                                        setAutoShotSeconds(snapped);
                                        if (autoDraftOpen) {
                                            setAutoDraftShots(buildSegmentShots(autoPremise, autoSegments, autoGenre, snapped));
                                        }
                                        message.info(`Muse 导演台可选 6、10、15、20、30 秒，已自动切换为 ${snapped} 秒`);
                                    }
                                }}
                                capability="video"
                                onMissingConfig={() => openConfigDialog(true)}
                                fullWidth
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="flex items-center gap-1.5">
                            <span className="w-10 shrink-0 text-xs text-stone-500">段数</span>
                            <InputNumber
                                min={1}
                                max={50}
                                value={autoSegments}
                                onChange={(val) => {
                                    const next = Math.max(1, Math.min(50, Number(val) || 1));
                                    setAutoSegments(next);
                                    setAutoDirectorPlan(null);
                                    if (autoDraftOpen) {
                                        setAutoDraftShots(buildSegmentShots(autoPremise, next, autoGenre, autoShotSeconds));
                                    }
                                }}
                                className="!w-full min-w-0 flex-1"
                            />
                            <span className="shrink-0 text-xs text-stone-500">段</span>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">单段时长</span>
                            {(() => {
                                const curVideoModel = autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model || "";
                                const isMuse = /muse/i.test(curVideoModel);
                                const durationOptions = isMuse
                                    ? [
                                          { value: 6, label: "6 秒" },
                                          { value: 10, label: "10 秒" },
                                          { value: 15, label: "15 秒（一镜到底）" },
                                          { value: 20, label: "20 秒（长镜头）" },
                                          { value: 30, label: "30 秒（长镜头）" },
                                          { value: 5, label: "5 秒（Muse 不支持）", disabled: true },
                                      ]
                                    : [
                                          { value: 5, label: "5 秒" },
                                          { value: 6, label: "6 秒" },
                                          { value: 8, label: "8 秒" },
                                          { value: 10, label: "10 秒" },
                                      ];
                                return (
                                    <Select
                                        className="min-w-0 flex-1"
                                        value={isMuse && (autoShotSeconds === 5 || autoShotSeconds === 8) ? (autoShotSeconds === 5 ? 6 : 10) : autoShotSeconds}
                                        onChange={(next) => {
                                            const sec = next as 5 | 6 | 8 | 10 | 15 | 20 | 30;
                                            setAutoShotSeconds(sec);
                                            setBoardCards([]);
                                            setAutoDirectorPlan(null);
                                            if (autoDraftOpen) {
                                                setAutoDraftShots(buildSegmentShots(autoPremise, autoSegments, autoGenre, sec));
                                            }
                                        }}
                                        options={durationOptions}
                                    />
                                );
                            })()}
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">每段候选</span>
                            <Select
                                className="min-w-0 flex-1"
                                value={autoTakes}
                                onChange={(next) => {
                                    setAutoTakes(next);
                                    if (next >= 2) setAutoPickBeforeStitch(true);
                                }}
                                options={[1, 2, 3, 4].map((n) => ({ value: n, label: n === 1 ? "1 条" : `${n} 条候选` }))}
                            />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
                        <div className="flex items-center gap-1.5">
                            <span>快捷段数：</span>
                            {[1, 3, 6, 10, 15].map((n) => (
                                <button
                                    key={n}
                                    type="button"
                                    onClick={() => {
                                        setAutoSegments(n);
                                        setAutoDirectorPlan(null);
                                        if (autoDraftOpen) {
                                            setAutoDraftShots(buildSegmentShots(autoPremise, n, autoGenre, autoShotSeconds));
                                        }
                                    }}
                                    className={`cursor-pointer rounded border px-1.5 py-0.5 transition ${
                                        autoSegments === n
                                            ? "border-blue-500 bg-blue-500/10 text-blue-500"
                                            : "border-stone-200 hover:border-blue-400 dark:border-white/15"
                                    }`}
                                >
                                    {n}段
                                </button>
                            ))}
                        </div>
                        {autoFilmMode !== "product" && <span>预计总长约 {autoSegments * autoShotSeconds} 秒</span>}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">画面比例</span>
                            <Select
                                className="min-w-0 flex-1"
                                value={autoRatio}
                                onChange={(v) => setAutoRatio(v as "9:16" | "16:9" | "1:1")}
                                options={[
                                    { value: "16:9", label: "16:9 横屏（推荐）" },
                                    { value: "9:16", label: "9:16 竖屏" },
                                    { value: "1:1", label: "1:1 方形" },
                                ]}
                            />
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">转场节奏</span>
                            <Select
                                className="min-w-0 flex-1"
                                value={autoTransition}
                                onChange={(v) => setAutoTransition(v as "auto" | "none" | "fade" | "dissolve")}
                                options={[
                                    { value: "auto", label: "按题材自动推荐" },
                                    { value: "none", label: "院线硬切（无黑屏）" },
                                    { value: "fade", label: "柔和淡入淡出（0.2s）" },
                                    { value: "dissolve", label: "平滑叠化（0.25s）" },
                                ]}
                            />
                        </div>
                    </div>
                    <div className={`grid grid-cols-1 gap-3 ${autoFilmMode === "product" ? "" : "sm:grid-cols-2"}`}>
                        {autoFilmMode !== "product" ? (
                            <div className="flex items-center gap-2">
                                <span className="w-14 shrink-0 text-xs text-stone-500">题材风格</span>
                                <Select
                                    className="min-w-0 flex-1"
                                    value={autoGenre}
                                    onChange={(v) => {
                                        const next = v as FilmGenreChoice;
                                        setAutoGenre(next);
                                        setAutoDirectorPlan(null);
                                        if (autoDraftOpen) {
                                            setAutoDraftShots(buildSegmentShots(autoPremise, autoSegments, next, autoShotSeconds));
                                            setAutoDraftNarration(buildFilmNarration(autoPremise, detectFilmGenre(autoPremise, next)));
                                        }
                                    }}
                                    options={FILM_GENRE_OPTIONS}
                                />
                            </div>
                        ) : null}
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">视觉画风</span>
                            <Select
                                className="min-w-0 flex-1"
                                value={autoVisualStyle}
                                onChange={(v) => {
                                    setAutoVisualStyle(v as FilmVisualStyle);
                                    setAutoDirectorPlan(null);
                                }}
                                options={FILM_VISUAL_STYLE_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
                            />
                        </div>
                    </div>
                    {/* 主场景参考图（锁场景建筑与主光，商品大片模式由商品棚拍自动定景故隐藏） */}
                    {autoFilmMode !== "product" ? (
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">场景锁图</span>
                            {autoSceneLocalFile ? (
                                <div className="flex min-w-0 flex-1 items-center justify-between rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 py-1 text-xs text-blue-400">
                                    <span className="truncate">本地场景图：{autoSceneLocalFile.name}</span>
                                    <button
                                        type="button"
                                        className="ml-2 cursor-pointer text-stone-400 hover:text-red-400"
                                        onClick={() => {
                                            setAutoSceneLocalFile(null);
                                            setAutoSceneRefMode("none");
                                        }}
                                    >
                                        清除
                                    </button>
                                </div>
                            ) : (
                                <Select
                                    className="min-w-0 flex-1"
                                    value={autoSceneRefMode}
                                    onChange={(val) => setAutoSceneRefMode(val || "none")}
                                    options={[
                                        { value: "none", label: "不额外锁主场景" },
                                        { value: "auto", label: "自动生成主场景概念图（推荐锁空间）" },
                                        ...autoImageNodes.map((node) => ({ value: node.id, label: `画布图 · ${node.title || "图片"}` })),
                                    ]}
                                />
                            )}
                            <Button size="small" className="shrink-0" onClick={() => autoSceneFileRef.current?.click()}>
                                本地传图
                            </Button>
                        </div>
                    ) : null}
                    {/* 多角色列表（支持 1~6 位角色；商品大片模式与氛围蒙太奇 MV 隐藏） */}
                    {autoFilmMode !== "product" && !(autoFilmMode === "music" && mvMode === "montage") ? (
                    <div className="space-y-2 rounded-lg border border-stone-200/70 p-2.5 dark:border-white/10">
                        <div className="flex items-center justify-between text-xs text-stone-500">
                            <span>出场角色（1~6 位，留空自动生成三视图；可写外观或本地传图）</span>
                            {autoCharacters.length < 6 ? (
                                <Button
                                    size="small"
                                    type="link"
                                    className="!h-auto !p-0 !text-xs"
                                    onClick={() =>
                                        setAutoCharacters((prev) => [
                                            ...prev,
                                            { id: `char-${Date.now()}`, name: `角色${prev.length + 1}`, desc: "", nodeId: "" },
                                        ])
                                    }
                                >
                                    + 添加角色
                                </Button>
                            ) : null}
                        </div>
                        <div className="space-y-2">
                            {autoCharacters.map((char, idx) => (
                                <div key={char.id} className="space-y-1.5 rounded-md border border-stone-200/50 p-1.5 dark:border-white/5">
                                    <div className="flex items-center gap-1.5">
                                        <Input
                                            size="small"
                                            className="!w-24 shrink-0"
                                            value={char.name}
                                            placeholder={`角色${idx + 1}`}
                                            onChange={(event) =>
                                                setAutoCharacters((prev) =>
                                                    prev.map((item) => (item.id === char.id ? { ...item, name: event.target.value } : item)),
                                                )
                                            }
                                        />
                                        <Input
                                            size="small"
                                            className="min-w-0 flex-1"
                                            value={char.desc}
                                            placeholder="外貌/服装设定（选填，如：25岁白衣短发女侦探）"
                                            onChange={(event) =>
                                                setAutoCharacters((prev) =>
                                                    prev.map((item) => (item.id === char.id ? { ...item, desc: event.target.value } : item)),
                                                )
                                            }
                                        />
                                        {autoCharacters.length > 1 ? (
                                            <Button
                                                size="small"
                                                type="text"
                                                danger
                                                onClick={() => setAutoCharacters((prev) => prev.filter((item) => item.id !== char.id))}
                                            >
                                                删
                                            </Button>
                                        ) : null}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        {char.localFile ? (
                                            <div className="flex min-w-0 flex-1 items-center justify-between rounded border border-blue-500/40 bg-blue-500/10 px-2 py-0.5 text-[11px] text-blue-400">
                                                <span className="truncate">本地图：{char.localFile.name}</span>
                                                <button
                                                    type="button"
                                                    className="ml-2 cursor-pointer text-stone-400 hover:text-red-400"
                                                    onClick={() =>
                                                        setAutoCharacters((prev) =>
                                                            prev.map((item) => (item.id === char.id ? { ...item, localFile: undefined } : item)),
                                                        )
                                                    }
                                                >
                                                    清除
                                                </button>
                                            </div>
                                        ) : (
                                            <Select
                                                size="small"
                                                className="min-w-0 flex-1"
                                                allowClear
                                                placeholder="自动生成三视图（或选画布图 / 角色库）"
                                                value={char.nodeId || undefined}
                                                onChange={(val) =>
                                                    setAutoCharacters((prev) =>
                                                        prev.map((item) => (item.id === char.id ? { ...item, nodeId: val || "" } : item)),
                                                    )
                                                }
                                                options={[
                                                    ...characterAssets.map((asset) => ({ value: `charlib:${asset.id}`, label: `角色库 · ${asset.title || "未命名角色"}` })),
                                                    ...autoImageNodes.map((node) => ({ value: node.id, label: `画布图 · ${node.title || "画布图片"}` })),
                                                ]}
                                            />
                                        )}
                                        <Button
                                            size="small"
                                            className="shrink-0"
                                            onClick={() => {
                                                autoCharUploadTargetRef.current = char.id;
                                                autoCharFileRef.current?.click();
                                            }}
                                        >
                                            传本地图
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                    ) : null}
                    <div className="flex items-center justify-between">
                        <span className="text-xs text-stone-500" title="开启后，每段生成多条候选时会停下来弹出挑片窗口，让你播放对比选出最好的一条再合成">出完先让我挑候选再合成（多候选推荐）</span>
                        <Switch checked={autoPickBeforeStitch} onChange={setAutoPickBeforeStitch} disabled={autoTakes <= 1} />
                    </div>
                    {autoFilmMode === "product" && (
                        <button type="button" aria-expanded={showProductAudio} onClick={() => setShowProductAudio((open) => !open)}
                            className="flex w-full cursor-pointer justify-between border-t border-current/10 py-2 text-sm font-medium">
                            配乐、旁白与字幕<span>{showProductAudio ? "收起 −" : "展开 ＋"}</span>
                        </button>
                    )}
                    <div className={autoFilmMode === "product" && !showProductAudio ? "hidden" : "contents"}>
                    {autoFilmMode !== "music" ? (
                        <>
                            <div className="flex items-center gap-2">
                                <span className="w-14 shrink-0 text-xs text-stone-500">配乐</span>
                                <Select
                                    className="min-w-0 flex-1"
                                    allowClear
                                    placeholder="默认保留视频原生电影对白与环境声"
                                    value={autoMusicNodeId || undefined}
                                    onChange={(v) => setAutoMusicNodeId(v || "")}
                                    options={autoAudioNodes.map((node) => ({ value: node.id, label: node.title || "音频节点" }))}
                                />
                                <Button size="small" className="shrink-0" onClick={() => setFreeBgmOpen(true)}>找配乐</Button>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="text-xs text-stone-500" title="未手动指定配乐时，生成完视频后自动抽帧分析视频画面、氛围与时长，从免费配乐库智能选曲并在说话时自动闪避压低">智能看片配乐（根据生成的视频画面与时长自动选曲 · 说话自动闪避）</span>
                                <Switch checked={autoMatchBgm} onChange={setAutoMatchBgm} disabled={Boolean(autoMusicNodeId)} />
                            </div>
                            {/* 独立配音模块（可与电影配乐三轨同混：原片环境声 + 清晰人声配音 + 自动闪避 BGM） */}
                            <div className="space-y-2 rounded-lg border border-stone-200/70 p-2.5 dark:border-white/10">
                        <input
                            ref={autoVoiceFileRef}
                            type="file"
                            accept="audio/*"
                            className="hidden"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) {
                                    setAutoVoiceLocalFile(file);
                                    setAutoVoiceNodeId("");
                                    setAutoVoiceMode("custom");
                                }
                            }}
                        />
                        <input
                            ref={autoVoiceReferenceRef}
                            type="file"
                            accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.opus"
                            className="hidden"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void importLocalVoice(file);
                            }}
                        />
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">电影配音</span>
                            <Select
                                className="min-w-0 flex-1"
                                value={autoVoiceMode}
                                onChange={(val: "none" | "ai" | "custom") => {
                                    setAutoVoiceMode(val);
                                    if (val === "ai" && !autoDraftNarration.trim()) {
                                        setAutoDraftNarration(
                                            autoFilmMode === "product"
                                                ? buildProductProductionParams({
                                                      productName: tvcProductName,
                                                      sellingPoints: tvcSellingPoints,
                                                      scene: tvcScene,
                                                      audience: tvcAudience,
                                                      slogan: tvcSlogan,
                                                      category: tvcCategory,
                                                      tone: tvcTone,
                                                  }).narration
                                                : buildFilmNarration(autoPremise, detectFilmGenre(autoPremise, autoGenre)),
                                        );
                                    }
                                }}
                                options={[
                                    { value: "none", label: "保留视频原生对白与环境声（默认）" },
                                    { value: "ai", label: "AI 多角色配音 / 电影旁白（可与配乐同混）" },
                                    { value: "custom", label: "复用画布音频 / 上传本地配音" },
                                ]}
                            />
                        </div>
                        {autoVoiceMode === "ai" ? (
                            <div className="space-y-2 pt-0.5">
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-12 shrink-0 text-[11px] text-stone-500">引擎</span>
                                        <Select
                                            size="small"
                                            className="min-w-0 flex-1"
                                            value={autoVoiceEngine}
                                            onChange={(v: "auto" | "cosy" | "edge") => {
                                                setAutoVoiceEngine(v);
                                                setAutoVoiceId("");
                                            }}
                                            options={[
                                                { value: "auto", label: autoVoiceCatalog.cosyReady ? "自动（本地真人优先）" : "自动（Edge 极速）" },
                                                { value: "cosy", label: `本地真人 CosyVoice2${autoVoiceCatalog.cosyReady ? "" : "（未安装）"}`, disabled: !autoVoiceCatalog.cosyReady },
                                                { value: "edge", label: "云端 Edge（免费极速）" },
                                            ]}
                                        />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-12 shrink-0 text-[11px] text-stone-500">主音色</span>
                                        <Select
                                            size="small"
                                            className="min-w-0 flex-1"
                                            allowClear
                                            placeholder="自动分配"
                                            value={autoVoiceId || undefined}
                                            onChange={(v) => setAutoVoiceId(v || "")}
                                            options={
                                                autoVoiceEngine === "cosy" || (autoVoiceEngine === "auto" && autoVoiceCatalog.cosyReady)
                                                    ? autoVoiceCatalog.cosyVoices.map((name) => ({ value: name, label: localVoiceLabel(name, autoVoiceCatalog.cosyVoiceLabels) }))
                                                    : autoVoiceCatalog.edgeVoices.map((item) => ({ value: item.id, label: item.label }))
                                            }
                                        />
                                        <Button size="small" className="shrink-0" onClick={() => void previewAutoVoice()}>
                                            {autoVoicePreviewing ? "停止" : "试听"}
                                        </Button>
                                        <Button size="small" className="shrink-0" loading={autoVoiceImporting} onClick={() => autoVoiceReferenceRef.current?.click()}>
                                            导入本地音色
                                        </Button>
                                    </div>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-12 shrink-0 text-[11px] text-stone-500">语速</span>
                                        <Select
                                            size="small"
                                            className="min-w-0 flex-1"
                                            value={autoVoiceSpeed}
                                            onChange={setAutoVoiceSpeed}
                                            options={[
                                                { value: 0.85, label: "0.85x 沉稳电影感" },
                                                { value: 1, label: "1.0x 标准语速" },
                                                { value: 1.15, label: "1.15x 紧凑节奏" },
                                                { value: 1.25, label: "1.25x 快节奏解说" },
                                            ]}
                                        />
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                        <span className="w-12 shrink-0 text-[11px] text-stone-500">原片声</span>
                                        <Select
                                            size="small"
                                            className="min-w-0 flex-1"
                                            value={autoVoiceAmbient}
                                            onChange={setAutoVoiceAmbient}
                                            options={[
                                                { value: 0, label: "完全静音原片（推荐）" },
                                                { value: 0.25, label: "保留 25% 环境声" },
                                                { value: 0.6, label: "保留 60% 原声" },
                                            ]}
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <span className="w-12 shrink-0 text-[11px] text-stone-500">表现</span>
                                    <Select
                                        size="small"
                                        className="min-w-0 flex-1"
                                        value={autoVoiceStyle}
                                        onChange={(value: VoicePerformanceStyle) => setAutoVoiceStyle(value)}
                                        options={[
                                            { value: "cinematic", label: "电影旁白 · 沉稳有呼吸（推荐）" },
                                            { value: "documentary", label: "纪录片 · 清晰克制" },
                                            { value: "warm", label: "温柔叙事 · 自然亲近" },
                                            { value: "suspense", label: "悬疑低语 · 停顿明显" },
                                            { value: "upbeat", label: "轻快口播 · 节奏紧凑" },
                                            { value: "dialogue", label: "自然对白 · 少播音腔" },
                                        ]}
                                    />
                                </div>
                                {autoFilmMode !== "product" && autoCharacters.length > 0 ? (
                                    <div className="space-y-1">
                                        <div className="text-[11px] text-stone-400">分角色独立音色（留空自动轮换，与台词里的角色名对应）</div>
                                        <div className="grid grid-cols-2 gap-1.5">
                                            {autoCharacters.map((char, idx) => {
                                                const roleKey = char.name.trim() || (idx === 0 ? "主角" : idx === 1 ? "对手" : `角色${idx + 1}`);
                                                const voiceOpts =
                                                    autoVoiceEngine === "cosy" || (autoVoiceEngine === "auto" && autoVoiceCatalog.cosyReady)
                                                        ? autoVoiceCatalog.cosyVoices.map((name) => ({ value: name, label: localVoiceLabel(name, autoVoiceCatalog.cosyVoiceLabels) }))
                                                        : autoVoiceCatalog.edgeVoices.map((item) => ({ value: item.id, label: item.label }));
                                                return (
                                                    <div key={char.id} className="flex items-center gap-1.5">
                                                        <span className="w-12 shrink-0 truncate text-[11px] text-stone-500" title={roleKey}>{roleKey}</span>
                                                        <Select
                                                            size="small"
                                                            className="min-w-0 flex-1"
                                                            allowClear
                                                            placeholder="自动分配"
                                                            value={autoRoleVoices[roleKey] || undefined}
                                                            onChange={(val) =>
                                                                setAutoRoleVoices((prev) => {
                                                                    const next = { ...prev };
                                                                    if (val) next[roleKey] = val;
                                                                    else delete next[roleKey];
                                                                    return next;
                                                                })
                                                            }
                                                            options={voiceOpts}
                                                        />
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ) : null}
                                <div className="space-y-1">
                                    <div className="flex items-center justify-between text-[11px] text-stone-400">
                                        <span>配音台词 / 旁白（支持「角色（低声）：台词」自动分音色，留空则按剧情自动生成）</span>
                                        <button
                                            type="button"
                                            className="cursor-pointer text-blue-500 hover:underline"
                                            onClick={() => {
                                                if (autoFilmMode === "product") {
                                                    const merged = {
                                                        productName: tvcProductName,
                                                        sellingPoints: tvcSellingPoints,
                                                        scene: tvcScene,
                                                        audience: tvcAudience,
                                                        slogan: tvcSlogan,
                                                        category: tvcCategory,
                                                        tone: tvcTone,
                                                    };
                                                    void polishTvcNarrationWithAi({ ...merged, appearance: tvcAppearance, previous: autoDraftNarration, segments: autoSegments, shotSeconds: autoShotSeconds }).then((ok) => {
                                                        if (ok) message.success("已换角度重写旁白");
                                                        else message.info("本次未应用新稿，已保留当前台词");
                                                    });
                                                } else {
                                                    setAutoDraftNarration(buildFilmNarration(autoPremise, detectFilmGenre(autoPremise, autoGenre)));
                                                }
                                            }}
                                        >
                                            {autoFilmMode === "product" ? "AI 换个角度重写" : "按主题生成台词"}
                                        </button>
                                    </div>
                                    <Input.TextArea
                                        rows={4}
                                        value={autoDraftNarration}
                                        onChange={(e) => { narrationVariation.current++; if (autoFilmMode === "product") setAutoDirectorPlan(null); setAutoDraftNarration(e.target.value); }}
                                        placeholder="例如：&#10;旁白（低沉）：雨夜老街，所有秘密都在今夜摊牌。&#10;主角（压低声音）：东西带来了吗？"
                                    />
                                </div>
                            </div>
                        ) : null}
                        {autoVoiceMode === "custom" ? (
                            <div className="space-y-2 pt-0.5">
                                <div className="flex items-center gap-2">
                                    {autoVoiceLocalFile ? (
                                        <div className="flex min-w-0 flex-1 items-center justify-between rounded-md border border-blue-500/40 bg-blue-500/10 px-2 py-0.5 text-xs text-blue-400">
                                            <span className="truncate">本地配音：{autoVoiceLocalFile.name}</span>
                                            <button
                                                type="button"
                                                className="ml-2 cursor-pointer text-stone-400 hover:text-red-400"
                                                onClick={() => setAutoVoiceLocalFile(null)}
                                            >
                                                清除
                                            </button>
                                        </div>
                                    ) : (
                                        <Select
                                            size="small"
                                            className="min-w-0 flex-1"
                                            allowClear
                                            placeholder="选择画布上的配音节点（如「配全本」产物）"
                                            value={autoVoiceNodeId || undefined}
                                            onChange={(v) => setAutoVoiceNodeId(v || "")}
                                            options={autoAudioNodes.map((node) => ({ value: node.id, label: node.title || "音频节点" }))}
                                        />
                                    )}
                                    <Button size="small" className="shrink-0" onClick={() => autoVoiceFileRef.current?.click()}>
                                        传本地配音
                                    </Button>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="w-14 shrink-0 text-[11px] text-stone-500">原片环境声</span>
                                    <Select
                                        size="small"
                                        className="min-w-0 flex-1"
                                        value={autoVoiceAmbient}
                                        onChange={setAutoVoiceAmbient}
                                        options={[
                                            { value: 0, label: "完全静音原片（推荐）" },
                                            { value: 0.25, label: "保留 25% 环境声" },
                                            { value: 0.6, label: "保留 60% 原声" },
                                        ]}
                                    />
                                </div>
                            </div>
                        ) : null}
                    </div>
                        </>
                    ) : null}
                    {/* 电影成片包装与精准字幕 */}
                    <div className="space-y-2 rounded-lg border border-stone-200/70 p-2.5 dark:border-white/10">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <span className="text-xs text-stone-500">成片烧字幕</span>
                                <Switch size="small" checked={autoBurnSubtitles} onChange={setAutoBurnSubtitles} />
                                {autoBurnSubtitles ? (
                                    <Select
                                        size="small"
                                        className="w-32"
                                        value={autoSubtitleStyle}
                                        onChange={setAutoSubtitleStyle}
                                        options={[
                                            { value: "outline", label: "经典白字描边" },
                                            { value: "bar", label: "半透黑底条" },
                                            { value: "punch", label: "爆款大字" },
                                            { value: "yellow", label: "港片黄字" },
                                            { value: "minimal", label: "院线细白字" },
                                        ]}
                                    />
                                ) : null}
                            </div>
                            <div className="flex items-center gap-3">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs text-stone-500">片尾渐隐</span>
                                    <Switch size="small" checked={autoOutroFade} onChange={setAutoOutroFade} />
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs text-stone-500">2.39:1 黑边</span>
                                    <Switch size="small" checked={autoLetterbox} onChange={setAutoLetterbox} />
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="w-14 shrink-0 text-xs text-stone-500">片头片名</span>
                            <Input
                                size="small"
                                className="min-w-0 flex-1"
                                allowClear
                                value={autoIntroTitle}
                                onChange={(e) => setAutoIntroTitle(e.target.value)}
                                placeholder="留空不加；填写片名自动生成 1.8 秒黑幕渐显电影片头（如：雨夜密旨）"
                            />
                        </div>
                    </div>
                    </div>
                    {autoFilmMode !== "product" ? (
                        <>
                            <div className="space-y-1.5 pt-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-xs text-stone-500">
                                        {autoFilmMode === "music" ? "MV 视觉画面意象（选填，留空按歌曲/曲风自动生成）" : "电影主题 / 完整剧本"}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        {autoFilmMode === "story" && canvasTextNodes.length > 0 ? (
                                            <Select
                                                size="small"
                                                placeholder="导入画布文字"
                                                className="w-32"
                                                value={undefined}
                                                onChange={(nodeId: string) => {
                                                    const hit = canvasTextNodes.find((n) => n.id === nodeId);
                                                    const text = (hit?.metadata?.content || "").trim();
                                                    if (text) {
                                                        setAutoPremise(text);
                                                        setAutoDirectorPlan(null);
                                                        message.success("已从画布文字节点导入剧本");
                                                    }
                                                }}
                                                options={canvasTextNodes.map((n) => ({
                                                    value: n.id,
                                                    label: (n.title && n.title !== "文字" ? n.title : (n.metadata?.content || "").slice(0, 14)),
                                                }))}
                                            />
                                        ) : null}
                                        {autoFilmMode === "story" ? (
                                            <Button size="small" onClick={() => autoScriptFileRef.current?.click()}>
                                                导入剧本(.txt)
                                            </Button>
                                        ) : null}
                                        <Button size="small" type="link" className="!px-1" loading={autoPlanning} onClick={() => void planAutoDirectorShots()}>
                                            AI 导演写分镜
                                        </Button>
                                        {autoFilmMode === "story" ? (
                                            <Button
                                                size="small"
                                                type="link"
                                                className="!px-1"
                                                onClick={() => {
                                                    if (!autoDraftOpen) {
                                                        setAutoDraftShots(buildSegmentShots(autoPremise, autoSegments, autoGenre, autoShotSeconds, autoCharacters.map((c) => c.name)));
                                                        setAutoDraftNarration(buildFilmNarration(autoPremise, detectFilmGenre(autoPremise, autoGenre)));
                                                    }
                                                    setAutoDraftOpen((value) => !value);
                                                }}
                                            >
                                                {autoDraftOpen ? "收起分镜表" : "预览/微调"}
                                            </Button>
                                        ) : null}
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                    {autoFilmMode === "music"
                                        ? RANDOM_MV_POOL.map((preset) => (
                                              <button
                                                  key={preset.label}
                                                  type="button"
                                                  onClick={() => {
                                                      setAutoPremise(preset.premise);
                                                      setAutoVisualStyle(preset.visualStyle);
                                                      setMvMode(preset.mvMode);
                                                      setAutoRatio(preset.ratio);
                                                      setAutoDirectorPlan(null);
                                                  }}
                                                  className="cursor-pointer rounded-md border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 transition hover:border-blue-500 hover:text-blue-500 dark:border-white/15 dark:text-stone-300"
                                              >
                                                  {preset.label}
                                              </button>
                                          ))
                                        : FILM_PREMISE_PRESETS.map((preset) => (
                                              <button
                                                  key={preset.label}
                                                  type="button"
                                                  onClick={() => {
                                                      setAutoPremise(preset.premise);
                                                      setAutoGenre(preset.genre);
                                                      setAutoDirectorPlan(null);
                                                      if (autoDraftOpen) {
                                                          setAutoDraftShots(buildSegmentShots(preset.premise, autoSegments, preset.genre, autoShotSeconds));
                                                      }
                                                      if (autoDraftOpen || autoVoiceMode === "ai") {
                                                          setAutoDraftNarration(buildFilmNarration(preset.premise, preset.genre));
                                                      }
                                                  }}
                                                  className="cursor-pointer rounded-md border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600 transition hover:border-blue-500 hover:text-blue-500 dark:border-white/15 dark:text-stone-300"
                                              >
                                                  {preset.label}
                                              </button>
                                          ))}
                                </div>
                            </div>
                            <Input.TextArea
                                rows={3}
                                value={autoPremise}
                                onChange={(event) => {
                                    setAutoPremise(event.target.value);
                                    setAutoDirectorPlan(null);
                                }}
                                placeholder={
                                    autoFilmMode === "music"
                                        ? "例如：雨夜霓虹高架与便利店橱窗，主角逆着人流奔跑，鼓点炸裂时跃过水洼（选填，留空自动按歌词/曲风生成）"
                                        : "输入一句话主题或直接粘贴完整剧本（也可用上方按钮从画布文字节点 / 本地 .txt 剧本导入）"
                                }
                            />
                        </>
                    ) : null}
                    {autoDraftOpen ? (
                        <div className="max-h-60 space-y-2 overflow-y-auto rounded-lg border border-stone-200/70 p-2.5 dark:border-white/10">
                            <div className="flex items-center justify-between text-[11px] text-stone-500">
                                <span>分镜脚本（可直接修改每段景别与动作）</span>
                                <Button
                                    size="small"
                                    type="text"
                                    onClick={() => {
                                        setAutoDraftShots(buildSegmentShots(autoPremise, autoSegments, autoGenre, autoShotSeconds, autoCharacters.map((c) => c.name)));
                                        setAutoDraftNarration(buildFilmNarration(autoPremise, detectFilmGenre(autoPremise, autoGenre)));
                                    }}
                                >
                                    按当前主题重生成
                                </Button>
                            </div>
                            {autoDraftShots.map((shot, index) => (
                                <div key={index} className="space-y-1">
                                    <div className="text-[11px] font-medium text-stone-400">{shot.title}</div>
                                    <Input.TextArea
                                        rows={2}
                                        value={shot.prompt}
                                        onChange={(event) =>
                                            setAutoDraftShots((prev) =>
                                                prev.map((item, idx) => (idx === index ? { ...item, prompt: event.target.value } : item)),
                                            )
                                        }
                                    />
                                </div>
                            ))}
                        </div>
                    ) : null}
                    </div>
                </div>
            </Modal>
            <DirectorStoryboardBoard
                open={boardOpen}
                title={
                    autoDirectorPlan?.title ||
                    (autoFilmMode === "product" ? tvcProductName : autoFilmMode === "music" ? mvTrackName : autoPremise.slice(0, 16))
                }
                subtitle={
                    autoFilmMode === "product"
                        ? "单图绝对锁品审片室：每幕先出商品锁品首帧图确认不走样，满意后一键开机直出品牌广告大片"
                        : autoFilmMode === "music"
                          ? "先看每段电影首帧图、微调景别/角度/运镜与脚本，满意后一键开机直出卡点 MV"
                          : "导演审片室：每镜内置「开场钩子/动作/微表情/状态衔接」，先出首帧图审定再一键开机"
                }
                ratio={autoRatio}
                museReadyCount={museReadyCount}
                cards={boardCards}
                review={autoFilmMode === "product" ? {
                    engine: productEngine, name: tvcProductName, appearance: tvcAppearance, scene: tvcScene,
                    sellingPoints: tvcSellingPoints, ratio: autoRatio,
                    seconds: filmShotDuration(autoVideoModel || buildGenerationConfig(effectiveConfig, undefined, "video").model, autoShotSeconds),
                    readImage: () => readProductReference(tvcImageFile, nodesRef.current.find(n => n.id === tvcImageNodeId && n.type === CanvasNodeType.Image)),
                } : undefined}
                planning={autoPlanning}
                batchGenerating={boardBatchGenerating}
                onClose={() => setBoardOpen(false)}
                onReplanAll={() => void openDirectorBoard(true)}
                onGenerateAllKeyframes={() => void generateAllBoardKeyframes()}
                onGenerateSingleKeyframe={(cardId) => void generateBoardKeyframe(cardId)}
                onUpdateCard={(cardId, patch) => setBoardCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, ...patch } : c)))}
                onMoveCard={(idx, delta) =>
                    setBoardCards((prev) => {
                        const target = idx + delta;
                        if (target < 0 || target >= prev.length) return prev;
                        const copy = [...prev];
                        const [moved] = copy.splice(idx, 1);
                        copy.splice(target, 0, moved);
                        return copy;
                    })
                }
                onDeleteCard={(cardId) => setBoardCards((prev) => prev.filter((c) => c.id !== cardId))}
                onAddCard={() =>
                    setBoardCards((prev) => [
                        ...prev,
                        {
                            id: nanoid(),
                            title: `镜${prev.length + 1}·新增镜头`,
                            beatRole: "铺陈推进",
                            shotScale: "中近景",
                            cameraAngle: "侧45°",
                            cameraMove: "稳态缓推",
                            prompt: "【站位声明】主角位于画面左侧中景侧身45°。\n【时间轴分镜】0-3秒：[侧45°中近景·50mm缓推] 推进具体动作与微表情变化。",
                        },
                    ])
                }
                onConfirmAndShoot={() => {
                    const lockedCards = [...boardCards];
                    setBoardOpen(false);
                    setAutoFilmOpen(false);
                    void autoShortFilm(undefined, lockedCards);
                }}
            />
            <FilmSelectDialog
                open={filmSelectOpen}
                segments={filmSelectSegments}
                onClose={() => {
                    setFilmSelectOpen(false);
                    const ctx = filmSelectContextRef.current;
                    if (ctx) {
                        if (ctx.batch) useBatchFilmStore.getState().updateItem(ctx.batch.id, {status:"failed", detail:"已取消合成，候选仍在画布上"});
                        useCanvasJobsStore.getState().finishJob(ctx.jobId, `已保留 ${filmSelectSegments.length} 段候选视频在画布上`);
                    }
                }}
                onStitch={(pickedNodes) => {
                    setFilmSelectOpen(false);
                    const ctx = filmSelectContextRef.current;
                    if (!ctx || !pickedNodes.length) return;
                    void finalizeSmartFilm(pickedNodes, ctx).catch(error => {
                            const detail = error instanceof Error ? error.message : "合成失败";
                            useCanvasJobsStore.getState().failJob(ctx.jobId, detail);
                            if (ctx.batch) useBatchFilmStore.getState().updateItem(ctx.batch.id, {status:"failed", detail});
                            message.error(detail);
                        });
                }}
            />
            <FilmRemixModal
                open={filmRemixOpen}
                recipe={filmRemixRecipe}
                allVideoNodes={nodes.filter((n) => n.type === CanvasNodeType.Video)}
                allAudioNodes={nodes.filter((n) => n.type === CanvasNodeType.Audio)}
                getTakesForConfig={(configId) => {
                    const outIds = new Set(connectionsRef.current.filter((c) => c.fromNodeId === configId).map((c) => c.toNodeId));
                    return nodesRef.current.filter((n) => outIds.has(n.id) && n.type === CanvasNodeType.Video && Boolean(n.metadata?.content));
                }}
                onReshootSegment={handleReshootSegment}
                onClose={() => setFilmRemixOpen(false)}
                onRestitch={(res) => void handleRestitchFilm(res)}
            />
            <ViralCloneModal
                open={viralCloneOpen}
                initialTargetType={viralCloneInitialTargetType}
                videoNodes={nodes.filter((n) => n.type === CanvasNodeType.Video && Boolean(n.metadata?.content))}
                imageNodes={autoImageNodes}
                onClose={() => setViralCloneOpen(false)}
                persistUploadedReference={async (file, referenceAnalysis) => {
                    const uploaded = await uploadMediaFile(file, "video");
                    const size = fitNodeSize(uploaded.width || 1280, uploaded.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                    const id = `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                    const center = getCanvasCenter();
                    const node: CanvasNodeData = {
                        id,
                        type: CanvasNodeType.Video,
                        title: `参考样片 · ${file.name}`,
                        position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
                        width: size.width,
                        height: size.height,
                        metadata: { ...videoMetadata(uploaded), referenceAnalysis },
                    };
                    setNodes((prev) => [...prev, node]);
                    return id;
                }}
                onReplaceCharacter={(payload) => {
                    const sourceVideo = nodesRef.current.find((node) => node.id === payload.sourceVideoNodeId && node.type === CanvasNodeType.Video && Boolean(node.metadata?.content));
                    const roleImage = nodesRef.current.find((node) => node.id === payload.subjectImageNodeId && node.type === CanvasNodeType.Image && Boolean(node.metadata?.content));
                    if (!sourceVideo || !roleImage) {
                        message.error("请先选择画布中已有的视频节点和角色参考图。上传本地视频请先放入画布后再使用视频换角色。");
                        return;
                    }
                    const configId = nanoid();
                    const prompt = buildRoleReplacementPrompt({
                        subjectName: payload.subjectName,
                        subjectDetails: payload.subjectDetails,
                        style: payload.style as RoleReplacementStyle,
                        variation: payload.variation as RoleReplacementVariation,
                        facePolicy: payload.facePolicy as RoleReplacementFacePolicy,
                    });
                    // 角色替换沿用原视频参数，避免全局设置把竖屏原片覆盖成方形或错误时长。
                    const sourceWidth = Number(sourceVideo.metadata?.naturalWidth || sourceVideo.width || 0);
                    const sourceHeight = Number(sourceVideo.metadata?.naturalHeight || sourceVideo.height || 0);
                    const sourceRatio = sourceWidth > 0 && sourceHeight > 0
                        ? inferVideoRatio(`${Math.round(sourceWidth)}x${Math.round(sourceHeight)}`)
                        : inferVideoRatio(effectiveConfig.size || "auto");
                    const sourceDurationMs = Number(sourceVideo.metadata?.durationMs || 0);
                    const sourceSeconds = sourceDurationMs > 0
                        ? String(Math.max(1, Math.min(15, Math.round(sourceDurationMs / 1000))))
                        : buildGenerationConfig(effectiveConfig, undefined, "video").videoSeconds;
                    const sourceMaxSide = Math.max(sourceWidth, sourceHeight);
                    const sourceQuality = sourceMaxSide >= 1920 ? "1080p" : "720p";
                    const textId = nanoid();
                    const x = Math.max(...nodesRef.current.map((item) => item.position.x + item.width), sourceVideo.position.x + sourceVideo.width, roleImage.position.x + roleImage.width) + 96;
                    const y = Math.min(sourceVideo.position.y, roleImage.position.y);
                    const textNode: CanvasNodeData = {
                        id: textId,
                        type: CanvasNodeType.Text,
                        title: `视频换角色 · ${payload.style === "cinematic" ? "电影质感" : payload.style === "commercial" ? "广告升级" : payload.style === "story" ? "剧情重演" : "原片复刻"}`,
                        position: { x, y },
                        width: 360,
                        height: 260,
                        metadata: { content: prompt, prompt, status: NODE_STATUS_SUCCESS },
                    };
                    const configNode: CanvasNodeData = {
                        id: configId,
                        type: CanvasNodeType.Config,
                        title: `视频换角色 · ${sourceVideo.title || "原视频"}`,
                        position: { x: x + 420, y },
                        width: 340,
                        height: 240,
                        metadata: {
                            status: "idle",
                            generationMode: "video",
                            videoMode: "reference",
                            roleReplacementStyle: payload.style,
                            roleReplacementVariation: payload.variation,
                            roleReplacementFacePolicy: payload.facePolicy,
                            size: sourceRatio,
                            videoRatio: sourceRatio,
                            seconds: sourceSeconds,
                            vquality: sourceVideo.metadata?.vquality || sourceQuality,
                            composerContent: `@[node:${sourceVideo.id}]\n@[node:${roleImage.id}]\n@[node:${textId}]`,
                            prompt: `@[node:${sourceVideo.id}]\n@[node:${roleImage.id}]\n@[node:${textId}]`,
                        },
                    };
                    setNodes((prev) => [...prev, textNode, configNode]);
                    setConnections((prev) => [
                        ...prev,
                        { id: nanoid(), fromNodeId: roleImage.id, toNodeId: configId },
                        { id: nanoid(), fromNodeId: sourceVideo.id, toNodeId: configId },
                        { id: nanoid(), fromNodeId: textId, toNodeId: configId },
                    ]);
                    setViralCloneOpen(false);
                    setSelectedNodeIds(new Set([configId]));
                    message.success("已创建视频换角色配置，正在提交 Muse。原视频动作和镜头会作为参考保留。");
                    // 等新节点进入 nodesRef 后再启动，避免生成上下文读不到刚插入的三条连线。
                    window.setTimeout(() => void generateNodeRef.current?.(configId, "video", configNode.metadata?.prompt || prompt), 80);
                }}
                onApplyBlueprint={(payload) => {
                    setViralCloneOpen(false);
                    if (payload.sourceVideoNodeId && payload.referenceAnalysis) {
                        setNodes((prev) => prev.map((node) => node.id === payload.sourceVideoNodeId
                            ? { ...node, metadata: { ...node.metadata, referenceAnalysis: payload.referenceAnalysis } }
                            : node));
                    }
                    const isProd = payload.targetType === "product";
                    setAutoFilmMode(isProd ? "product" : "story");
                    if (isProd) {
                        setTvcProductName(payload.subjectName);
                        setTvcSellingPoints(payload.subjectDetails);
                        if (payload.subjectImageNodeId) {
                            setTvcImageNodeId(payload.subjectImageNodeId);
                            setTvcImageFile(null);
                            const hit = autoImageNodes.find((n) => n.id === payload.subjectImageNodeId);
                            setTvcPreviewUrl(hit?.metadata?.content || "");
                        }
                    } else {
                        setAutoPremise(`${payload.subjectName}：${payload.subjectDetails || payload.blueprint.pacingSummary}`);
                    }
                    setAutoSegments(payload.blueprint.shots.length);
                    const avgShot = payload.blueprint.shots[0]?.durationSec || 6;
                    const snappedShot: 6 | 10 | 15 | 20 | 30 = avgShot >= 25 ? 30 : avgShot >= 18 ? 20 : avgShot >= 13 ? 15 : avgShot >= 8 ? 10 : 6;
                    setAutoShotSeconds(snappedShot);
                    setAutoRatio(payload.blueprint.recommendedRatio);
                    setAutoTransition(payload.blueprint.recommendedTransition);
                    setAutoIntroTitle(payload.blueprint.title.slice(0, 12));
                    setBoardCards(
                        payload.blueprint.shots.map((s) => ({
                            id: nanoid(),
                            title: s.title,
                            beatRole: s.beatRole,
                            shotScale: s.shotScale,
                            cameraAngle: s.cameraAngle,
                            cameraMove: s.cameraMove,
                            prompt: s.prompt,
                        })),
                    );
                    setAutoFilmOpen(true);
                    setBoardOpen(true);
                    message.success(`🔥 已载入「${payload.blueprint.title}」爆款拆镜蓝图（${payload.blueprint.shots.length} 镜），审定后即可一键开机！`);
                }}
            />
            <BatchFilmQueueModal
                useQueue={useBatchFilmStore}
                open={batchQueueOpen}
                onClose={() => setBatchQueueOpen(false)}
                takes={autoTakes}
                onStartQueue={singleTake => void runBatchQueueLoop(singleTake)}
                onPauseQueue={() => {
                    batchPausedRef.current = true;
                    wakeBatch.current?.();
                    useBatchFilmStore.getState().setPaused(true);
                    message.info("已请求暂停批量队列（当前任务结束后停止）");
                }}
                onAddCurrentSmartFilm={() => void enqueueCurrentSmartFilm()}
            />
            </section>
        </main>
    );
}

function productFrameSize(size: string, ratio: string) {
    const scale = inferMediaScale(size);
    return computeMediaSize(scale === "auto" ? "2k" : scale, ratio) || computeVideoSize("1080", ratio);
}
