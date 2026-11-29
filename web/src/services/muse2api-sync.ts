import { encodeChannelModel, modelOptionsFromChannels, normalizeModelOptionValue, useConfigStore, type ChannelModel, type ModelChannel } from "@/stores/use-config-store";

/**
 * 把 Muse2API 接成画布的一个渠道。
 *
 * 为什么需要这一步：Muse2API 是标准 OpenAI 接口，画布只有在「渠道」里认识它之后，
 * 模型下拉里才会出现 muse-image / muse-video。让用户自己去渠道页填地址、填 Key
 * 是最容易卡住的一步，而这两样东西本机都能查到，所以这里自动完成。
 *
 * 地址用 /muse2api/v1 而不是 127.0.0.1:18610/v1：密钥由画布本地服务在转发时补上，
 * 浏览器拿到的只是占位串，视频结果的媒体地址也能同源取回。
 */

export const MUSE2API_CHANNEL_ID = "muse2api-local";
export const MUSE2API_PROXY_BASE = "/muse2api/v1";

const MUSE_MODELS: ChannelModel[] = [
    { name: "muse-image", capability: "image" },
    { name: "muse-video", capability: "video" },
    { name: "muse-spark", capability: "text" },
];

let inFlight: Promise<boolean> | null = null;

/** 探测 + 接渠道。可以随便重复调用：没有可用账号时什么也不做。 */
export function syncMuse2apiChannel(): Promise<boolean> {
    if (inFlight) return inFlight;
    inFlight = run().finally(() => {
        inFlight = null;
    });
    return inFlight;
}

async function run() {
    const probe = (await fetch("/muse2api/probe", { cache: "no-store" })
        .then((response) => response.json())
        .catch(() => null)) as { available?: boolean; base?: string } | null;
    if (!probe?.available) return false;

    const payload = (await fetch(`/muse2api/accounts?base=${encodeURIComponent(probe.base || "")}`, { cache: "no-store" })
        .then((response) => response.json())
        .catch(() => null)) as { accounts?: { ready?: boolean }[] } | null;
    if (!payload?.accounts?.some((account) => account.ready)) return false;

    const config = useConfigStore.getState().config;
    // 老版本留下的 Muse 渠道有两种：指向 MuseCanvas 的 18611（协议端口，旧版已不再启动），
    // 或者指向 18610。它们现在都连不通，但会一直占着模型下拉。这里认出来直接改成走转发。
    const legacy = config.channels.find((channel) => {
        if (channel.id === MUSE2API_CHANNEL_ID) return false;
        const port = /(?:127\.0\.0\.1|localhost):(\d+)/i.exec(channel.baseUrl)?.[1];
        if (port && /^1861\d$/.test(port)) return true;
        return /muse/i.test(channel.name) || channel.models.some((model) => /^muse-/i.test(model.name));
    });
    const targetId = config.channels.some((channel) => channel.id === MUSE2API_CHANNEL_ID) ? MUSE2API_CHANNEL_ID : legacy?.id || MUSE2API_CHANNEL_ID;
    const existing = config.channels.find((channel) => channel.id === targetId);
    const models = mergeModels(existing?.models || []);
    const channel: ModelChannel = {
        id: targetId,
        // 手动配过渠道的人保留他自己的名字，别改
        name: existing && existing.id === legacy?.id ? existing.name : "Muse",
        baseUrl: MUSE2API_PROXY_BASE,
        apiKey: "local-session",
        apiFormat: "openai",
        models,
    };
    const unchanged =
        existing &&
        existing.baseUrl === channel.baseUrl &&
        existing.apiKey === channel.apiKey &&
        existing.apiFormat === channel.apiFormat &&
        existing.name === channel.name &&
        existing.models.length === channel.models.length;
    if (unchanged) return false;

    const channels = existing ? config.channels.map((item) => (item.id === targetId ? channel : item)) : [...config.channels, channel];
    useConfigStore.setState({
        config: {
            ...config,
            channels,
            models: modelOptionsFromChannels(channels),
            // 只在用户还没选过、或者原来那个模型已经不在了的时候才替他选，别抢已有选择
            ...(normalizeModelOptionValue(config.imageModel, channels) ? {} : { imageModel: encodeChannelModel(channel.id, "muse-image") }),
            ...(normalizeModelOptionValue(config.videoModel, channels) ? {} : { videoModel: encodeChannelModel(channel.id, "muse-video") }),
        },
    });
    return true;
}

function mergeModels(current: ChannelModel[]) {
    const merged = [...current];
    for (const model of MUSE_MODELS) {
        if (!merged.some((item) => item.name === model.name)) merged.push({ ...model });
    }
    return merged;
}
