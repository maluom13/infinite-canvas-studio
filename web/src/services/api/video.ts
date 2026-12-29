import axios from "axios";
import { nanoid } from "nanoid";

import { formatApiError } from "./api-error";
import { museVideoMeta, museVideoPollAttempts, type MuseVideoResult } from "./muse-video-delivery";
import { museWeeklyVideoLimit, weeklyVideoMessage } from "@/lib/canvas/muse-rounds";

import i18n from "@/i18n";
import { dataUrlToFile, readFileAsDataUrl } from "@/lib/image-utils";
import { clampVideoSeconds, computeVideoSize, inferVideoRatio } from "@/lib/media-size";
import { applyVideoShot } from "@/lib/video-shots";
import { getMediaBlob, resolveMediaUrl, uploadMediaFile, type UploadedFile } from "@/services/file-storage";
import { imageToDataUrl } from "@/services/image-storage";
import { boolConfig, buildApiUrl, modelOptionName, resolveModelRequestConfig, resolveModelScript, withLocalProxy, type AiConfig } from "@/stores/use-config-store";
import { runModelPlugin } from "./model-plugin";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

export type VideoGenerationStep = {
    key: string;
    label: string;
    detail?: string;
    status?: string;
    at?: number;
    account?: string;
    accountLabel?: string;
    attempt?: number;
};
export type VideoGenerationDiagnostics = {
    account?: string;
    accountLabel?: string;
    attempt?: number;
    progress?: number;
    stage?: string;
    status?: string;
    createdAt?: number;
    updatedAt?: number;
    startedAt?: number;
    queueElapsed?: number;
    elapsed?: number;
    totalElapsed?: number;
    lastError?: string;
    steps?: VideoGenerationStep[];
};
type VideoResponse = {
    id: string;
    result?: MuseVideoResult;
    resume_day?: string;
    status?: string;
    error?: { message?: string };
    url?: string;
    result_url?: string;
    video_url?: string;
    content?: { video_url?: string; url?: string } | null;
    account?: string;
    account_label?: string;
    attempt?: number;
    progress?: number;
    stage?: string;
    created_at?: number;
    updated_at?: number;
    started_at?: number;
    queue_elapsed?: number;
    elapsed?: number;
    total_elapsed?: number;
    last_error?: string;
    steps?: unknown;
};
type ApiVideoResponse = VideoResponse | { code?: number | string; data?: VideoResponse | null; msg?: string; message?: string; error?: { message?: string } };
type ApiEnvelope<T> = T | { code?: number | string; data?: T | null; msg?: string; message?: string; error?: { message?: string } };
type RequestOptions = { signal?: AbortSignal; onQuotaWait?: (day?:string)=>void };
type VideoMediaOptions = RequestOptions & { videos?: ReferenceVideo[]; audios?: ReferenceAudio[] };
const apiText = (key: string, options?: Record<string, unknown>) => i18n.t(`apiErrors.${key}`, options);

export type VideoGenerationResult = { blob?: Blob; url?: string; mimeType?: string; taskId?: string; diagnostics?: VideoGenerationDiagnostics; videoMeta?: ReturnType<typeof museVideoMeta> };
export type StoredVideoFile = UploadedFile & {
    videoTaskId?: string;
    generationDiagnostics?: VideoGenerationDiagnostics;
};
export type VideoGenerationTask = { id: string; provider: "openai" | "gemini" | "plugin"; model: string; diagnostics?: VideoGenerationDiagnostics };
type GeminiInlineData = { bytesBase64Encoded: string; mimeType: string };
type GeminiVideoOperation = {
    name?: string;
    done?: boolean;
    error?: { message?: string };
    response?: { generateVideoResponse?: { generatedSamples?: Array<{ video?: { uri?: string } }> } };
};
export type VideoGenerationTaskState =
    | { status: "pending"; resumeDay?: string; diagnostics?: VideoGenerationDiagnostics }
    | { status: "completed"; result: VideoGenerationResult; diagnostics?: VideoGenerationDiagnostics }
    | { status: "failed"; error: string; diagnostics?: VideoGenerationDiagnostics };

/** Results for scripted (plugin) video models, which run their own create+poll in one shot at task creation. */
const pluginVideoResults = new Map<string, VideoGenerationResult>();

