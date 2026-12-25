import { randomUUID } from "node:crypto";
import type { Writable } from "node:stream";
import { removeAgentAttachments, writeAgentAttachments, type WrittenAgentAttachment } from "./attachment-files.js";
import type { AgentAttachment } from "./types.js";

export type WorkbuddyScope = {
    clientId?: string;
    threadId?: string;
    model?: string;
    permissionMode?: string;
    isCurrentCanvas?: () => boolean;
};

export type Delivery = "accepted" | "queued" | "unconfirmed" | "stopped";
type Entry = { text: string; preparing: boolean; sent: boolean; notify: (state: Delivery) => void };

export function workbuddyFiles(files: WrittenAgentAttachment[]) {
    if (!files.length) return "";
    return "\n\n请先读取本条消息的本机附件，再按要求处理：\n" + files.map((file) => JSON.stringify({ name: file.name, path: file.path })).join("\n");
}

/** 每个子进程只承载一次用户请求。补充通过控制消息送入该请求，不能再发第二条普通输入。 */
export class WorkbuddyInput {
    private pipe?: Writable;
    private sessionId = "";
    private readonly pending = new Map<string, Entry>();
    private readonly files: WrittenAgentAttachment[] = [];
    private closed = false;

    constructor(private readonly scope: WorkbuddyScope) {}

    matches(next: WorkbuddyScope) {
        return !this.closed && Boolean(next.clientId && next.threadId)
            && this.scope.clientId === next.clientId && this.scope.threadId === next.threadId
            && this.scope.model === next.model && this.scope.permissionMode === next.permissionMode
            && Boolean(this.scope.isCurrentCanvas?.());
    }

    start(pipe: Writable, prompt: string) {
        this.pipe = pipe;
        pipe.on("error", () => this.finish(false));
        pipe.write(JSON.stringify({ type: "user", uuid: randomUUID(), session_id: "", parent_tool_use_id: null, message: { role: "user", content: prompt } }) + "\n");
    }

    /** 启动期间先接收，等 CLI 回显首条用户消息后按原顺序发送。 */
    add(text: string, notify: Entry["notify"], attachments: AgentAttachment[] = []) {
        if (this.closed) return notify("stopped");
        const id = randomUUID();
        const entry = { text, notify, sent: false, preparing: Boolean(attachments.length) };
        this.pending.set(id, entry);
        if (entry.preparing) {
            void writeAgentAttachments(attachments).then((written) => {
                if (this.closed) return removeAgentAttachments(written);
                this.files.push(...written);
                entry.text += workbuddyFiles(written);
                entry.preparing = false;
                this.flush();
            }, () => {
                if (this.pending.delete(id)) notify("stopped");
                this.flush();
            });
        }
        this.flush();
    }

    ready(sessionId: string) {
        if (this.closed || !sessionId || this.sessionId) return;
        this.sessionId = sessionId;
        this.flush();
    }

    private flush() {
        if (!this.sessionId || !this.pipe?.writable || this.closed) return;
        for (const [id, entry] of this.pending) {
            if (entry.sent) continue;
            if (entry.preparing) break;
            entry.sent = true;
            this.pipe.write(JSON.stringify({
                type: "control_request", request_id: id,
                request: { subtype: "steer", session_id: this.sessionId, content_blocks: [{ type: "text", text: entry.text }] },
            }) + "\n");
        }
    }

    acknowledge(value: unknown) {
        const ack = value as { request_id?: string; subtype?: string; response?: { session_id?: string; steered?: boolean } } | undefined;
        const id = ack?.request_id;
        if (!id || !this.pending.get(id)?.sent) return;
        const item = this.pending.get(id)!;
        this.pending.delete(id);
        const result = ack.response;
        if (result?.session_id && result.session_id !== this.sessionId) return item.notify("unconfirmed");
        if (ack.subtype === "success" && result?.steered === true) item.notify("accepted");
        else if (result?.steered === false || ack.subtype === "error") item.notify("queued");
        else item.notify("unconfirmed");
    }

    finish(success: boolean) {
        if (this.closed) return;
        this.closed = true;
        this.pipe?.end();
        // 送达不明时不能重放，避免重复生成、扣费。未发出的消息才可以在正常结束后续接。
        for (const item of this.pending.values()) item.notify(!success ? "stopped" : item.sent ? "unconfirmed" : "queued");
        this.pending.clear();
        void removeAgentAttachments(this.files);
    }
}
