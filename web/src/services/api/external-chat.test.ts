import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chatModels, relayUrl, sendExternalChat } from "./external-chat";
import { readRelayAccount } from "./relay-account";

test("导入 CLIProxyAPI 和 Sub2API 单账号，只保留本次 Codex 授权所需字段", async () => {
    const expected = { accessToken: "demo", chatgptAccountId: "test" };
    const account = { type: "codex", access_token: "demo", account_id: "test", refresh_token: "secret", base_url: "https://invalid.example" };
    assert.deepEqual(readRelayAccount(JSON.stringify(account)), expected);
    assert.deepEqual(readRelayAccount(JSON.stringify({ accounts: [{ type: "oauth", platform: "openai", credentials: {
        access_token: "demo", chatgpt_account_id: "test", refresh_token: "secret",
    } }] })), expected);
    for (const bad of [{ accounts: [account, account] }, { ...account, type: "antigravity" }, { ...account, disabled: true }, {}]) {
        assert.throws(() => readRelayAccount(JSON.stringify(bad)));
    }
    assert.throws(() => readRelayAccount("invalid"), /无法解析/);
    await assert.rejects(chatModels({ url: "https://example.org", key: JSON.stringify(account), model: "" }, false, new AbortController().signal), /账号文件/);
});
import { replyNode, selectedCopy } from "../../lib/agent/external-turn";

test("反代接受根地址、带前缀的路径和完整请求地址", () => {
    assert.equal(relayUrl("http://127.0.0.1:8080/"), "http://127.0.0.1:8080/v1/chat/completions");
    assert.equal(relayUrl("https://example.org/gateway/v1/"), "https://example.org/gateway/v1/chat/completions");
    assert.equal(relayUrl("https://example.org/v1/chat/completions", true), "https://example.org/v1/models");
    assert.equal(relayUrl("https://example.org/v1/responses"), "https://example.org/v1/responses");
    assert.equal(relayUrl("https://example.org/custom/responses", true), "https://example.org/custom/models");
    for (const url of ["http://example.org", "https://user:pass@example.org", "https://example.org/v1?key=test", "file:///tmp"]) {
        assert.throws(() => relayUrl(url));
    }
});

test("只引用主动选中的文字与提示词，创建配置不会提交生成", () => {
    const box = { position: { x: 80, y: 120 }, width: 340, height: 240, title: "标题" };
    const snapshot = {
        projectId: "demo", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: ["a", "b", "c"], connections: [],
        nodes: [
            { ...box, type: "image", id: "a", metadata: { content: "data:image/hidden" } },
            { ...box, type: "text", id: "b", metadata: { content: "场景" } },
            { ...box, type: "config", id: "c", metadata: { composerContent: "动作" } },
            { ...box, type: "text", id: "d", metadata: { content: "未选中内容" } },
        ],
    };
    assert.equal(selectedCopy(snapshot), "场景\n\n动作");
    const op = replyNode(snapshot, "video", "镜头慢慢推进", "muse-video");
    assert.equal(op.type, "add_node");
    if (op.type !== "add_node") return;
    assert.equal(op.metadata?.generationMode, "video");
    assert.equal(op.metadata?.composerContent, "镜头慢慢推进");
    assert.ok(op.position!.y >= 360);
});

test("本机反代接收模型列表、Chat Completions 和 Responses 请求，失败不回显密钥", async () => {
    const calls: string[] = [];
    const server = createServer(async (req, res) => {
        const path = req.url || "";
        calls.push(path);
        if (req.headers.authorization !== "Bearer demo-key" || req.headers["x-canvas-agent-token"]) {
            res.writeHead(401).end(JSON.stringify({ error: "sensitive-key" }));
            return;
        }
        if (path === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "demo" }, { id: "demo" }] }));
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const data = JSON.parse(raw);
        const responses = path === "/v1/responses";
        const lines = responses ? data.input : data.messages;
        if (data.model !== "demo" || lines[0].content !== "提示词" || data.stream !== false) return res.writeHead(400).end();
        res.end(JSON.stringify(responses
            ? { output: [{ content: [{ type: "output_text", text: "分镜" }] }] }
            : { choices: [{ message: { content: "文案" } }] }));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
        const endpoint = server.address();
        if (!endpoint || typeof endpoint === "string") throw new Error("本机接口没有启动");
        const address = { url: "http://127.0.0.1:" + endpoint.port, key: "demo-key", model: "demo" };
        const signal = new AbortController().signal;
        const messages = [{ role: "user" as const, content: "提示词" }];
        assert.deepEqual(await chatModels(address, false, signal), ["demo"]);
        assert.equal(await sendExternalChat(address, false, messages, signal), "文案");
        assert.equal(await sendExternalChat({ ...address, url: address.url + "/v1/responses" }, false, messages, signal), "分镜");
        await assert.rejects(chatModels({ ...address, key: "sensitive-key" }, false, signal), (err: Error) => {
            return err.message.includes("认证失败") && !err.message.includes("sensitive-key");
        });
        assert.deepEqual(calls, ["/v1/models", "/v1/chat/completions", "/v1/responses", "/v1/models"]);
    } finally {
        server.close();
    }
});
