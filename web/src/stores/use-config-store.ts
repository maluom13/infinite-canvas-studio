import { useMemo } from "react";
import { create } from "zustand";

import { prettyModelFamily } from "@/lib/model-display";
import { persist } from "zustand/middleware";
import { nanoid } from "nanoid";

import i18n from "@/i18n";

export type ApiCallFormat = "openai" | "gemini";
export type ModelCapability = "image" | "video" | "text" | "audio";
export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "xhigh";

export type ChannelModel = {
    name: string;
    capability: ModelCapability;
    script?: string;
};

export type ModelChannel = {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    models: ChannelModel[];
};

export type AiConfig = {
    channelMode: "remote" | "local";
    baseUrl: string;
    apiKey: string;
    apiFormat: ApiCallFormat;
    channels: ModelChannel[];
    model: string;
    imageModel: string;
    videoModel: string;
    textModel: string;
    audioModel: string;
    audioVoice: string;
    audioFormat: string;
    audioSpeed: string;
    audioInstructions: string;
    videoSeconds: string;
    vquality: string;
    videoGenerateAudio: string;
    videoWatermark: string;
    videoMode: string;
    /** 视频镜头：空/auto = 不指定；rotate = 每条换一个；其余为 video-shots.ts 里的 id */
    videoShot: string;
    systemPrompt: string;
    reasoningEffort: ReasoningEffort;
    models: string[];
    quality: string;
    size: string;
    background: string;
    count: string;
    canvasImageCount: string;
    proxyEnabled: boolean;
    proxyUrl: string;
    nodeRegenerateBehavior: "new-node" | "overwrite";
    autoFocusOnSelect: boolean;
};

export type WebdavSyncConfig = {
    url: string;
    username: string;
    password: string;
    directory: string;
    lastSyncedAt: string;
};
export type ConfigTabKey = "muse" | "flow" | "grok" | "doubao" | "channels" | "local-proxy" | "preferences" | "prompt-sources" | "webdav" | "local-storage";

export type ChannelCredentialsImportResult = {
    status: "created" | "updated" | "missing-base-url" | "invalid-base-url";
    channelName?: string;
};

export const CONFIG_STORE_KEY = "infinite-canvas:ai_config_store";
const CHANNEL_MODEL_SEPARATOR = "::";
const OPENAI_BASE_URL = "https://api.openai.com";
const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com";
export const LOCAL_PROXY_PACKAGE = "@basketikun/canvas-proxy";
export const DEFAULT_LOCAL_PROXY_URL = "http://127.0.0.1:23210";

/** 一次性迁移标记：把旧的「默认生 3 张」改成 1，已手动改过的不再覆盖。 */
const IMAGE_COUNT_MIGRATION_KEY = "infinite-canvas:image-count-migrated:v1";

export const defaultConfig: AiConfig = {
    channelMode: "local",
    baseUrl: OPENAI_BASE_URL,
    apiKey: "",
    apiFormat: "openai",
    channels: [
        {
            id: "default",
            name: i18n.t("config.channels.defaultName"),
            baseUrl: OPENAI_BASE_URL,
            apiKey: "",
            apiFormat: "openai",
            models: [
                { name: "gpt-image-2", capability: "image" },
                { name: "grok-imagine-video", capability: "video" },
                { name: "gpt-5.5", capability: "text" },
                { name: "gpt-4o-mini-tts", capability: "audio" },
            ],
        },
    ],
    model: "default::gpt-image-2",
    imageModel: "default::gpt-image-2",
    videoModel: "default::grok-imagine-video",
    textModel: "default::gpt-5.5",
    audioModel: "default::gpt-4o-mini-tts",
    audioVoice: "alloy",
    audioFormat: "mp3",
    audioSpeed: "1",
    audioInstructions: "",
    videoSeconds: "6",
    vquality: "720",
    videoGenerateAudio: "true",
    videoWatermark: "false",
    videoMode: "frames",
    videoShot: "auto",
    systemPrompt: "",
    reasoningEffort: "auto",
    models: ["default::gpt-image-2", "default::grok-imagine-video", "default::gpt-5.5", "default::gpt-4o-mini-tts"],
    quality: "auto",
    size: "1:1",
    background: "",
    count: "1",
    // 角色图、参考图这类只需要一张定稿，默认不再一次出 3 张候选；需要多张时在节点上单独改。
    canvasImageCount: "1",
    proxyEnabled: false,
    proxyUrl: DEFAULT_LOCAL_PROXY_URL,
    nodeRegenerateBehavior: "new-node",
    autoFocusOnSelect: false,
};

