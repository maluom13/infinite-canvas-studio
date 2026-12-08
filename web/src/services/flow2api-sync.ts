import { encodeChannelModel, modelOptionsFromChannels, useConfigStore, type ChannelModel, type ModelChannel } from "@/stores/use-config-store";

/**
 * 把本机 Flow 通道接成画布的一个渠道。
 *
 * 和 Muse 的区别：Flow 是「可选的第二个通道」，所以这里只加渠道，不改用户已经选好的
 * 默认图片/视频模型——否则装了 Flow 的人会突然发现出图变成 Veo 的额度。
 */

export const FLOW_CHANNEL_ID = "flow2api-local";
export const FLOW_PROXY_BASE = "/flow/v1";

/**
 * 下拉里只放"模型族"，不放每个时长/画幅的组合。
 *
 * 129 个 id 铺出来没人看得下去；而具体 id（几秒、横竖）本来就能由节点上的
 * 「时长 / 画幅」参数推出来（见 flow-bridge 的 videoModelFor / imageModelFor）。
 * 所以这里只留 3 个图片族 + 4 个视频族。
 */
const FLOW_MODELS: ChannelModel[] = [
    { name: "gemini-3.0-pro-image", capability: "image" },
    { name: "gemini-3.1-flash-image", capability: "image" },
    { name: "gemini-3.1-flash-lite-image", capability: "image" },
    { name: "veo-3.1-lite", capability: "video" },
    { name: "veo-3.1-fast", capability: "video" },
    { name: "veo-3.1-quality", capability: "video" },
    { name: "omni-1.2-flash", capability: "video" },
];

/** 老配置里存的是具体 id（veo-3.1-lite-8s-landscape），换成族名，别让用户的选择失效 */
const toFamily = (value?: string) => {
    const model = (value || "").trim();
    const match = /^(veo-3\.1-(?:lite|fast|quality)|omni-1\.2-flash|gemini-3\.0-pro-image|gemini-3\.1-flash-lite-image|gemini-3\.1-flash-image)/.exec(model);
    return match ? match[1] : "";
};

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
        // 渠道名要短：模型胶囊里会拼成「模型（渠道）」，太长就会被省略号吃掉
        name: existing?.name && existing.name !== "Flow (Google)" ? existing.name : "Flow",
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
    // 老值可能是具体 id：换成族名，避免"选好的模型变空"
    const migrate = (value: string): string => {
        const decoded = value?.startsWith(`${FLOW_CHANNEL_ID}::`) ? value.slice(FLOW_CHANNEL_ID.length + 2) : "";
        if (!decoded) return value;
        const family = toFamily(decoded);
        return family ? encodeChannelModel(FLOW_CHANNEL_ID, family) : value;
    };
    useConfigStore.setState({
        config: {
            ...config,
            channels,
            models: modelOptionsFromChannels(channels),
            videoModel: migrate(config.videoModel),
            imageModel: migrate(config.imageModel),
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