function aiApiUrl(config: AiConfig, path: string) {
    return buildApiUrl(config.baseUrl, path);
}

function aiHeaders(config: AiConfig, contentType?: string) {
    return {
        Authorization: `Bearer ${config.apiKey}`,
        ...(contentType ? { "Content-Type": contentType } : {}),
    };
}

export async function requestVideoGeneration(config: AiConfig, prompt: string, references: ReferenceImage[] = [], options?: VideoMediaOptions): Promise<VideoGenerationResult> {
    return waitForVideoGenerationTask(config, await createVideoGenerationTask(config, prompt, references, options), options);
}

const isSlowLocalVideo = (config: AiConfig) => /doubao|muse2api|\/muse\b|flow|grok/i.test(config.baseUrl);

export async function waitForVideoGenerationTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationResult> {
    const maxAttempts = museVideoPollAttempts(task.model, config.videoSeconds) ?? (isSlowLocalVideo(config) ? 300 : 120);
    let waiting = false;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
        const state = await pollVideoGenerationTask(config, task, options);
        if (state.status === "pending" && state.resumeDay) {
            if (!waiting) options?.onQuotaWait?.(state.resumeDay);
            waiting = true;
            attempt = -1;
            await delay(30000, options?.signal);
            continue;
        }
        if (waiting) options?.onQuotaWait?.();
        waiting = false;
        if (state.status === "completed") return state.result;
        if (state.status === "failed") throw videoTaskFailed(state.error);
        if (attempt === maxAttempts - 1) {
            if (/muse/i.test(task.model)) throw new Error("画布等待超时，后台可能仍在生成。已保留原任务号，请在视频节点查询原任务，避免重复生成。");
            throw new Error(apiText("videoTimeout", { provider: "" }));
        }
        await delay(2500, options?.signal, /muse/i.test(task.model));
    }
    throw new Error(apiText("videoTimeout", { provider: "" }));
}

export function isVideoTaskFailed(error: unknown) {
    return error instanceof Error && error.name === "VideoTaskFailed";
}

function videoTaskFailed(message: string) {
    const error = new Error(message);
    error.name = "VideoTaskFailed";
    return error;
}

export async function createVideoGenerationTask(config: AiConfig, prompt: string, references: ReferenceImage[] = [], options?: VideoMediaOptions): Promise<VideoGenerationTask> {
    const selectedModel = (config.model || config.videoModel).trim();
    const requestConfig = resolveModelRequestConfig(config, selectedModel);
    const script = resolveModelScript(config, selectedModel);
    // 镜头写进提示词：模型对「中景 / 推镜」这类摄影语言的理解，比「拍得近一点」稳得多。
    // 选「多镜头轮换」时这里每次取下一个景别，连续生成就会得到不同镜头。
    // 视频换角色已经把原视频当作唯一的动作与摄影底片，不能再追加全局镜头，
    // 否则「环绕 / 推镜 / 航拍」会覆盖原片机位，导致替换后变成另一条视频。
    const shotPrompt = /视频换角色/.test(prompt)
        ? prompt
        : applyVideoShot(prompt, config.videoShot).prompt;
    if (script) return createPluginVideoTask(requestConfig, selectedModel, script, shotPrompt, references, options);
    assertVideoConfig(requestConfig, requestConfig.model);
    if (requestConfig.apiFormat === "gemini") return createGeminiVideoTask(requestConfig, selectedModel, shotPrompt, references, options);
    return createOpenAIVideoTask(requestConfig, selectedModel, shotPrompt, references, options);
}

export async function pollVideoGenerationTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    if (task.provider === "plugin") {
        const result = pluginVideoResults.get(task.id);
        return result ? { status: "completed", result } : { status: "failed", error: apiText("pluginVideoExpired") };
    }
    const requestConfig = resolveModelRequestConfig(config, task.model);
    assertVideoConfig(requestConfig, requestConfig.model);
    if (task.provider === "gemini") return pollGeminiVideoTask(requestConfig, task, options);
    return pollOpenAIVideoTask(requestConfig, task, options);
}

