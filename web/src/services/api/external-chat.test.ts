import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { chatModels, relayUrl, sendExternalChat } from "./external-chat";
import { readRelayAccount } from "./relay-account";
import { compactAgentHistory, externalCanvasContext, filmWorkflowPlan, parseFilmWorkflow, polishVideoPrompt } from "../../lib/agent/external-turn";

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

test("单段视频会补齐可执行导演卡，避免只提交大片形容词", () => {
    const polished = polishVideoPrompt("商品在桌上展示", 10, "9:16");
    assert.match(polished, /时间轴/);
    assert.match(polished, /一个连续动作/);
    assert.match(polished, /不新增未提供/);
    assert.match(polished, /0-2秒/);
    assert.match(polished, /严格 9:16 竖屏/);
    assert.match(polished, /环境压迫细节/);
    assert.match(polished, /角色图只负责身份/);
});

test("直播切片提示词会补齐真实互动节奏并拒绝虚构带货信息", () => {
    const polished = polishVideoPrompt("主播拿起杯子介绍材质，抖音直播切片", 10, "1:1");
    assert.match(polished, /直播切片节奏/);
    assert.match(polished, /真实互动/);
    assert.match(polished, /不新增价格、销量、功效/);
    assert.match(polished, /严格 1:1 方形/);
});

test("长视频会补齐 Muse 分段直到覆盖剧本总时长", () => {
    const text = JSON.stringify({ totalSeconds: 60, script: "一个人展示商品", shots: [
        { title: "一", seconds: 20, prompt: "先抬手" },
        { title: "二", seconds: 20, prompt: "再转身" },
    ] });
    const result = filmWorkflowPlan(
        { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] },
        { action: "film_workflow", text }, "fit", { videoModel: "muse-video", vquality: "1080" },
    );
    const configs = result.ops.filter(op => op.type === "add_node" && op.nodeType === "config");
    const seconds = configs.map(op => op.type === "add_node" ? Number(op.metadata?.seconds) : 0);
    assert.equal(seconds.reduce((sum, value) => sum + value, 0), 60);
    assert.ok(seconds.every(value => value >= 1 && value <= 15));
});

test("外接模型未返回 JSON 时，后备分镜不会重复同一条提示词", () => {
    const result = filmWorkflowPlan(
        { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] },
        { action: "film_workflow", text: "一名创作者展示一件手作商品" }, "fallback", { videoModel: "muse-video", vquality: "1080", size: "16:9" },
    );
    const configs = result.ops.filter(op => op.type === "add_node" && op.nodeType === "config");
    assert.equal(configs.length, 4);
    const prompts = configs.map(op => op.type === "add_node" ? String(op.metadata?.prompt || "") : "");
    assert.equal(new Set(prompts).size, 4);
    const titles = configs.map(op => op.type === "add_node" ? op.title : "");
    assert.deepEqual(titles, ["1. 开场钩子 · 15秒", "2. 动作推进 · 15秒", "3. 结果揭示 · 15秒", "4. 记忆点收束 · 15秒"]);
    assert.match(prompts[0], /起势动作/);
    assert.match(prompts[1], /连续动作/);
    assert.match(prompts[2], /细节特写/);
    assert.match(prompts[3], /最终姿态/);
});

test("外接模型返回分镜时，会补上每镜职责和连续性约束", () => {
    const text = JSON.stringify({ totalSeconds: 12, script: "展示杯子", shots: [
        { title: "镜头一", seconds: 6, prompt: "手拿起杯子" },
        { title: "镜头二", seconds: 6, prompt: "杯子放在桌上" },
    ] });
    const result = filmWorkflowPlan(
        { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] },
        { action: "film_workflow", text }, "normalize", { videoModel: "muse-video", vquality: "1080" },
    );
    const prompts = result.ops.filter(op => op.type === "add_node" && op.nodeType === "config")
        .map(op => op.type === "add_node" ? String(op.metadata?.prompt || "") : "");
    assert.equal(prompts.length, 2);
    assert.ok(prompts.every(prompt => /本段职责/.test(prompt) && /连续性要求/.test(prompt)));
});