export const defaultWebdavSyncConfig: WebdavSyncConfig = {
    url: "",
    username: "",
    password: "",
    directory: "infinite-canvas",
    lastSyncedAt: "",
};

type ConfigStore = {
    config: AiConfig;
    webdav: WebdavSyncConfig;
    isConfigOpen: boolean;
    configTab: ConfigTabKey;
    shouldPromptContinue: boolean;
    updateConfig: <K extends keyof AiConfig>(key: K, value: AiConfig[K]) => void;
    importChannelCredentials: (input: { baseUrl?: string | null; apiKey?: string | null }) => ChannelCredentialsImportResult;
    updateWebdavConfig: <K extends keyof WebdavSyncConfig>(key: K, value: WebdavSyncConfig[K]) => void;
    isAiConfigReady: (config: AiConfig, model: string) => boolean;
    openConfigDialog: (shouldPromptContinue?: boolean, tab?: ConfigTabKey) => void;
    setConfigDialogOpen: (isOpen: boolean) => void;
    clearPromptContinue: () => void;
};

const VIDEO_KEYWORDS = ["video", "sora", "veo", "kling", "wan", "hailuo"];

export function boolConfig(value: string, fallback: boolean) {
    return value ? value === "true" : fallback;
}
const AUDIO_KEYWORDS = ["audio", "tts", "speech", "voice", "music", "sound"];
const IMAGE_KEYWORDS = ["seedream", "gpt-image", "image", "dall-e", "dalle", "imagen", "flux", "sdxl", "stable-diffusion", "midjourney"];

/** Best-effort default capability for a freshly fetched model name; user can override in the channel editor. */
export function guessCapability(name: string): ModelCapability {
    const value = name.toLowerCase();
    if (VIDEO_KEYWORDS.some((keyword) => value.includes(keyword))) return "video";
    if (AUDIO_KEYWORDS.some((keyword) => value.includes(keyword))) return "audio";
    if (IMAGE_KEYWORDS.some((keyword) => value.includes(keyword))) return "image";
    return "text";
}

function findChannelModel(config: AiConfig, value: string): { channel: ModelChannel; model: ChannelModel } | null {
    const decoded = decodeChannelModel(value);
    const name = decoded?.model || value;
    const channel = decoded ? config.channels.find((item) => item.id === decoded.channelId) : config.channels.find((item) => item.models.some((model) => model.name === name));
    const model = channel?.models.find((item) => item.name === name);
    return channel && model ? { channel, model } : null;
}

export function modelCapabilityOf(config: AiConfig, value: string): ModelCapability | undefined {
    return findChannelModel(config, value)?.model.capability;
}

export function modelMatchesCapability(config: AiConfig, value: string, capability?: ModelCapability) {
    if (!capability) return true;
    return modelCapabilityOf(config, value) === capability;
}

export function resolveModelForCapability(config: AiConfig, currentModel: string | undefined, capability: ModelCapability) {
    const defaultModel = capability === "image" ? config.imageModel : capability === "video" ? config.videoModel : capability === "audio" ? config.audioModel : config.textModel;
    const fallbackModel = capability === "image" ? defaultConfig.imageModel : capability === "video" ? defaultConfig.videoModel : capability === "audio" ? defaultConfig.audioModel : defaultConfig.textModel;
    for (const model of [currentModel, defaultModel]) {
        if (!model) continue;
        const configuredCapability = modelCapabilityOf(config, model);
        // Keep unavailable selections visible so the readiness check blocks the
        // request. Only a known capability switch may choose another model.
        if (!configuredCapability || configuredCapability === capability) return model;
    }
    return fallbackModel;
}