async function createPluginVideoTask(config: AiConfig, model: string, script: string, prompt: string, references: ReferenceImage[], options?: VideoMediaOptions): Promise<VideoGenerationTask> {
    if (!config.baseUrl.trim()) throw new Error(apiText("baseUrlRequired"));
    if (!config.apiKey.trim()) throw new Error(apiText("apiKeyRequired"));
    const refs = await Promise.all(references.map((image) => imageToDataUrl(image)));
    const videos = await Promise.all((options?.videos || []).map((video) => referenceMediaToFile(video, "ref.mp4", "invalidReferenceVideo", options)));
    const audios = await Promise.all((options?.audios || []).map((audio) => referenceMediaToFile(audio, "ref.mp3", "invalidReferenceAudio", options)));
    const result = videoPluginResult(
        await runModelPlugin({
            capability: "video",
            script,
            config,
            prompt,
            images: refs,
            videos,
            audios,
            params: {
                seconds: normalizeVideoSeconds(config.videoSeconds),
                size: normalizeVideoSize(config.size, config.vquality),
                resolution: normalizeVideoResolution(config.vquality),
                ratio: videoAspectRatio(config.size),
                generateAudio: boolConfig(config.videoGenerateAudio, true),
                watermark: boolConfig(config.videoWatermark, false),
                mode: resolveVideoMode(config.videoMode, refs.length),
            },
            signal: options?.signal,
        }),
    );
    const id = nanoid();
    pluginVideoResults.set(id, result);
    return { id, provider: "plugin", model };
}

function videoPluginResult(result: unknown): VideoGenerationResult {
    if (result instanceof Blob) return { blob: result };
    if (typeof result === "string") return { url: result, mimeType: "video/mp4" };
    if (result && typeof result === "object") {
        const record = result as Record<string, unknown>;
        if (record.blob instanceof Blob) return { blob: record.blob };
        const url = [record.url, record.video_url, record.result_url].find((value) => typeof value === "string" && value) as string | undefined;
        if (url) return { url, mimeType: "video/mp4" };
    }
    throw new Error(apiText("scriptNoVideo"));
}

export async function storeGeneratedVideo(result: VideoGenerationResult): Promise<StoredVideoFile> {
    const attachTrace = (file: UploadedFile): StoredVideoFile => ({
        ...file,
        ...(result.taskId ? { videoTaskId: result.taskId } : {}),
        ...(result.diagnostics ? { generationDiagnostics: result.diagnostics } : {}),
    });
    if (result.blob) return attachTrace(await uploadMediaFile(result.blob, "video", result.videoMeta));
    if (result.url) {
        try {
            return attachTrace(await uploadMediaFile(result.url, "video"));
        } catch {
            return attachTrace({ url: result.url, storageKey: "", bytes: 0, mimeType: result.mimeType || "video/mp4" });
        }
    }
    throw new Error(apiText("noPlayableVideo"));
}

async function createOpenAIVideoTask(config: AiConfig, model: string, prompt: string, references: ReferenceImage[], options?: VideoMediaOptions): Promise<VideoGenerationTask> {
    const images = await Promise.all(references.map(async (image) => dataUrlToFile({ ...image, dataUrl: await imageToDataUrl(image) })));
    const videos = await Promise.all((options?.videos || []).map((video) => referenceMediaToFile(video, "ref.mp4", "invalidReferenceVideo", options)));
    const audios = await Promise.all((options?.audios || []).map((audio) => referenceMediaToFile(audio, "ref.mp3", "invalidReferenceAudio", options)));
    const mode = resolveVideoMode(config.videoMode, images.length);
    const ratio = inferVideoRatio(config.size || "16:9");
    const body = new FormData();
    body.append("model", modelOptionName(model));
    body.append("prompt", prompt);
    body.append("seconds", normalizeVideoSeconds(config.videoSeconds));
    body.append("size", normalizeVideoSize(config.size, config.vquality) || "1280x720");
    if (ratio && ratio !== "auto") {
        body.append("ratio", ratio);
    }
    body.append("resolution_name", normalizeVideoResolution(config.vquality));
    body.append("generate_audio", String(boolConfig(config.videoGenerateAudio, true)));
    body.append("watermark", String(boolConfig(config.videoWatermark, false)));
    body.append("mode", mode);
    if (mode === "frames") {
        if (images[0]) {
            body.append("first_frame", images[0], "first.png");
            body.append("images", images[0], "first.png");
        }
        if (images[1]) {
            body.append("last_frame", images[1], "last.png");
            body.append("images", images[1], "last.png");
        }
    } else {
        images.forEach((file, idx) => {
            body.append("image[]", file, `ref_${idx + 1}.png`);
            body.append("images", file, `ref_${idx + 1}.png`);
        });
    }
    videos.forEach((file) => body.append("video[]", file));
    audios.forEach((file) => body.append("audio[]", file));
    try {
        const created = unwrapVideoResponse((await axios.post<ApiVideoResponse>(aiApiUrl(config, "/videos"), body, { headers: aiHeaders(config), signal: options?.signal })).data);
        if (!created.id) throw new Error(apiText("noVideoTaskId"));
        return { id: created.id, provider: "openai", model, diagnostics: videoDiagnostics(created) };
    } catch (error) {
        throw new Error(readAxiosError(error, apiText("videoTaskCreateFailed"), /muse/i.test(model) ? "submit" : undefined));
    }
}

