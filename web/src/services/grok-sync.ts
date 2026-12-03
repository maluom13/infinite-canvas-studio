import { modelOptionsFromChannels, useConfigStore, type ChannelModel, type ModelChannel } from "@/stores/use-config-store";

/**
 * 把本机 Grok 通道接成画布的一个渠道。
 *
 * 和 Flow 一样：只加渠道，不改用户已经选好的默认模型。
 * Grok 的图片/视频能力要付费账号（SuperGrok）；免费账号只有 `*-console` 聊天模型，
 * 所以这里不把聊天模型放进下拉，避免选了不能用。
 */

export const GROK_CHANNEL_ID = "grok-local";
export const GROK_PROXY_BASE = "/grok/v1";

const GROK_MODELS: ChannelModel[] = [
    { name: "grok-imagine-image-lite", capability: "image" },
    { name: "grok-imagine-image", capability: "image" },
    { name: "grok-imagine-image-edit", capability: "image" },
    { name: "grok-imagine-video", capability: "video" },
];

let inFlight: Promise<boolean> | null = null;

export function syncGrokChannel(): Promise<boolean> {
    if (inFlight) return inFlight;
    inFlight = run().finally(() => {
        inFlight = null;
    });
    return inFlight;
}

async function run() {
    const status = (await fetch("/grok/status", { cache: "no-store", headers: { "X-Canvas-Local": "1" } })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)) as { running?: boolean; accounts?: Array<{ status?: string }> } | null;
    if (!status?.running) return false;
    if (!status.accounts?.length) return false;

    const config = useConfigStore.getState().config;
    const existing = config.channels.find((channel) => channel.id === GROK_CHANNEL_ID);
    const models = mergeModels(existing?.models || []);
    const channel: ModelChannel = {
        id: GROK_CHANNEL_ID,
        name: existing?.name || "Grok",
        baseUrl: GROK_PROXY_BASE,
        apiKey: "local-session",
        apiFormat: "openai",
        models,
    };
    const unchanged = existing && existing.baseUrl === channel.baseUrl && existing.name === channel.name && existing.models.length === channel.models.length;
    if (unchanged) return false;

    const channels = existing ? config.channels.map((item) => (item.id === GROK_CHANNEL_ID ? channel : item)) : [...config.channels, channel];
    useConfigStore.setState({ config: { ...config, channels, models: modelOptionsFromChannels(channels) } });
    return true;
}

function mergeModels(current: ChannelModel[]) {
    const merged = [...current];
    for (const model of GROK_MODELS) {
        if (!merged.some((item) => item.name === model.name)) merged.push({ ...model });
    }
    return merged;
}