export function selectableModelsByCapability(config: AiConfig, capability?: ModelCapability) {
    if (!capability) return config.models;
    return config.channels.flatMap((channel) => channel.models.filter((model) => model.capability === capability).map((model) => encodeChannelModel(channel.id, model.name)));
}

/** The user script (if any) attached to a model; empty string means use the system default call. */
export function resolveModelScript(config: AiConfig, value: string) {
    return findChannelModel(config, value)?.model.script?.trim() || "";
}

function isAiConfigReady(config: AiConfig, model: string) {
    const match = findChannelModel(config, model);
    return Boolean(match && match.channel.baseUrl.trim() && match.channel.apiKey.trim());
}

/** 内置的免费语音渠道：本机 Edge 语音合成，不需要任何账号或密钥。 */
export const LOCAL_TTS_CHANNEL_ID = "local-edge-tts";
export const LOCAL_TTS_MODEL_NAME = "edge-tts";
/** 第二个内置语音渠道：本机 CosyVoice2 零样本克隆，最像真人，但首条要等模型加载。 */
export const LOCAL_COSY_CHANNEL_ID = "local-cosy-tts";
export const LOCAL_COSY_MODEL_NAME = "cosyvoice2";
const LOCAL_TTS_CHANNEL_IDS = [LOCAL_TTS_CHANNEL_ID, LOCAL_COSY_CHANNEL_ID];
export const isLocalTtsChannelId = (id: string) => LOCAL_TTS_CHANNEL_IDS.includes(id);
/** 真人音色接好之前，语音模型默认落在 Edge 上；这一版把它迁到 CosyVoice2，只迁一次。 */
const LOCAL_VOICE_MIGRATION_KEY = "infinite-canvas:local-voice-cosy:v1";
/** 用户删掉这些渠道后写标记，之后不再自动补回来。 */
const LOCAL_TTS_OPT_OUT_KEY = "infinite-canvas:local-tts-removed:v1";

/**
 * 这些渠道依赖 vite 里的本地桥接服务 /tts，只有在本机打开画布时才有意义。
 * 线上部署时 window.location 是公网域名，注入进去等于给用户一个必然失败的渠道。
 */
