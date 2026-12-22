import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chatModels, relayUrl, sendExternalChat } from "./external-chat";
import { readRelayAccount } from "./relay-account";
import { compactAgentHistory, filmWorkflowPlan, parseFilmWorkflow } from "../../lib/agent/external-turn";

test("外接历史会压缩到最近内容", () => {
    const history = Array.from({ length: 20 }, (_, i) => ({ role: "user" as const, content: String(i) }));
    assert.equal(compactAgentHistory(history).length, 16);
    assert.equal(compactAgentHistory(history)[0].content, "4");
});

test("一分钟视频拆成剧本、分镜和 Muse 可接受的分段任务", () => {
    const workflow = JSON.stringify({ totalSeconds: 60, title: "练功", script: "完整剧本", shots: [
        { title: "开场", seconds: 15, prompt: "拳手走到木桩前" },
        { title: "推进", seconds: 15, prompt: "拳手连续出拳" },
        { title: "收束", seconds: 15, prompt: "拳手停下并保持姿态" },
        { title: "尾声", seconds: 15, prompt: "镜头缓慢后拉" },
    ] });
    const result = filmWorkflowPlan(
        { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] },
        { action: "film_workflow", text: workflow }, "long", { videoModel: "muse-video", vquality: "1080" },
    );
    assert.equal(parseFilmWorkflow(workflow).shots?.length, 4);
    assert.equal(result.ops.filter(op => op.type === "run_generation").length, 4);
    assert.equal(result.ops.filter(op => op.type === "add_node" && op.nodeType === "text").length, 2);
    assert.equal(result.ops.filter(op => op.type === "add_node" && op.nodeType === "config")
        .every(op => op.type === "add_node" && op.metadata?.seconds !== "60"), true);
});

test("短视频时长允许 1 到 15 秒，超长会走拆段流程", () => {
    const snapshot = { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] };
    const config = { videoModel: "muse-video", imageModel: "muse-image", videoSeconds: "6" };
    const one = canvasPlan(snapshot, { action: "generate_video", text: "1秒，拳手出拳" }, "a", config);
    const fifteen = canvasPlan(snapshot, { action: "generate_video", text: "15秒，拳手连打" }, "b", config);
    assert.equal(one.add.metadata?.seconds, "1");
    assert.equal(fifteen.add.metadata?.seconds, "15");
    assert.equal(parseProposal('{"canvas_action":"generate_video","text":"生成60秒武术视频"}')?.action, "film_workflow");
});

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
import { agentInput, canvasPlan, creativeText, followUp, parseProposal, replyNode, selectedCopy } from "../../lib/agent/external-turn";

test("外接 Agent 从创作回复提取正文，闲聊和追问不提供新稿件", () => {
    assert.equal(creativeText("请写视频提示词", "拳手打木桩"), "拳手打木桩");
    assert.equal(creativeText("换个风格", "已修改<draft>2D 漫画</draft>"), "2D 漫画");
    assert.equal(creativeText("你是谁", "我是画布 Agent"), "");
    assert.equal(creativeText("请写视频提示词", "主题是什么？"), "");
});

test("外接 Agent 沿用上一条提示词，建配置与启动生成分开，引用素材写入编辑器", () => {
    const snapshot = { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [],
        nodes: [{ id: "i", type: "image", position: { x: 0, y: 0 }, width: 340, height: 240, title: "" }] };
    const models = { videoModel: "muse-video", imageModel: "muse-image" };
    const prompt = "15秒，16:9横屏，2D漫画，拳手打木桩";
    const config = { ...models, videoSeconds: "10", vquality: "1080", canvasImageCount: "3", quality: "high" };
    const video = canvasPlan(snapshot, followUp("生成视频", "打木桩")!, "v", config).add.metadata;
    assert.equal(video?.seconds, "10");
    assert.equal(video?.vquality, "1080");
    assert.equal(video?.count, 1);
    const image = canvasPlan(snapshot, followUp("生成图片", "拳手")!, "i2", config).add.metadata;
    assert.equal(image?.count, 3);
    assert.equal(image?.quality, "high");
    const plan = followUp("生成视频", prompt)!;
    assert.equal(canvasPlan(snapshot, plan, "v", config).add.metadata?.seconds, "15");
    const { ops, add } = canvasPlan(snapshot, plan, "v", models, ["i"]);
    assert.equal(add.metadata?.seconds, "15");
    assert.equal(add.metadata?.size, "16:9");
    assert.equal(add.metadata?.model, "muse-video");
    assert.deepEqual(ops[1], { type: "connect_nodes", fromNodeId: "i", toNodeId: "v" });
    assert.deepEqual(ops[2], { type: "run_generation", mode: "video", nodeId: "v", prompt: "@[node:i]\n" + prompt });
    assert.equal(canvasPlan(snapshot, followUp("建视频配置", prompt)!, "c", models).ops.length, 1);
    assert.throws(() => canvasPlan(snapshot, plan, "v", models, ["removed"]));
    for (const line of ["不要生成视频", "如何生成视频", "生成视频提示词", "生成视频？"]) assert.equal(followUp(line, prompt), undefined);
    assert.equal(followUp("生成视频", ""), undefined);
});

test("模型只能提议允许的画布动作，不能指定模型、节点 ID 或删除节点", () => {
    const input = [{ role: "user" as const, content: "生成一张图" }];
    assert.match(agentInput(input)[0].content, /canvas_action/);
    assert.equal(input[0].content, "生成一张图");
    assert.deepEqual(parseProposal('{"canvas_action":"generate_image","text":"蓝天","id":"a","model":"other"}'), { action: "generate_image", text: "蓝天" });
    for (const action of ["delete_node", "constructor", "run_generation"]) {
        assert.equal(parseProposal(JSON.stringify({ canvas_action: action, text: "x" })), undefined);
    }
});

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
