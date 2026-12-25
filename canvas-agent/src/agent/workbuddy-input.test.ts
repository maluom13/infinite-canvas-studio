import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { PassThrough } from "node:stream";
import test from "node:test";
import { WorkbuddyInput, shotContinuation, workbuddyCanvasResult, type Delivery } from "./workbuddy-input.js";

test("续拍请求先建镜头，不改问句、时长或其他指令", () => {
    for (const text of ["继续生成17-18", "继续生成第十七至十八镜", "继续生成17到18的节点"]) {
        assert.match(shotContinuation(text), /canvas_apply_ops/);
    }
    for (const text of ["继续生成17-18秒", "继续生成17-18？", "改写17-18", "继续生成17-18，不要开拍"]) {
        assert.equal(shotContinuation(text), text);
    }
});

test("画布索引保留镜头和连线，导出与选区保留详情", () => {
    const metadata = { generationSteps: ["历史"], status: "loading", videoTaskId: "task" };
    const state = { nodes: [{ id: "a", metadata }, { id: "b", metadata }], connections: [{ fromNodeId: "a", toNodeId: "b" }], selectedNodeIds: ["b"] };
    for (const name of ["canvas_get_state", "canvas_apply_ops"]) {
        const view = JSON.parse(JSON.stringify(workbuddyCanvasResult(name, state)));
        assert.deepEqual(view.connections, state.connections);
        assert.equal(view.nodes[0].metadata.generationSteps, undefined);
        assert.equal(view.nodes[0].metadata.videoTaskId, "task");
        assert.deepEqual(view.nodes[1], state.nodes[1]);
    }
    assert.equal(workbuddyCanvasResult("canvas_export_snapshot", state), state);
    assert.deepEqual(metadata.generationSteps, ["历史"]);
});

const scope = { clientId: "web", threadId: "chat", model: "one", permissionMode: "request", isCurrentCanvas: () => true };

function setup() {
    const input = new WorkbuddyInput(scope);
    const pipe = new PassThrough();
    const messages: { type: string; request_id: string; request: { session_id: string; subtype: string; content_blocks: { text: string }[] } }[] = [];
    pipe.on("data", (data) => messages.push(JSON.parse(String(data))));
    const states: Delivery[] = [];
    input.start(pipe, "先看画布");
    const ack = (i: number, steered: boolean, session_id = "session") => input.acknowledge({
        subtype: "success", request_id: messages[i].request_id, response: { steered, session_id },
    });
    return { input, messages, states, ack };
}

test("WorkBuddy 启动中和运行中收到补充，按顺序发到同一轮，只确认一次", () => {
    const { input, messages, states, ack } = setup();
    input.add("保留构图", (status) => states.push(status));
    assert.equal(messages.length, 1);
    input.ready("session");
    input.ready("session");
    input.add("改成冬天", (status) => states.push(status));
    assert.deepEqual(messages.map((m) => m.type), ["user", "control_request", "control_request"]);
    assert.deepEqual(messages.slice(1).map((m) => m.request.content_blocks[0].text), ["保留构图", "改成冬天"]);
    assert.equal(messages[1].request.subtype, "steer");
    assert.equal(messages[1].request.session_id, "session");
    assert.notEqual(messages[1].request_id, messages[2].request_id);
    ack(2, true);
    ack(2, true);
    ack(1, true);
    input.finish(true);
    assert.deepEqual(states, ["accepted", "accepted"]);
    assert.equal(input.matches(scope), false);
});

test("不同页面、会话、模型、权限及切换项目后不向当前任务注入消息", () => {
    let current = true;
    const input = new WorkbuddyInput({ ...scope, isCurrentCanvas: () => current });
    assert.ok(input.matches(scope));
    for (const field of ["threadId", "clientId", "model", "permissionMode"]) {
        assert.equal(input.matches({ ...scope, [field]: "other" }), false);
    }
    current = false;
    assert.equal(input.matches(scope), false);
});

test("明确拒绝才续接，重复、跨会话和丢失的回执不会重复执行", () => {
    const { input, states, ack } = setup();
    input.ready("session");
    for (const text of ["甲", "乙", "丙"]) input.add(text, (s) => states.push(s));
    ack(1, false);
    ack(1, false);
    ack(2, true, "other");
    input.finish(true);
    ack(3, true);
    assert.deepEqual(states, ["queued", "unconfirmed", "unconfirmed"]);
});

test("用户中止不自动续发，正常结束才续接尚未写入的补充", () => {
    for (const success of [false, true]) {
        const { input, states } = setup();
        input.add("请补充", (s) => states.push(s));
        input.finish(success);
        input.finish(!success);
        assert.deepEqual(states, [success ? "queued" : "stopped"]);
    }
});

test("附件异步落盘不打乱后续文字顺序，结束释放临时附件", async () => {
    const { input, messages } = setup();
    input.ready("session");
    input.add("附件", () => {}, [{ name: "备注.txt", dataUrl: "data:text/plain;base64,MTIz" }]);
    input.add("第二条", () => {});
    await (async () => {
        for (let i = 0; i < 100 && messages.length < 3; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    })();
    const file = JSON.parse(messages[1].request.content_blocks[0].text.split("\n").at(-1)!);
    assert.ok(existsSync(file.path));
    assert.equal(messages[2].request.content_blocks[0].text, "第二条");
    input.finish(true);
    for (let i = 0; i < 100 && existsSync(file.path); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(existsSync(file.path), false);
});