function localTtsChannels(): ModelChannel[] {
    try {
        const { protocol, hostname, origin } = window.location;
        if (!/^https?:$/.test(protocol)) return [];
        if (!["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(hostname)) return [];
        return [
            createModelChannel({
                id: LOCAL_TTS_CHANNEL_ID,
                name: i18n.t("config.channels.localTtsName"),
                baseUrl: `${origin}/tts`,
                apiKey: "local",
                apiFormat: "openai",
                models: [{ name: LOCAL_TTS_MODEL_NAME, capability: "audio" }],
            }),
            createModelChannel({
                id: LOCAL_COSY_CHANNEL_ID,
                name: i18n.t("config.channels.localCosyName"),
                baseUrl: `${origin}/tts`,
                apiKey: "local",
                apiFormat: "openai",
                models: [{ name: LOCAL_COSY_MODEL_NAME, capability: "audio" }],
            }),
        ];
    } catch {
        /* 非浏览器环境（测试）不注入 */
        return [];
    }
}

function withLocalTtsChannel(channels: ModelChannel[]) {
    const missing = LOCAL_TTS_CHANNEL_IDS.filter((id) => !channels.some((channel) => channel.id === id));
    if (!missing.length) return channels;
    try {
        if (localStorage.getItem(LOCAL_TTS_OPT_OUT_KEY)) return channels;
    } catch {
        return channels;
    }
    const presets = localTtsChannels().filter((channel) => missing.includes(channel.id));
    return presets.length ? [...channels, ...presets] : channels;
}

/** 用户主动删除内置语音渠道时调用，避免下次进配置又被补回来。 */
export function dismissLocalTtsChannel() {
    try {
        localStorage.setItem(LOCAL_TTS_OPT_OUT_KEY, "1");
    } catch {
        /* 存不了标记就只影响本次，不阻断删除 */
    }
}

/**
 * 语音模型：用户已经有能用的语音渠道就不动；一个能用的都没有时默认选本机的内置渠道。
 * 内置渠道里优先真人音色（CosyVoice2），它更接近真人；要出片快再手动切 Edge。
 */
function preferredAudioModel(config: AiConfig, channels: ModelChannel[]) {
    const current = normalizeModelOptionValue(config.audioModel || defaultConfig.audioModel, channels);
    if (!channels.some((channel) => isLocalTtsChannelId(channel.id))) return current;
    // 已经选中内置渠道里的某个（用户手动切回 Edge 也算）：尊重选择，别再改回来
    const decoded = current ? decodeChannelModel(current) : null;
    if (decoded && isLocalTtsChannelId(decoded.channelId)) return current;
    const hasUsableAudioChannel = channels.some(
        (channel) =>
            !isLocalTtsChannelId(channel.id) &&
            Boolean(channel.baseUrl.trim() && channel.apiKey.trim()) &&
            channel.models.some((model) => model.capability === "audio"),
    );
    if (hasUsableAudioChannel && current) return current;
    if (channels.some((channel) => channel.id === LOCAL_COSY_CHANNEL_ID)) {
        return encodeChannelModel(LOCAL_COSY_CHANNEL_ID, LOCAL_COSY_MODEL_NAME);
    }
    return encodeChannelModel(LOCAL_TTS_CHANNEL_ID, LOCAL_TTS_MODEL_NAME);
}

/** 补齐默认值并重建渠道/模型列表；持久化恢复和配置导入都走这里，避免缺字段时下游报错。 */
export function normalizeConfigState(persisted: unknown): { config: AiConfig; webdav: WebdavSyncConfig } {
    const persistedState = (persisted || {}) as Partial<ConfigStore>;
    const persistedConfig = (persistedState.config || {}) as Partial<AiConfig>;
    const persistedWebdav = (persistedState.webdav || {}) as Partial<WebdavSyncConfig>;
    const config = { ...defaultConfig, ...persistedConfig };
    // 旧默认是 3 张，已经存进用户本地的配置不会跟着改，这里迁移一次；之后用户手动设回 3 不再覆盖。
    try {
        if (!localStorage.getItem(IMAGE_COUNT_MIGRATION_KEY)) {
            if (config.canvasImageCount === "3") config.canvasImageCount = "1";
            localStorage.setItem(IMAGE_COUNT_MIGRATION_KEY, "1");
        }
    } catch {
        /* 非浏览器环境（测试）跳过迁移 */
    }
    if (!Array.isArray(persistedConfig.channels)) config.channels = [];
    const channels = withLocalTtsChannel(normalizeChannels(config));
    const models = modelOptionsFromChannels(channels);
    // 之前默认落在 Edge 上的语音模型迁到真人音色；用户自己选过的（比如别的渠道的模型）一律不动。
    try {
        if (!localStorage.getItem(LOCAL_VOICE_MIGRATION_KEY)) {
            const edgePreset = encodeChannelModel(LOCAL_TTS_CHANNEL_ID, LOCAL_TTS_MODEL_NAME);
            if (config.audioModel === edgePreset && channels.some((channel) => channel.id === LOCAL_COSY_CHANNEL_ID)) {
                config.audioModel = encodeChannelModel(LOCAL_COSY_CHANNEL_ID, LOCAL_COSY_MODEL_NAME);
            }
            localStorage.setItem(LOCAL_VOICE_MIGRATION_KEY, "1");
        }
    } catch {
        /* 非浏览器环境（测试）跳过迁移 */
    }
    return {
        webdav: { ...defaultWebdavSyncConfig, ...persistedWebdav },
        config: {
            ...config,
            channelMode: "local",
            apiFormat: normalizeApiFormat(config.apiFormat),
            channels,
            models,
            imageModel: normalizeModelOptionValue(config.imageModel || config.model, channels),
            videoModel: normalizeModelOptionValue(config.videoModel, channels),
            textModel: normalizeModelOptionValue(config.textModel || config.model, channels),
            audioModel: preferredAudioModel(config, channels),
            audioVoice: config.audioVoice || defaultConfig.audioVoice,
            audioFormat: config.audioFormat || defaultConfig.audioFormat,
            audioSpeed: config.audioSpeed || defaultConfig.audioSpeed,
            audioInstructions: config.audioInstructions || "",
            reasoningEffort: config.reasoningEffort || "auto",
            videoSeconds: config.videoSeconds || "6",
            vquality: config.vquality || "720",
            videoGenerateAudio: config.videoGenerateAudio || "true",
            videoWatermark: config.videoWatermark || "false",
            videoMode: config.videoMode === "reference" ? "reference" : "frames",
            videoShot: config.videoShot || "auto",
            canvasImageCount: config.canvasImageCount || "3",
            proxyEnabled: Boolean(config.proxyEnabled),
            proxyUrl: config.proxyUrl || DEFAULT_LOCAL_PROXY_URL,
            nodeRegenerateBehavior: config.nodeRegenerateBehavior === "overwrite" ? "overwrite" : "new-node",
            autoFocusOnSelect: Boolean(config.autoFocusOnSelect),
        },
    };
}

export const useConfigStore = create<ConfigStore>()(
    persist(
        (set, get) => ({
            config: defaultConfig,
            webdav: defaultWebdavSyncConfig,
            isConfigOpen: false,
            configTab: "channels",
            shouldPromptContinue: false,
            updateConfig: (key, value) =>
                set((state) => ({
                    config: {
                        ...state.config,
                        [key]: value,
                    },
                })),
            importChannelCredentials: (input) => {
                const currentConfig = get().config;
                const result = upsertChannelCredentials(currentConfig, input);
                if (result.config !== currentConfig) set({ config: result.config });
                return { status: result.status, channelName: result.channelName };
            },
            updateWebdavConfig: (key, value) =>
                set((state) => ({
                    webdav: {
                        ...state.webdav,
                        [key]: value,
                    },
                })),
            isAiConfigReady: (config, model) => isAiConfigReady(config, model),
            openConfigDialog: (shouldPromptContinue = false, configTab = "channels") => set({ isConfigOpen: true, shouldPromptContinue, configTab }),
            setConfigDialogOpen: (isConfigOpen) => set({ isConfigOpen }),
            clearPromptContinue: () => set({ shouldPromptContinue: false }),
        }),
        {
            name: CONFIG_STORE_KEY,
            partialize: (state) => ({ config: state.config, webdav: state.webdav }),
            merge: (persisted, current) => ({ ...current, ...normalizeConfigState(persisted) }),
        },
    ),
);

export function useEffectiveConfig() {
    const config = useConfigStore((state) => state.config);
    return useMemo(() => ({ ...config, channelMode: "local" as const }), [config]);
}

/** Normalize a mixed list of raw model names or model objects into deduped ChannelModel entries. */
export function normalizeChannelModels(models: Array<string | ChannelModel> | undefined): ChannelModel[] {
    const seen = new Set<string>();
    const result: ChannelModel[] = [];
    for (const item of models || []) {
        const name = (typeof item === "string" ? item : item?.name || "").trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const capability = typeof item === "string" ? guessCapability(name) : item.capability || guessCapability(name);
        const script = typeof item === "string" ? undefined : item.script?.trim() || undefined;
        result.push({ name, capability, script });
    }
    return result;
}

export function createModelChannel(channel?: Partial<ModelChannel>): ModelChannel {
    const apiFormat = normalizeApiFormat(channel?.apiFormat);
    return {
        id: channel?.id?.trim() || nanoid(),
        name: channel?.name?.trim() || i18n.t("config.channels.newName"),
        baseUrl: channel?.baseUrl?.trim() || defaultBaseUrlForApiFormat(apiFormat),
        apiKey: channel?.apiKey || "",
        apiFormat,
        models: normalizeChannelModels(channel?.models),
    };
}

export function upsertChannelCredentials(
    config: AiConfig,
    input: { baseUrl?: string | null; apiKey?: string | null },
): ChannelCredentialsImportResult & { config: AiConfig } {
    const rawBaseUrl = input.baseUrl?.trim() || "";
    if (!rawBaseUrl) return { status: "missing-base-url", config };
    if (!isHttpBaseUrl(rawBaseUrl)) return { status: "invalid-base-url", config };

    const baseUrl = normalizeImportedBaseUrl(rawBaseUrl);
    const apiKey = input.apiKey?.trim() || "";
    const matchingIndex = config.channels.findIndex((channel) => normalizedBaseUrlKey(channel.baseUrl) === normalizedBaseUrlKey(baseUrl));

    if (matchingIndex >= 0) {
        const existing = config.channels[matchingIndex];
        if (existing.baseUrl === baseUrl && (!apiKey || existing.apiKey === apiKey)) {
            return { status: "updated", channelName: existing.name, config };
        }
        const updated = { ...existing, baseUrl, ...(apiKey ? { apiKey } : {}) };
        const channels = config.channels.map((channel, index) => (index === matchingIndex ? updated : channel));
        return { status: "updated", channelName: existing.name, config: { ...config, channels } };
    }

    const channel = createModelChannel({
        name: importedChannelName(baseUrl),
        baseUrl,
        apiKey,
        apiFormat: "openai",
        models: [],
    });
    return { status: "created", channelName: channel.name, config: { ...config, channels: [...config.channels, channel] } };
}

function isHttpBaseUrl(baseUrl: string) {
    try {
        const url = new URL(baseUrl);
        return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname);
    } catch {
        return false;
    }
}

function normalizedBaseUrlKey(baseUrl: string) {
    try {
        return stripTrailingApiVersion(normalizeImportedBaseUrl(baseUrl));
    } catch {
        return stripTrailingApiVersion(baseUrl.trim().replace(/\/+$/, ""));
    }
}

function normalizeImportedBaseUrl(baseUrl: string) {
    const url = new URL(baseUrl.trim());
    url.hash = "";
    return url.toString().replace(/\/+$/, "");
}

function stripTrailingApiVersion(baseUrl: string) {
    return baseUrl.replace(/\/v1$/i, "");
}

function importedChannelName(baseUrl: string) {
    const hostname = new URL(baseUrl).hostname;
    return hostname.replace(/^(?:www|api)\./i, "") || i18n.t("config.channels.newName");
}

export function encodeChannelModel(channelId: string, model: string) {
    return `${channelId}${CHANNEL_MODEL_SEPARATOR}${model.trim()}`;
}

export function isChannelModelValue(value: string) {
    return value.includes(CHANNEL_MODEL_SEPARATOR);
}

export function decodeChannelModel(value: string) {
    const index = value.indexOf(CHANNEL_MODEL_SEPARATOR);
    if (index < 0) return null;
    return { channelId: value.slice(0, index), model: value.slice(index + CHANNEL_MODEL_SEPARATOR.length) };
}

export function modelOptionName(value: string) {
    return decodeChannelModel(value)?.model || value;
}

export function modelOptionLabel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    if (!decoded) return value;
    const channel = config.channels.find((item) => item.id === decoded.channelId);
    // 模型名只到族：秒数/比例交给参数区，左侧不再出现「· 8s · 横屏」
    const name = prettyModelFamily(decoded.model);
    if (!channel) return name;
    // 同一个模型名只有这一个渠道提供时，不拼渠道名：胶囊本来就窄，多几个字就被省略号吃掉
    const providers = config.channels.filter((item) => item.models.some((model) => model.name === decoded.model));
    return providers.length > 1 ? `${name}（${channel.name}）` : name;
}

