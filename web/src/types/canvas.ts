export type Position = {
    x: number;
    y: number;
};

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export enum CanvasNodeType {
    Image = "image",
    Text = "text",
    Config = "config",
    Video = "video",
    Audio = "audio",
    Group = "group",
}

// Node types are open strings: built-ins use CanvasNodeType and plugins use "<pluginId>:<name>".
export type CanvasNodeTypeId = CanvasNodeType | (string & {});

export type CanvasNodeStatus = "idle" | "success" | "loading" | "error";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasImageGenerationType = "generation" | "edit";

export type CanvasVideoGenerationStep = {
    key: string;
    label: string;
    detail?: string;
    status?: string;
    at?: number;
    account?: string;
    accountLabel?: string;
    attempt?: number;
};

export type CanvasNodeImage = {
    id: string;
    taskId?: string;
    status: CanvasNodeStatus;
    errorDetails?: string;
    content: string;
    storageKey?: string;
    naturalWidth: number;
    naturalHeight: number;
    bytes: number;
    mimeType: string;
};

export type CanvasNodeText = {
    id: string;
    status: CanvasNodeStatus;
    errorDetails?: string;
    content: string;
};

export type CanvasNodeMetadata = {
    subtitleTrack?: import("@/lib/subtitle-track").EditableSubtitleTrack;
    subtitleTask?: { status: "running" | "success" | "error"; stage: string; error?: string; resultNodeId?: string };
    backgroundRemakeId?: string;
    filmRecipe?: import("@/lib/canvas/series-continuation").FilmRemixRecipe;
    content?: string;
    composerContent?: string;
    prompt?: string;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    model?: string;
    reasoningEffort?: "auto" | "low" | "medium" | "high" | "xhigh";
    size?: string;
    quality?: string;
    background?: string;
    count?: number;
    textCount?: number;
    texts?: CanvasNodeText[];
    primaryTextId?: string;
    seconds?: string;
    vquality?: string;
    generateAudio?: string;
    watermark?: string;
    videoMode?: string;
    roleReplacementStyle?: "faithful" | "cinematic" | "commercial" | "story";
    roleReplacementVariation?: "locked" | "balanced" | "performance";
    roleReplacementFacePolicy?: "follow-original" | "reference-face" | "keep-covered";
    requiresProductFrame?: boolean;
    productBatch?: { id: string; index: number; total: number };
    videoShot?: string;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: string;
    audioInstructions?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    freeResize?: boolean;
    images?: CanvasNodeImage[];
    primaryImageId?: string;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    /** 视频节点首帧封面（image: 前缀的 storageKey），没有它播放前是黑块 */
    posterKey?: string;
    videoTaskId?: string;
    videoResumeDay?: string;
    videoTaskProvider?: "openai" | "gemini";
    videoRatio?: string;
    generationAccountId?: string;
    generationAccountLabel?: string;
    generationAttempt?: number;
    generationQueueElapsed?: number;
    generationElapsed?: number;
    generationTotalElapsed?: number;
    generationSteps?: CanvasVideoGenerationStep[];
    /** 本地视觉流程写入的参考素材拆解，供 Agent 读取，不能替代真实媒体。 */
    referenceAnalysis?: string;
    groupId?: string;
    organizeProject?: string;
    organizeFingerprint?: string;
    organizeRole?: "person" | "scene" | "other";
    localProcessing?: "upscale";
    interactive?: boolean; // Plugin node interaction/move state; see CanvasNodeDefinition.interactionToggle.
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeTypeId;
    title: string;
    dataUrl?: string;
    storageKey?: string;
    text?: string;
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
};

export type CanvasAssistantMessage = {
    id: string;
    role: "user" | "assistant" | "system" | "tool" | "error";
    title?: string;
    text: string;
    meta?: string;
    detail?: unknown;
    references?: CanvasAssistantReference[];
};

export type CanvasAssistantSession = {
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
};

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
};

export type ContextMenuState =
    | {
          type: "node";
          x: number;
          y: number;
          nodeId: string;
      }
    | {
          type: "connection";
          x: number;
          y: number;
          connectionId: string;
      };
