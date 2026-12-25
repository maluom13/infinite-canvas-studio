import type { AgentChatItem, WorkbuddyProgress } from "@/stores/use-agent-store";
import type { AgentEventPayload } from "./agent-event-formatters";

/** 运行中的主请求只随开始事件切换。补充、排队和迟到的结束事件都不能顶替它。 */
export function workbuddyProgressAfter(progress: WorkbuddyProgress, event: AgentEventPayload): WorkbuddyProgress {
    const { running, queue } = progress;
    const threadId = event.thread_id || event.threadId || "";
    const turnId = event.turn_id || event.turnId || "";
    const messageId = event.messageId || "";
    const sameTurn = running && (!threadId || running.threadId === threadId) && (!turnId || running.turnId === turnId);
    const matches = (q: WorkbuddyProgress["queue"][number]) => q.threadId === threadId && q.messageId === messageId;
    if (event.type === "turn.started" && threadId && turnId) {
        if (sameTurn) return progress;
        return { running: { threadId, turnId, messageId, accepted: [] }, queue: queue.filter((q) => !matches(q)) };
    }
    if (event.type === "turn.queued" || (event.type === "turn.steer" && event.status === "queued")) {
        if (!threadId || !messageId || queue.some(matches) || (running && matches(running))) return progress;
        return { running, queue: [...queue, { threadId, messageId }] };
    }
    if (event.type === "turn.steer" && event.status === "accepted" && running && sameTurn && messageId && !running.accepted.includes(messageId)) {
        return { running: { ...running, accepted: [...running.accepted, messageId] }, queue };
    }
    if (event.type === "turn.completed" || event.type === "agent_done" || event.type === "agent_error") {
        if (sameTurn && (!messageId || messageId === running?.messageId)) return { queue };
        if (messageId && queue.some(matches)) return { running, queue: queue.filter((q) => !matches(q)) };
    }
    return progress;
}

type TimelineEntry = { type: "message"; item: AgentChatItem } | { type: "commands" | "tools"; id: string; items: AgentChatItem[] };

/** 只合并同一轮相邻的操作。用户补充、正常回复和需要确认的操作都保留原来的位置。 */
export function groupTimelineMessages(messages: AgentChatItem[]) {
    const timeline: TimelineEntry[] = [];
    for (const item of messages) {
        const detail = item.detail as { kind?: string; status?: string } | undefined;
        if (item.role === "tool" && detail?.kind === "todo") continue;
        if (item.role !== "tool" || detail?.status === "pending" || detail?.kind === "reasoning") {
            timeline.push({ type: "message", item });
            continue;
        }
        const type = detail?.kind === "command" ? "commands" : "tools";
        const previous = timeline.at(-1);
        const first = previous?.type === type ? previous.items[0] : undefined;
        if (previous?.type === type && first && item.threadId && item.turnId && item.threadId === first.threadId && item.turnId === first.turnId) {
            previous.items.push(item);
        } else {
            timeline.push({ type, id: `${type}:${item.id}`, items: [item] });
        }
    }
    return timeline;
}

/** WorkBuddy 的命令输出可能包含其他任务的报错，只用本次工具状态判断执行结果。 */
export function workbuddyToolMessage(item: { tool?: string; server?: string; status?: string; result?: unknown }, completed: boolean) {
    const name = item.tool || item.server || "工具";
    const failed = item.status === "failed" || item.status === "error";
    const status = !completed ? "inProgress" : failed ? "failed" : "completed";
    const labels: Record<string, string> = {
        Bash: "执行命令", ToolSearch: "查找工具", DeferExecuteTool: "调用工具",
        Read: "读取文件", Write: "写入文件", Edit: "修改文件", Grep: "搜索内容", Glob: "查找文件",
    };
    const title = labels[name] || name;
    const text = typeof item.result === "string" ? item.result : "";
    return { title, text, detail: { kind: "tool", status } };
}