async function pollOpenAIVideoTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const video = unwrapVideoResponse((await axios.get<ApiVideoResponse>(aiApiUrl(config, `/videos/${task.id}`), { headers: aiHeaders(config), signal: options?.signal })).data);
        const diagnostics = videoDiagnostics(video);
        if (video.status === "waiting_quota" && video.resume_day && /muse/i.test(task.model))
            return { status: "pending", resumeDay: video.resume_day, diagnostics };
        const url = videoResultUrl(video);
        if (url) {
            const received = Date.now();
            const media = await videoResultFromUrl(url, options);
            if (diagnostics && /muse/i.test(task.model)) {
                const steps = diagnostics.steps ??= [];
                steps.push({ key: "canvas_result", label: "画布收到视频地址", at: received / 1000 });
                if (media.blob) steps.push({ key: "canvas_media", label: "画布已读取视频文件", at: Date.now() / 1000 });
            }
            const videoMeta = /muse/i.test(task.model) ? museVideoMeta(video.result, media.blob) : undefined;
            return { status: "completed", result: { ...media, taskId: task.id, diagnostics, videoMeta }, diagnostics };
        }
        if (video.status === "completed") {
            const content = await axios.get<Blob>(aiApiUrl(config, `/videos/${task.id}/content`), { headers: aiHeaders(config), responseType: "blob", signal: options?.signal });
            await assertVideoBlob(content.data);
            return { status: "completed", result: { blob: content.data, taskId: task.id, diagnostics }, diagnostics };
        }
        if (video.status === "failed" || video.status === "cancelled") {
            const error = formatApiError(undefined, video.error, apiText("videoGenerationFailed"));
            if (/muse/i.test(task.model) && museWeeklyVideoLimit(error)) return { status: "failed", error: weeklyVideoMessage, diagnostics };
            if (/muse/i.test(task.model) && /每日视频生成数量上限|daily video generation limit|周额度与赠送额度都已用完|weekly quota/i.test(error)) {
                return { status: "failed", error: "Muse 视频额度暂不可用。首帧无需重做，请等待额度恢复后继续。", diagnostics };
            }
            return { status: "failed", error, diagnostics };
        }
        return { status: "pending", diagnostics };
    } catch (error) {
        throw new Error(readAxiosError(error, apiText("videoTaskQueryFailed"), /muse/i.test(task.model) ? "query" : undefined));
    }
}

async function videoResultFromUrl(url: string, options?: RequestOptions): Promise<VideoGenerationResult> {
    // 同源地址（本机画布转发出来的 Muse2API 媒体）不要再套一层本地代理，
    // 否则会被转到 23210 上，反而取不到。
    const sameOrigin = typeof window !== "undefined" && url.startsWith(`${window.location.origin}/`);
    try {
        const response = await axios.get<Blob>(sameOrigin ? url : withLocalProxy(url), { responseType: "blob", signal: options?.signal });
        await assertVideoBlob(response.data);
        return { blob: response.data };
    } catch (error) {
        if (axios.isCancel(error) || options?.signal?.aborted) throw error;
        return { url, mimeType: "video/mp4" };
    }
}

