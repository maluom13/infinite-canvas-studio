export type ChatEndpoint = { url: string; key: string; model: string; magpie?: boolean };
export type ChatLine = { role: "user" | "assistant"; content: string };
export type AntigravityStatus = { installed: boolean; loggedIn: boolean; error?: string };

export class MagpieOffline extends Error {}

export function relayUrl(address: string, models = false) {
    let url: URL;
    try { url = new URL(address.trim()); } catch { throw new Error("请填写完整的反代地址，例如 https://你的域名/v1"); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) throw new Error("请使用 HTTPS 地址。本机接口可使用 http://127.0.0.1。");
    if (url.username || url.password || url.search || url.hash) throw new Error("地址中请勿填写账号、参数或密钥。");
    const path = url.pathname.replace(/\/+$/, "");
    const base = path.replace(/\/(?:chat\/completions|responses|models)$/, "");
    url.pathname = (base || "/v1") + (models ? "/models" : path.endsWith("/responses") ? "/responses" : "/chat/completions");
    return url.href;
}

async function request(url: string, key: string, signal: AbortSignal, body?: unknown, local = false) {
    const headers: Record<string, string> = {};
    const magpie = url.startsWith("/local-magpie/");
    if (magpie) headers["X-Canvas-Local"] = "1";
    else if (local) {
        if (!key || !/^https?:\/\//.test(url)) throw new Error("请先连接本地 Agent。");
        headers["x-canvas-agent-token"] = key;
    } else if (key.trim()) {
        if (/^[{\[]/.test(key.trim())) throw new Error("请在「账号文件」中导入 JSON，API Key 栏仅支持接口密钥。");
        headers.Authorization = "Bearer " + key.trim();
    }
    if (body) headers["Content-Type"] = "application/json";
    const response = await fetch(url, {
        method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, signal, headers,
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
    }).catch((error) => {
        if (signal.aborted) throw error;
        throw new Error(local ? "无法连接本地 Agent，请检查画布服务。" : "无法连接反代，请检查地址、服务和浏览器跨域设置。");
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.error && !data?.ok) {
        if (magpie && response.status === 502 && data?.error === "Magpie unavailable") {
            throw new MagpieOffline("未连接到本机 Magpie");
        }
        if (magpie && response.status === 502) throw new Error("Magpie 上游服务不可用，请检查路由或更换模型。");
        if (response.status === 404 && local) throw new Error("本地 Agent 缺少反重力接口，请更新并重启画布。");
        if (response.status === 401 || response.status === 403) throw new Error(local ? "画布连接失效，请重新连接本地 Agent。" : "反代认证失败，请检查 Key 和模型权限。");
        if (local && typeof data?.error === "string") throw new Error(data.error);
        if (response.status === 429) throw new Error("反代额度不足或请求过于频繁，请检查服务商账户。");
        throw new Error("接口请求失败（HTTP " + response.status + "），请检查地址、模型和接口类型。");
    }
    if (!data) throw new Error("接口没有返回 JSON，请检查是否填成了网页地址。");
    return data;
}

function agyUrl(url: string) {
    return url.trim().replace(/\/+$/, "") + "/agent/antigravity";
}

export async function antigravityAccount(address: ChatEndpoint, login: boolean, signal: AbortSignal): Promise<AntigravityStatus> {
    const path = login ? "/login" : "/status";
    const data = await request(agyUrl(address.url) + path, address.key, signal, login ? {} : undefined, true);
    if (typeof data.loggedIn !== "boolean") throw new Error("无法识别反重力登录状态，请重启本地 Agent。");
    return { installed: data.installed === true, loggedIn: data.loggedIn, error: data.error };
}

export async function chatModels(address: ChatEndpoint, local: boolean, signal: AbortSignal): Promise<string[]> {
    const url = address.magpie ? "/local-magpie/v1/models" : local ? agyUrl(address.url) + "/v1/models" : relayUrl(address.url, true);
    const result = await request(url, address.key, signal, undefined, local);
    const names = new Set<string>();
    if (Array.isArray(result.data)) for (const model of result.data) {
        if (typeof model?.id === "string" && model.id.trim()) names.add(model.id.trim());
    }
    if (!names.size) throw new Error("未读取到模型列表，可以手动填写模型 ID。");
    return [...names];
}

export async function sendExternalChat(address: ChatEndpoint, local: boolean, messages: ChatLine[], signal: AbortSignal): Promise<string> {
    const model = address.model.trim();
    if (!local && !model) throw new Error("请先选择或填写反代模型。");
    const url = address.magpie ? "/local-magpie/v1/chat/completions" : local ? agyUrl(address.url) + "/v1/chat/completions" : relayUrl(address.url);
    const input = url.endsWith("/responses") ? { input: messages } : { messages };
    // 外接只需要短文本回复。限制输出可明显降低反代首字节等待时间。
    const data = await request(url, address.key, signal, { ...input, model, stream: false, max_tokens: 900 }, local);
    const content = data.choices?.[0]?.message?.content ?? data.output_text;
    if (typeof content === "string" && content.trim()) return content.trim();
    const blocks = Array.isArray(content) ? content : Array.isArray(data.output) ? data.output.flatMap((entry: {content?: unknown}) => entry?.content || []) : [];
    const text = blocks.filter((block: {type?: string}) => ["text", "output_text"].includes(block?.type || ""))
        .map((block: {text?: string}) => typeof block.text === "string" ? block.text : "").join("\n").trim();
    if (!text) throw new Error("未收到文字回复，请检查模型是否支持非流式文字对话。");
    return text;
}