export function modelOptionsFromChannels(channels: ModelChannel[]) {
    return uniqueModelOptions(channels.flatMap((channel) => channel.models.map((model) => encodeChannelModel(channel.id, model.name))));
}

export function normalizeModelOptionValue(value: string | undefined, channels: ModelChannel[]) {
    const model = (value || "").trim();
    if (!model) return "";
    const decoded = decodeChannelModel(model);
    if (decoded) {
        const channel = channels.find((item) => item.id === decoded.channelId);
        return channel && channel.models.some((item) => item.name === decoded.model) ? model : "";
    }
    const channel = channels.find((item) => item.models.some((entry) => entry.name === model)) || channels[0];
    return channel && channel.models.some((item) => item.name === model) ? encodeChannelModel(channel.id, model) : model;
}

export function resolveModelChannel(config: AiConfig, value: string) {
    const decoded = decodeChannelModel(value);
    const model = decoded?.model || value;
    const matched = decoded ? config.channels.find((channel) => channel.id === decoded.channelId) : config.channels.find((channel) => channel.models.some((item) => item.name === model));
    return matched || config.channels[0] || createModelChannel({ id: "default", name: i18n.t("config.channels.defaultName"), baseUrl: config.baseUrl, apiKey: config.apiKey, apiFormat: config.apiFormat, models: config.models.map(modelOptionName).map((name) => ({ name, capability: guessCapability(name) })) });
}