async function createGeminiVideoTask(config: AiConfig, model: string, prompt: string, references: ReferenceImage[], options?: VideoMediaOptions): Promise<VideoGenerationTask> {
    const images = await Promise.all(references.map((image) => imageToDataUrl(image)));
    const videos = await Promise.all((options?.videos || []).map((video) => referenceMediaToFile(video, "ref.mp4", "invalidReferenceVideo", options)));
    const audios = await Promise.all((options?.audios || []).map((audio) => referenceMediaToFile(audio, "ref.mp3", "invalidReferenceAudio", options)));
    const mode = resolveVideoMode(config.videoMode, images.length);
    const instance: Record<string, unknown> = { prompt };
    if (mode === "frames") {
        if (images[0]) instance.image = parseDataUrlInline(images[0]);
        if (images[1]) instance.lastFrame = parseDataUrlInline(images[1]);
    } else {
        instance.referenceImages = images.map((dataUrl) => ({ image: parseDataUrlInline(dataUrl), referenceType: "asset" }));
    }
    if (videos[0]) instance.video = await fileToGeminiInline(videos[0]);
    if (audios[0]) instance.audio = await fileToGeminiInline(audios[0]);
    try {
        const created = unwrapEnvelope((await axios.post<ApiEnvelope<GeminiVideoOperation>>(geminiVideoUrl(config, model, "predictLongRunning"), {
            instances: [instance],
            parameters: {
                aspectRatio: videoAspectRatio(config.size),
                durationSeconds: Number(normalizeVideoSeconds(config.videoSeconds)) || 8,
                resolution: normalizeVideoResolution(config.vquality),
                generateAudio: boolConfig(config.videoGenerateAudio, true),
                addWatermark: boolConfig(config.videoWatermark, false),
            },
        }, { headers: geminiVideoHeaders(config), signal: options?.signal })).data, apiText("noVideoTask"));
        if (!created.name) throw new Error(apiText("noVideoTaskId"));
        return { id: created.name, provider: "gemini", model };
    } catch (error) {
        throw new Error(readAxiosError(error, apiText("videoTaskCreateFailed")));
    }
}

async function pollGeminiVideoTask(config: AiConfig, task: VideoGenerationTask, options?: RequestOptions): Promise<VideoGenerationTaskState> {
    try {
        const state = unwrapEnvelope((await axios.get<ApiEnvelope<GeminiVideoOperation>>(geminiOperationUrl(config, task.id), { headers: geminiVideoHeaders(config), signal: options?.signal })).data, apiText("videoTaskQueryFailed"));
        if (state.error) return { status: "failed", error: readApiErrorMessage(state.error.message) || apiText("videoGenerationFailed") };
        if (!state.done) return { status: "pending" };
        const uri = state.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
        if (!uri) return { status: "failed", error: apiText("noPlayableVideo") };
        const url = uri.includes("key=") ? uri : `${uri}${uri.includes("?") ? "&" : "?"}key=${config.apiKey}`;
        return { status: "completed", result: await videoResultFromUrl(url, options) };
    } catch (error) {
        throw new Error(readAxiosError(error, apiText("videoTaskQueryFailed")));
    }
}

function assertVideoConfig(config: AiConfig, model: string) {
    if (!model) throw new Error(apiText("videoModelRequired"));
    if (!config.baseUrl.trim()) throw new Error(apiText("baseUrlRequired"));
    if (!config.apiKey.trim()) throw new Error(apiText("apiKeyRequired"));
}

function geminiVideoBaseUrl(config: Pick<AiConfig, "baseUrl">) {
    const normalizedBaseUrl = config.baseUrl.trim().replace(/\/+$/, "");
    const lowerBaseUrl = normalizedBaseUrl.toLowerCase();
    return lowerBaseUrl.endsWith("/v1") || lowerBaseUrl.endsWith("/v1beta") ? normalizedBaseUrl : `${normalizedBaseUrl}/v1beta`;
}

function geminiVideoUrl(config: Pick<AiConfig, "baseUrl">, model: string, action: string) {
    return withLocalProxy(`${geminiVideoBaseUrl(config)}/models/${encodeURIComponent(modelOptionName(model).replace(/^models\//, ""))}:${action}`);
}

function geminiOperationUrl(config: Pick<AiConfig, "baseUrl">, name: string) {
    return withLocalProxy(`${geminiVideoBaseUrl(config)}/${name.replace(/^\//, "")}`);
}

