import test from "node:test";
import assert from "node:assert/strict";
import type { AgentChatItem } from "@/stores/use-agent-store";
import { groupTimelineMessages, workbuddyProgressAfter, workbuddyToolMessage } from "./agent-chat-history";

test("运行条只跟随实际启动的消息，接入补充、排队与旧轮结束都不覆盖主请求", () => {
    const first = { thread_id: "A", turn_id: "1" };
    const second = { thread_id: "A", turn_id: "2" };
    let state = workbuddyProgressAfter({ queue: [] }, { ...first, type: "turn.started", messageId: "原话" });
    for (const id of ["补充1", "补充2", "补充1"]) {
        state = workbuddyProgressAfter(state, { ...first, type: "turn.steer", messageId: id, status: "accepted" });
    }
    state = workbuddyProgressAfter(state, { ...first, type: "turn.steer", messageId: "下一条", status: "queued" });
    state = workbuddyProgressAfter(state, { thread_id: "A", type: "turn.queued", messageId: "下一条" });
    assert.deepEqual(state.running, { threadId: "A", turnId: "1", messageId: "原话", accepted: ["补充1", "补充2"] });
    assert.equal(state.queue.length, 1);
    state = workbuddyProgressAfter(state, { ...first, type: "turn.completed" });
    assert.equal(state.running, undefined);
    state = workbuddyProgressAfter(state, { ...second, type: "turn.started", messageId: "下一条" });
    assert.deepEqual(state.queue, []);
    assert.equal(workbuddyProgressAfter(state, { ...first, type: "turn.completed" }), state);
    assert.equal(workbuddyProgressAfter(state, { ...first, type: "turn.steer", messageId: "迟到", status: "accepted" }), state);
    assert.equal(state.running?.messageId, "下一条");
    assert.deepEqual(workbuddyProgressAfter(state, { ...second, type: "turn.completed", status: "failed" }), { queue: [] });
});

test("不同会话的同名消息不混用，排队任务启动失败单独移除", () => {
    const msg = { messageId: "同名", turn_id: "t" };
    const state = workbuddyProgressAfter({ queue: [] }, { ...msg, type: "turn.started", thread_id: "A" });
    const queued = workbuddyProgressAfter(state, { ...msg, type: "turn.queued", thread_id: "B" });
    assert.deepEqual(queued.queue, [{ threadId: "B", messageId: "同名" }]);
    assert.equal(workbuddyProgressAfter(queued, { ...msg, type: "turn.steer", thread_id: "B", status: "accepted" }), queued);
    assert.deepEqual(workbuddyProgressAfter(queued, { ...msg, type: "agent_error", thread_id: "B" }), state);
});

const tool = (id: string, overrides: Partial<AgentChatItem> = {}): AgentChatItem => ({
    id, threadId: "a", turnId: "1", role: "tool", title: "执行命令", text: "输出", ...overrides,
});

test("同轮连续工具合并，手动补充与正式回复保留原位，日志原文不丢失", () => {
    const items = [tool("1"), tool("2", { text: "输出\n".repeat(500) }), tool("3", { role: "user" }), tool("4"), tool("5", { role: "assistant" })];
    const grouped = groupTimelineMessages(items);
    assert.deepEqual(grouped.map((entry) => entry.type), ["tools", "message", "tools", "message"]);
    assert.deepEqual(grouped.flatMap((entry) => entry.type === "message" ? [entry.item] : entry.items), items);
});

test("不同对话、不同轮及无法确认归属的工具不合并", () => {
    const items = [tool("1"), tool("2", { turnId: "2" }), tool("3", { threadId: "b", turnId: "2" }), tool("4", { turnId: "" }), tool("5", { turnId: "" })];
    assert.equal(groupTimelineMessages(items).length, items.length);
});

test("授权、异常和思考摘要单独展示，命令与计划继续使用原有视图", () => {
    const items = [
        tool("1"), tool("2", { detail: { status: "pending" } }), tool("3", { role: "error" }),
        tool("4", { detail: { kind: "reasoning" } }), tool("5", { detail: { kind: "todo" } }),
        tool("6", { detail: { kind: "command" } }), tool("7", { detail: { kind: "command" } }),
    ];
    const grouped = groupTimelineMessages(items);
    assert.deepEqual(grouped.map((entry) => entry.type), ["tools", "message", "message", "message", "commands"]);
    assert.deepEqual(grouped.at(-1), { type: "commands", id: "commands:6", items: items.slice(5) });
});

test("WorkBuddy 按事件显示执行状态，空结果和输出中提及的历史错误不会误报", () => {
    assert.equal(workbuddyToolMessage({ tool: "Bash" }, false).detail.status, "inProgress");
    const output = "Stdout: 上一轮失败，error";
    const completed = workbuddyToolMessage({ tool: "Bash", status: "completed", result: output }, true);
    assert.equal(completed.title, "执行命令");
    assert.equal(completed.detail.status, "completed");
    assert.equal(completed.text, output);
    assert.equal(workbuddyToolMessage({ tool: "ToolSearch", status: "failed" }, true).detail.status, "failed");
});
