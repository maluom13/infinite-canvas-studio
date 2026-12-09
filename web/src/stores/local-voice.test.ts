import assert from "node:assert/strict";
import test from "node:test";

/**
 * 语音模型的默认值迁移。
 *
 * 真人音色（CosyVoice2）接好之前，内置语音渠道只有 Edge，所以老配置里 audioModel
 * 是 `local-edge-tts::edge-tts`。这一版要把它迁到 `local-cosy-tts::cosyvoice2`，
 * 但只迁一次，用户自己选的模型不能动。
 */

const memory = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
    location: { protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:3010" },
};
(globalThis as unknown as { localStorage: unknown }).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
};

const { buildApiUrl, normalizeConfigState, resolveModelChannel, resolveModelRequestConfig } = await import("./use-config-store");

const EDGE = "local-edge-tts::edge-tts";
const COSY = "local-cosy-tts::cosyvoice2";

test("老配置里落在 Edge 上的语音模型迁到真人音色", () => {
    memory.clear();
    const { config } = normalizeConfigState({ config: { channels: [], audioModel: EDGE } });
    assert.equal(config.audioModel, COSY);
    // 两个内置渠道都在，用户能自己切回去
    assert.ok(config.channels.some((channel) => channel.id === "local-edge-tts"));
    assert.ok(config.channels.some((channel) => channel.id === "local-cosy-tts"));
});

test("用户自己选的第三方语音模型不动", () => {
    memory.clear();
    const { config } = normalizeConfigState({
        config: {
            channels: [
                {
                    id: "mine",
                    name: "我自己配的",
                    baseUrl: "https://example.com/v1",
                    apiKey: "sk-test",
                    apiFormat: "openai",
                    models: [{ name: "my-tts", capability: "audio" }],
                },
            ],
            audioModel: "mine::my-tts",
        },
    });
    assert.equal(config.audioModel, "mine::my-tts");
});

test("迁移只跑一次，之后手动切回 Edge 不会被改回来", () => {
    memory.clear();
    normalizeConfigState({ config: { channels: [], audioModel: EDGE } });
    const { config } = normalizeConfigState({ config: { channels: [], audioModel: EDGE } });
    assert.equal(config.audioModel, EDGE);
});

test("迁移后的模型名解析成本地真人口径，请求打到本地桥接", () => {
    memory.clear();
    const { config } = normalizeConfigState({ config: { channels: [], audioModel: EDGE } });
    const channel = resolveModelChannel(config, config.audioModel);
    assert.equal(channel.id, "local-cosy-tts");
    const request = resolveModelRequestConfig(config, config.audioModel);
    // 桥接按模型名分流：cosyvoice2 → CosyVoice2 通道
    assert.equal(request.model, "cosyvoice2");
    assert.equal(buildApiUrl(request.baseUrl, "/audio/speech"), "http://127.0.0.1:3010/tts/v1/audio/speech");
});
