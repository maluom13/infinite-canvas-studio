import { modelOptionsFromChannels, normalizeModelOptionValue, useConfigStore, type ChannelModel, type ModelChannel } from "@/stores/use-config-store";

/**
 * 把本机 Grok 通道接成画布的一个渠道。
 *
 * 和 Flow 一样：只加渠道，不改用户已经选好的默认模型。
 * 模型不是固定四个：免费号只有 `grok-imagine-image-lite`，Pro 出图 / 编辑 / 视频要 SuperGrok。
 * 所以这里按账号实际有的权限挂模型 —— 挂上去却用不了的模型比不挂更糟。
 */

export const GROK_CHANNEL_ID = "grok-local";
export const GROK_PROXY_BASE = "/grok/v1";

const LITE: ChannelModel = { name: "grok-imagine-image-lite", capability: "image" };
const IMAGINE: ChannelModel = { name: "grok-imagine-image", capability: "image" };
const PRO: ChannelModel = { name: "grok-imagine-image-pro", capability: "image" };
const EDIT: ChannelModel = { name: "grok-imagine-image-edit", capability: "image" };
const VIDEO: ChannelModel = { name: "grok-imagine-video", capability: "video" };

type Status = {
    running?: boolean;
    accounts?: Array<{ status?: string }>;
    entitlement?: { image?: boolean; imagePro?: boolean; video?: boolean };
};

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
        .catch(() => null)) as Status | null;
    if (!status?.running) return false;
    if (!status.accounts?.length) return false;

    const models = desiredModels(status.entitlement);
    const config = useConfigStore.getState().config;
    const existing = config.channels.find((channel) => channel.id === GROK_CHANNEL_ID);
    const sameModels = existing && existing.models.map((item) => item.name).join(",") === models.map((item) => item.name).join(",");
    const unchanged = existing && existing.baseUrl === GROK_PROXY_BASE && sameModels;
    if (unchanged) return false;

    const channel: ModelChannel = {
        id: GROK_CHANNEL_ID,
        name: existing?.name || "Grok",
        baseUrl: GROK_PROXY_BASE,
        apiKey: "local-session",
        apiFormat: "openai",
        models,
    };
    const channels = existing ? config.channels.map((item) => (item.id === GROK_CHANNEL_ID ? channel : item)) : [...config.channels, channel];
    // 免费号退化成只剩 lite 时，之前选中的 Pro/视频模型要一起清掉，否则下拉里挂着一个用不了的选项。
    useConfigStore.setState({
        config: {
            ...config,
            channels,
            models: modelOptionsFromChannels(channels),
            imageModel: normalizeModelOptionValue(config.imageModel, channels),
            videoModel: normalizeModelOptionValue(config.videoModel, channels),
        },
    });
    return true;
}

function desiredModels(entitlement?: Status["entitlement"]): ChannelModel[] {
    if (!entitlement?.image) return [LITE];
    const models = [LITE];
    if (entitlement.imagePro) models.push(IMAGINE, PRO, EDIT);
    if (entitlement.video) models.push(VIDEO);
    return models;
}