test("外接模型重复返回同一镜头时，会按镜头职责重写重复段", () => {
    const text = JSON.stringify({ totalSeconds: 30, script: "展示一件商品", shots: [
        { title: "一", seconds: 10, prompt: "人物拿起商品" },
        { title: "二", seconds: 10, prompt: "人物拿起商品" },
        { title: "三", seconds: 10, prompt: "人物拿起商品" },
    ] });
    const result = filmWorkflowPlan(
        { projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [] },
        { action: "film_workflow", text }, "dedupe", { videoModel: "muse-video", vquality: "1080" },
    );
    const prompts = result.ops.filter(op => op.type === "add_node" && op.nodeType === "config")
        .map(op => op.type === "add_node" ? String(op.metadata?.prompt || "") : "");
    assert.equal(new Set(prompts).size, 3);
    assert.match(prompts[1], /主体利益点或核心动作/);
    assert.match(prompts[2], /前面动作带来的变化/);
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
    assert.equal(ops[2].type, "run_generation");
    if (ops[2].type === "run_generation") {
        assert.equal(ops[2].mode, "video");
        assert.equal(ops[2].nodeId, "v");
        assert.ok(ops[2].prompt);
        assert.match(ops[2].prompt!, /^@\[node:i\]\n15秒，16:9横屏/);
        assert.match(ops[2].prompt!, /导演执行卡/);
    }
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

test("外接 Agent 会收到选中素材的可验证元数据，并被约束为可执行镜头", () => {
    const snapshot = {
        projectId: "p", title: "测试画布", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: ["video", "role"], connections: [],
        nodes: [
            { id: "video", type: "video" as const, position: { x: 0, y: 0 }, width: 420, height: 236, title: "原始视频", metadata: { naturalWidth: 1080, naturalHeight: 1080, durationMs: 10000, mimeType: "video/mp4", status: "success", content: "blob:http://127.0.0.1/secret" } },
            { id: "role", type: "image" as const, position: { x: 0, y: 300 }, width: 340, height: 340, title: "角色参考", metadata: { naturalWidth: 1024, naturalHeight: 1536, storageKey: "image:secret", status: "success" } },
        ],
    } as Parameters<typeof externalCanvasContext>[0];
    const context = externalCanvasContext(snapshot);
    assert.match(context, /画布能力与当前工作流/);
    assert.match(context, /参考视频拆镜/);
    assert.match(context, /画布本地负责读取媒体/);
    assert.match(context, /已选参考/);
    assert.match(context, /1080×1080/);
    assert.match(context, /10\.0秒/);
    assert.match(context, /参考职责=原视频时间线/);
    assert.match(context, /参考职责=角色身份/);
    assert.doesNotMatch(context, /blob:http/);
    assert.doesNotMatch(context, /storageKey/);
    const prompt = agentInput([{ role: "user", content: "做一个商品宣传视频" }], snapshot)[0].content;
    assert.match(prompt, /一个连续动作/);
    assert.match(prompt, /film_workflow/);
    assert.match(prompt, /原始视频/);
});

test("空画布也会告诉外接 Agent 能做什么，而不是返回空上下文", () => {
    const context = externalCanvasContext({
        projectId: "empty", title: "新画布", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [], nodes: [],
    } as Parameters<typeof externalCanvasContext>[0]);
    assert.match(context, /画布能力与当前工作流/);
    assert.match(context, /写剧本、做分镜、生成图片、生成视频/);
    assert.match(context, /当前没有可引用的图片/);
});

test("外接 Agent 会读取本地参考视频拆解和生成账号步骤", () => {
    const snapshot = {
        projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: ["video"], connections: [],
        nodes: [{ id: "video", type: "video" as const, position: { x: 0, y: 0 }, width: 420, height: 236, title: "直播样片", metadata: {
            naturalWidth: 1080, naturalHeight: 1080, durationMs: 10000, status: "success",
            referenceAnalysis: "开头直接出现主播手势，中段只保留一次真实互动，结尾停在已有反应。",
            generationAccountLabel: "Muse-02", generationSteps: [{ key: "queue", label: "排队" }, { key: "generate", label: "生成" }, { key: "done", label: "完成" }],
        } }],
    } as Parameters<typeof externalCanvasContext>[0];
    const context = externalCanvasContext(snapshot);
    assert.match(context, /参考素材拆解=开头直接出现主播手势/);
    assert.match(context, /生成账号=Muse-02/);
    assert.match(context, /生成步骤=排队 → 生成 → 完成/);
    const prompt = agentInput([{ role: "user", content: "按参考样片生成同款节奏视频" }], snapshot)[0].content;
    assert.match(prompt, /参考素材拆解/);
    assert.match(prompt, /不能只复述标题/);
});

test("分段工作流会把选中的图片和视频连接到每个视频配置", () => {
    const snapshot = {
        projectId: "p", title: "", viewport: { x: 0, y: 0, k: 1 }, selectedNodeIds: [], connections: [],
        nodes: [
            { id: "video", type: "video" as const, position: { x: 0, y: 0 }, width: 420, height: 236, title: "原片" },
            { id: "image", type: "image" as const, position: { x: 0, y: 300 }, width: 340, height: 340, title: "人物" },
        ],
    };
    const text = JSON.stringify({ title: "测试", script: "脚本", shots: [{ title: "第一镜", seconds: 6, prompt: "人物抬手并停住" }] });
    const result = filmWorkflowPlan(snapshot, { action: "film_workflow", text }, "flow", { videoModel: "muse-video", size: "1:1" }, ["video", "image"]);
    const config = result.ops.find(op => op.type === "add_node" && op.nodeType === "config");
    assert.ok(config && config.type === "add_node");
    assert.equal(config.metadata?.videoMode, "reference");
    assert.equal(result.ops.filter(op => op.type === "connect_nodes" && (op.fromNodeId === "video" || op.fromNodeId === "image")).length, 2);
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