function geminiVideoHeaders(config: Pick<AiConfig, "apiKey">) {
    return { "x-goog-api-key": config.apiKey, "Content-Type": "application/json" };
}

function videoAspectRatio(size: string) {
    const ratio = inferVideoRatio(size);
    return ratio === "auto" ? "16:9" : ratio;
}

function parseDataUrlInline(dataUrl: string, fallbackType = "image/png"): GeminiInlineData {
    const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/);
    return { bytesBase64Encoded: match?.[2] || "", mimeType: match?.[1] || fallbackType };
}

async function fileToGeminiInline(file: File): Promise<GeminiInlineData> {
    return parseDataUrlInline(await readFileAsDataUrl(file), file.type || "application/octet-stream");
}

async function referenceMediaToFile(item: { name: string; type?: string; url?: string; storageKey?: string }, fallbackName: string, errorKey: "invalidReferenceVideo" | "invalidReferenceAudio", options?: RequestOptions) {
    let blob = item.storageKey ? await getMediaBlob(item.storageKey) : null;
    if (!blob) {
        const url = item.storageKey ? await resolveMediaUrl(item.storageKey, item.url || "") : item.url || "";
        if (!url) throw new Error(apiText(errorKey));
        try {
            blob = await (await fetch(url, { signal: options?.signal })).blob();
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") throw error;
            throw new Error(apiText(errorKey));
        }
    }
    if (!blob.size) throw new Error(apiText(errorKey));
    return new File([blob], item.name || fallbackName, { type: item.type || blob.type || "application/octet-stream" });
}

function normalizeVideoSeconds(value: string) {
    return clampVideoSeconds(value);
}

function resolveVideoMode(mode: string | undefined, imageCount: number) {
    if (mode === "reference" || imageCount > 2) return "reference";
    return "frames";
}

function normalizeVideoSize(value: string, resolution?: string) {
    if (value === "auto") return null;
    if (/^\d+x\d+$/.test(value || "")) return value;
    const ratio = inferVideoRatio(value || "16:9");
    if (ratio === "auto") return null;
    return computeVideoSize(resolution || "720", ratio);
}

function normalizeVideoResolution(value: string) {
    if (value === "low") return "480p";
    if (value === "auto" || value === "high" || value === "medium") return "720p";
    const resolution = value.replace(/p$/i, "") || "720";
    return `${resolution}p`;
}

function unwrapVideoResponse(payload: ApiVideoResponse) {
    return unwrapEnvelope(payload, apiText("noVideoTask"));
}

function unwrapEnvelope<T>(payload: ApiEnvelope<T>, emptyMessage: string): T {
    if (!payload) throw new Error(emptyMessage);
    if (typeof payload === "object" && "code" in payload && payload.code !== undefined) {
        if (payload.code !== 0 && payload.code !== "0") throw new Error(readApiErrorMessage(payload) || apiText("requestFailed"));
        if (!payload.data) throw new Error(emptyMessage);
        return payload.data;
    }
    return payload as T;
}