export function resolveModelRequestConfig(config: AiConfig, value: string) {
    const channel = resolveModelChannel(config, value);
    return {
        ...config,
        model: modelOptionName(value || config.model),
        baseUrl: channel.baseUrl,
        apiKey: channel.apiKey,
        apiFormat: channel.apiFormat,
    };
}

function normalizeChannels(config: AiConfig) {
    const persistedChannels = Array.isArray(config.channels) ? config.channels : [];
    const channels = persistedChannels.map((channel, index) =>
        createModelChannel({
            ...channel,
            id: channel.id || (index === 0 ? "default" : `channel-${index + 1}`),
            name: channel.name || (index === 0 ? i18n.t("config.channels.defaultName") : i18n.t("config.channels.indexedName", { index: index + 1 })),
            models: normalizeChannelModels(channel.models),
        }),
    );
    if (!channels.length) {
        channels.push(
            createModelChannel({
                id: "default",
                name: i18n.t("config.channels.defaultName"),
                baseUrl: config.baseUrl || defaultConfig.baseUrl,
                apiKey: config.apiKey || "",
                apiFormat: config.apiFormat || defaultConfig.apiFormat,
                models: normalizeChannelModels([config.model, config.imageModel, config.videoModel, config.textModel, config.audioModel].map(modelOptionName)),
            }),
        );
    }
    return channels;
}

