import { encodeChannelModel, modelOptionsFromChannels, useConfigStore, type ChannelModel, type ModelChannel } from "@/stores/use-config-store";

/**
 * 把本机 Flow 通道接成画布的一个渠道。
 *
 * 和 Muse 的区别：Flow 是「可选的第二个通道」，所以这里只加渠道，不改用户已经选好的
 * 默认图片/视频模型——否则装了 Flow 的人会突然发现出图变成 Veo 的额度。
 */

export const FLOW_CHANNEL_ID = "flow2api-local";
export const FLOW_PROXY_BASE = "/flow/v1";

/** 109 个模型全塞进下拉没法用，只留最常用的几档。 */
const FLOW_MODELS: ChannelModel[] = [
    // 图片：Flow 里的 Nano Banana 2.1 / 2 Lite 两档（各三种画幅）
    { name: "gemini-3.1-flash-image-landscape", capability: "image" },
    { name: "gemini-3.1-flash-image-portrait", capability: "image" },
    { name: "gemini-3.1-flash-image-square", capability: "image" },
    { name: "gemini-3.1-flash-lite-image-landscape", capability: "image" },
    { name: "gemini-3.1-flash-lite-image-portrait", capability: "image" },
    { name: "gemini-3.1-flash-lite-image-square", capability: "image" },
    // 视频：Veo 3.1 的 lite / fast / quality，加 Omni 两档
    { name: "veo-3.1-lite-4s-landscape", capability: "video" },
    { name: "veo-3.1-lite-6s-landscape", capability: "video" },
    { name: "veo-3.1-lite-8s-landscape", capability: "video" },
    { name: "veo-3.1-lite-8s-portrait", capability: "video" },
    { name: "veo-3.1-fast-8s-landscape", capability: "video" },
    { name: "veo-3.1-fast-8s-portrait", capability: "video" },
    { name: "veo-3.1-quality-8s-landscape", capability: "video" },
    { name: "omni-1.2-flash-8s-landscape", capability: "video" },
    { name: "omni-1.2-flash-10s-landscape", capability: "video" },
];

let inFlight: Promise<boolean> | null = null;

export function syncFlow2apiChannel(): Promise<boolean> {
    if (inFlight) return inFlight;
    inFlight = run().finally(() => {
        inFlight = null;
    });
    return inFlight;
}

async function run() {
    const status = (await fetch("/flow/status", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)) as { running?: boolean; accounts?: Array<{ email?: string; active?: boolean }> } | null;
    // 服务没跑或者没有账号时不建渠道：建了也是每次报错。
    if (!status?.running) return false;
    if (!status.accounts?.some((account) => account.active !== false)) return false;

    const config = useConfigStore.getState().config;
    const existing = config.channels.find((channel) => channel.id === FLOW_CHANNEL_ID);
    const models = mergeModels(existing?.models || []);
    const channel: ModelChannel = {
        id: FLOW_CHANNEL_ID,
        name: existing?.name || "Flow (Google)",
        baseUrl: FLOW_PROXY_BASE,
        apiKey: "local-session",
        apiFormat: "openai",
        models,
    };
    const unchanged = Boolean(existing)
        && existing!.baseUrl === channel.baseUrl
        && existing!.name === channel.name
        && existing!.models.length === channel.models.length
        && existing!.models.every((item, index) => item.name === channel.models[index]?.name);
    if (unchanged) return false;

    const channels = existing ? config.channels.map((item) => (item.id === FLOW_CHANNEL_ID ? channel : item)) : [...config.channels, channel];
    useConfigStore.setState({
        config: {
            ...config,
            channels,
            models: modelOptionsFromChannels(channels),
        },
    });
    return true;
}

function mergeModels(current: ChannelModel[]) {
    // 按 FLOW_MODELS 的顺序排：图片在前、同档位聚在一起，别让新补的模型零散地吊在末尾
    const rank = new Map(FLOW_MODELS.map((model, index) => [model.name, index]));
    const merged = FLOW_MODELS.map((model) => current.find((item) => item.name === model.name) || { ...model });
    for (const item of current) if (!rank.has(item.name)) merged.push(item);
    return merged;
}

/** 面板里「用 Flow 出图」的入口：只切模型，不动渠道。 */
export function pickFlowModel(capability: "image" | "video") {
    const config = useConfigStore.getState().config;
    const channel = config.channels.find((item) => item.id === FLOW_CHANNEL_ID);
    const model = channel?.models.find((item) => item.capability === capability);
    if (!model) return false;
    useConfigStore.setState({
        config: {
            ...config,
            ...(capability === "image" ? { imageModel: encodeChannelModel(FLOW_CHANNEL_ID, model.name) } : { videoModel: encodeChannelModel(FLOW_CHANNEL_ID, model.name) }),
        },
    });
    return true;
}