function videoResultUrl(payload: VideoResponse) {
    return [payload.video_url, payload.result_url, payload.url, payload.content?.video_url, payload.content?.url].find((url) => typeof url === "string" && (isPublicMediaUrl(url) || /\.mp4(\?|#|$)/i.test(url)));
}

function videoDiagnostics(payload: VideoResponse): VideoGenerationDiagnostics | undefined {
    const steps = Array.isArray(payload.steps)
        ? payload.steps.filter((step): step is Record<string, unknown> => Boolean(step && typeof step === "object")).map((step) => ({
            key: typeof step.key === "string" ? step.key : "step",
            label: typeof step.label === "string" ? step.label : "任务进度",
            detail: typeof step.detail === "string" ? step.detail : "",
            status: typeof step.status === "string" ? step.status : "done",
            at: typeof step.at === "number" ? step.at : undefined,
            account: typeof step.account === "string" ? step.account : undefined,
            accountLabel: typeof step.account_label === "string" ? step.account_label : undefined,
            attempt: typeof step.attempt === "number" ? step.attempt : undefined,
        }))
        : undefined;
    const diagnostics: VideoGenerationDiagnostics = {
        account: typeof payload.account === "string" ? payload.account : undefined,
        accountLabel: typeof payload.account_label === "string" ? payload.account_label : undefined,
        attempt: typeof payload.attempt === "number" ? payload.attempt : undefined,
        progress: typeof payload.progress === "number" ? payload.progress : undefined,
        stage: typeof payload.stage === "string" ? payload.stage : undefined,
        status: typeof payload.status === "string" ? payload.status : undefined,
        createdAt: typeof payload.created_at === "number" ? payload.created_at : undefined,
        updatedAt: typeof payload.updated_at === "number" ? payload.updated_at : undefined,
        startedAt: typeof payload.started_at === "number" ? payload.started_at : undefined,
        queueElapsed: typeof payload.queue_elapsed === "number" ? payload.queue_elapsed : undefined,
        elapsed: typeof payload.elapsed === "number" ? payload.elapsed : undefined,
        totalElapsed: typeof payload.total_elapsed === "number" ? payload.total_elapsed : undefined,
        lastError: typeof payload.last_error === "string" ? payload.last_error : undefined,
        steps,
    };
    return Object.values(diagnostics).some((value) => value !== undefined && value !== null && (!Array.isArray(value) || value.length)) ? diagnostics : undefined;
}

function readApiErrorMessage(value: unknown): string {
    if (!value) return "";
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value);
            const inner = readApiErrorMessage(parsed) || value;
            if (inner === value && typeof parsed === "object" && Object.keys(parsed).length === 0) return "";
            return inner;
        } catch {
            if (/<[a-z][\s\S]*>/i.test(value)) return apiText("htmlError", { preview: `${value.slice(0, 80)}...` });
            return value;
        }
    }
    if (typeof value !== "object") return "";
    const payload = value as { msg?: unknown; message?: unknown; error?: unknown; detail?: unknown };
    // error may be a string or an object containing a message.
    const errorMsg =
        typeof payload.error === "string"
            ? payload.error
            : (payload.error as { message?: unknown })?.message;
    return (
        readApiErrorMessage(payload.msg) ||
        readApiErrorMessage(payload.message) ||
        readApiErrorMessage(errorMsg) ||
        readApiErrorMessage(payload.detail) ||
        ""
    );
}

function readAxiosError(error: unknown, fallback: string, museStage?: "submit" | "query") {
    if (axios.isCancel(error)) return apiText("requestCanceled");
    if (axios.isAxiosError(error)) {
        if (!error.response && error.code === "ERR_NETWORK") return apiText("videoServiceUnavailable");
        // 把服务端返回的原因和错误码一起带出来，不要只显示「视频任务创建失败（404）」。
        return formatApiError(error.response?.status, error.response?.data, fallback, museStage);
    }
    if (error instanceof DOMException && error.name === "AbortError") return apiText("requestCanceled");
    return error instanceof Error ? formatApiError(undefined, error.message, fallback) : fallback;
}

async function assertVideoBlob(blob: Blob) {
    if (!blob.type.includes("json")) return;
    let payload: { code?: number; msg?: string; error?: { message?: string } };
    try {
        payload = JSON.parse(await blob.text()) as { code?: number; msg?: string; error?: { message?: string } };
    } catch {
        return;
    }
    if (typeof payload.code === "number" && payload.code !== 0) throw new Error(readApiErrorMessage(payload) || apiText("videoDownloadFailed"));
    if (payload.error?.message) throw new Error(readApiErrorMessage(payload.error.message) || payload.error.message);
}

function isPublicMediaUrl(value: string) {
    return /^https?:\/\//i.test(value || "");
}

function delay(ms: number, signal?: AbortSignal, wakeOnVisible = false) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const page = wakeOnVisible && typeof document !== "undefined" ? document : undefined;
        const timer = setTimeout(finish, ms);
        function finish() {
            clearTimeout(timer);
            signal?.removeEventListener("abort", finish);
            page?.removeEventListener("visibilitychange", onVisible);
            if (signal?.aborted) reject(new DOMException("Aborted", "AbortError"));
            else resolve();
        }
        function onVisible() {
            if (!page?.hidden) finish();
        }
        signal?.addEventListener("abort", finish, { once: true });
        page?.addEventListener("visibilitychange", onVisible);
    });
}