export function defaultBaseUrlForApiFormat(apiFormat: ApiCallFormat) {
    if (apiFormat === "gemini") return GEMINI_BASE_URL;
    return OPENAI_BASE_URL;
}

function normalizeApiFormat(apiFormat: unknown): ApiCallFormat {
    return apiFormat === "gemini" ? apiFormat : "openai";
}

function uniqueModelOptions(models: string[]) {
    return Array.from(new Set((models || []).map((model) => model.trim()).filter(Boolean)));
}

export function buildApiUrl(baseUrl: string, path: string) {
    const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "");
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
    const apiBaseUrl = lowerBaseUrl.endsWith("/v1") ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`;
    return withLocalProxy(`${apiBaseUrl}${path}`);
}

export function normalizeLocalProxyUrl(value: string) {
    const trimmed = value.trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

/** Prefix an outgoing request with the local forwarding proxy so the browser is not blocked by CORS. */
export function withLocalProxy(url: string) {
    const { proxyEnabled, proxyUrl } = useConfigStore.getState().config;
    if (!proxyEnabled || !/^https?:\/\//i.test(url)) return url;
    const base = normalizeLocalProxyUrl(proxyUrl);
    if (!base || url.startsWith(`${base}/`)) return url;
    return `${base}/${url}`;
}
