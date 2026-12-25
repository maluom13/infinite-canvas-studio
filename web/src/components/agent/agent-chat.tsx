import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useSpring, useTransform } from "motion/react";
import { ChevronDown, CornerLeftUp, LoaderCircle, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";
import { summarizeCanvasAgentOps } from "@/lib/canvas/canvas-agent-ops";
import { useAgentStore, type AgentChatItem, type AgentPendingApproval, type AgentPendingToolCall, type AgentTokenUsage } from "@/stores/use-agent-store";
import { AgentApprovalCard, AgentChatMessage, AgentCommandGroup, AgentPendingToolCard, AgentToolCard, AgentToolGroup, AgentWorkingMessage } from "./agent-chat-message";
import { agentMessageToChatMessage, currentPlanMessage, latestPlanMessage, toolCallDetail, toolName, workingActivity } from "./agent-event-formatters";
import { groupTimelineMessages } from "./agent-chat-history";
import { AgentScrollToBottom } from "./agent-scroll-to-bottom";
import type { WorkbuddyRequest } from "@/stores/use-agent-store";

const SCROLL_BOTTOM_THRESHOLD = 48;
const historyMessageStyle = { contentVisibility: "auto", containIntrinsicSize: "0 80px" } as const;

export function AgentChatTimeline({
    theme,
    pendingTool,
    pendingApprovals,
    sending,
    waiting,
    onRejectTool,
    onApproveTool,
    onApprovalDecision,
    messages: overrideMessages,
    onOpenWorkbuddyThread,
    bootstrap = true,
}: {
    theme: (typeof canvasThemes)[keyof typeof canvasThemes];
    pendingTool: AgentPendingToolCall | null;
    pendingApprovals: AgentPendingApproval[];
    sending: boolean;
    waiting: boolean;
    onRejectTool: () => void;
    onApproveTool: () => void;
    onApprovalDecision: (approval: AgentPendingApproval, decision: "accept" | "acceptForSession" | "decline") => void;
    messages?: AgentChatItem[];
    onOpenWorkbuddyThread?: (threadId: string) => Promise<void>;
    bootstrap?: boolean;
}) {
    const { t } = useTranslation();
    const storeMessages = useAgentStore((state) => state.messages);
    const messages = overrideMessages ?? storeMessages;
    const running = useAgentStore((state) => onOpenWorkbuddyThread ? state.workbuddyProgress.running : undefined);
    const bootstrapStatus = useAgentStore((state) => state.bootstrapStatus);
    const mcpStartupStatuses = useAgentStore((state) => state.mcpStartupStatuses);
    const timeline = useMemo(() => groupTimelineMessages(messages), [messages]);
    const listRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const followMessagesRef = useRef(true);
    const [showScrollToBottom, setShowScrollToBottom] = useState(false);
    const streaming = messages.some((message) => message.streamId);
    const showBootstrap = Boolean(bootstrap && bootstrapStatus && !messages.some((message) => message.role === "user" || message.role === "assistant"));
    const working = showBootstrap ? bootstrapStatus! : workingActivity(messages.at(-1));
    const updateScrollState = useCallback(() => {
        const list = listRef.current;
        if (!list) return;
        const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight <= SCROLL_BOTTOM_THRESHOLD;
        followMessagesRef.current = atBottom;
        setShowScrollToBottom(!atBottom);
    }, []);
    const scrollToBottom = useCallback((behavior: ScrollBehavior = "smooth") => {
        const list = listRef.current;
        if (!list) return;
        followMessagesRef.current = true;
        list.scrollTo({ top: list.scrollHeight, behavior });
        setShowScrollToBottom(false);
    }, []);
    useEffect(() => {
        const frame = requestAnimationFrame(() => (followMessagesRef.current ? scrollToBottom("auto") : updateScrollState()));
        return () => cancelAnimationFrame(frame);
    }, [messages, pendingApprovals, pendingTool, scrollToBottom, updateScrollState, waiting]);
    useEffect(() => {
        const content = contentRef.current;
        if (!content) return;
        let frame = 0;
        const observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => (followMessagesRef.current ? scrollToBottom("auto") : updateScrollState()));
        });
        observer.observe(content);
        // 生成参数和输入框展开时，消息内容高度不变，但可阅读区域会变小。
        if (listRef.current) observer.observe(listRef.current);
        return () => {
            observer.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [scrollToBottom, updateScrollState]);
    const emptyConversation = !messages.length && !sending && !waiting && !showBootstrap;
    const jumpToRequest = async ({ threadId, messageId }: WorkbuddyRequest) => {
        if (useAgentStore.getState().workbuddyThreadId !== threadId) await onOpenWorkbuddyThread?.(threadId);
        requestAnimationFrame(() => {
            if (useAgentStore.getState().workbuddyThreadId !== threadId) return;
            const row = contentRef.current?.querySelector<HTMLElement>(`[data-request="${CSS.escape(messageId)}"]`);
            if (!row) return;
            followMessagesRef.current = false;
            row.scrollIntoView({ block: "start", behavior: "instant" });
            row.focus({ preventScroll: true });
            updateScrollState();
        });
    };
    return (
        <>
        {onOpenWorkbuddyThread && <WorkbuddyTaskBar theme={theme} onJump={jumpToRequest} />}
        <div className="relative min-h-0 flex-1">
            <div ref={listRef} className="thin-scrollbar h-full select-text overflow-y-auto" onScroll={updateScrollState}>
                <div
                    ref={contentRef}
                    className="space-y-3 px-4 pt-4"
                    onClickCapture={(event) => {
                        // 展开日志时停在用户正在阅读的位置。
                        if (event.target instanceof Element && event.target.closest("summary, button[aria-expanded]")) followMessagesRef.current = false;
                    }}
                >
                    {emptyConversation ? <AgentChatEmptyState theme={theme} /> : null}
                    {timeline.map((entry) => entry.type === "message"
                        ? <AgentChatMessageRow key={entry.item.id} item={entry.item} theme={theme} active={Boolean(running && entry.item.threadId === running.threadId && entry.item.id === running.messageId)} />
                        : <AgentOperationRow key={entry.id} type={entry.type} items={entry.items} theme={theme} />)}
                    {pendingTool ? (
                        <AgentPendingToolCard
                            summary={summarizeCanvasAgentOps(pendingTool.input?.ops || []) || toolName(pendingTool.name)}
                            detail={toolCallDetail(pendingTool.name, pendingTool.input, "pending")}
                            theme={theme}
                            onReject={onRejectTool}
                            onApprove={onApproveTool}
                        />
                    ) : null}
                    {pendingApprovals.map((approval) => <AgentApprovalCard key={approval.requestId} approval={approval} theme={theme} onDecision={(decision) => onApprovalDecision(approval, decision)} />)}
                    {(sending || waiting || showBootstrap) && !streaming && !pendingTool && !pendingApprovals.length ? <AgentWorkingMessage text={working.text} detail={"detail" in working && typeof working.detail === "string" ? working.detail : undefined} status={showBootstrap ? bootstrapStatus?.status : undefined} mcpStatuses={showBootstrap ? Object.entries(mcpStartupStatuses).map(([name, item]) => ({ name, ...item })) : []} activityKey={working.key} theme={theme} /> : null}
                </div>
            </div>
            {showScrollToBottom ? (
                <AgentScrollToBottom theme={theme} title={t("agent.chat.latestMessages")} onClick={() => scrollToBottom()} />
            ) : null}
        </div>
        </>
    );
}

function WorkbuddyTaskBar({ theme, onJump }: { theme: (typeof canvasThemes)[keyof typeof canvasThemes]; onJump: (request: WorkbuddyRequest) => void }) {
    const { running, queue } = useAgentStore((state) => state.workbuddyProgress);
    const threadId = useAgentStore((state) => state.workbuddyThreadId);
    const messages = useAgentStore((state) => state.workbuddyMessages);
    const threads = useAgentStore((state) => state.workbuddyThreads);
    const [expanded, setExpanded] = useState(false);
    const main = running ?? queue[0];
    if (!main) return null;
    const describe = (request: WorkbuddyRequest) => {
        if (request.threadId !== threadId) return "查看对话 · " + (threads.find((t) => t.id === request.threadId)?.title || "其他会话");
        const message = messages.find((m) => m.threadId === threadId && m.role === "user" && m.id === request.messageId);
        return message?.text || (request.messageId ? "正在读取原消息…" : "当前服务未返回消息编号");
    };
    const title = describe(main);
    const tool = running && messages.findLast((m) => m.threadId === running.threadId && m.turnId === running.turnId && m.role === "tool" && (m.detail as { status?: string })?.status === "inProgress");
    const accepted = running?.accepted ?? [];
    const details = [
        ...accepted.map((messageId) => ({ threadId: main.threadId, messageId, label: "补充" })),
        ...queue.map((q, i) => ({ ...q, label: `排队 ${i + 1}` })),
    ];
    return (
        <div className="mx-2 mb-1 shrink-0 rounded-lg px-2.5 py-1.5 text-xs leading-5" style={{ color: theme.node.text, background: theme.canvas.selectionFill }}>
            <div className="flex items-center gap-1.5">
                <LoaderCircle className="size-3.5 shrink-0 motion-safe:animate-spin" style={{ color: theme.node.activeStroke }} />
                <span className="shrink-0 font-medium">{running ? "正在执行" : "等待执行"}</span>
                <span className="min-w-0 flex-1 truncate" style={{ color: theme.node.muted }}>{tool?.title}</span>
                {details.length > 0 && <button type="button" className="flex shrink-0 items-center gap-1 rounded px-1 hover:bg-black/5 dark:hover:bg-white/10" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                    {[accepted.length && `补充 ${accepted.length}`, queue.length && `排队 ${queue.length}`].filter(Boolean).join(" · ")}
                    <ChevronDown className={`size-3.5 ${expanded ? "rotate-180" : ""}`} />
                </button>}
            </div>
            <button type="button" className="flex w-full min-w-0 items-center gap-2 rounded text-left hover:underline" title={title} aria-label={`定位原消息，${title}`} disabled={!main.messageId && main.threadId === threadId} onClick={() => onJump(main)}>
                <span className="truncate" aria-live="polite">{title}</span>
                <CornerLeftUp className="ml-auto size-3.5 shrink-0" />
            </button>
            {expanded && details.length > 0 && <div className="thin-scrollbar mt-1 max-h-28 overflow-y-auto">
                {details.map((row) => <button type="button" key={`${row.threadId}:${row.messageId}`} className="flex w-full items-center gap-2 rounded py-0.5 text-left hover:bg-black/5 dark:hover:bg-white/10" onClick={() => onJump(row)}>
                    <span className="shrink-0" style={{ color: theme.node.muted }}>{row.label}</span>
                    <span className="truncate">{describe(row)}</span>
                </button>)}
            </div>}
        </div>
    );
}

const EMPTY_EXAMPLES = [
    "agent.chat.emptyExample1",
    "agent.chat.emptyExample2",
    "agent.chat.emptyExample3",
];

function AgentChatEmptyState({ theme }: { theme: (typeof canvasThemes)[keyof typeof canvasThemes] }) {
    const { t } = useTranslation();
    const fill = (text: string) => useAgentStore.setState({ prompt: text });
    return (
        <div className="flex flex-col items-center px-2 pb-2 pt-10 text-center" style={{ color: theme.node.text }}>
            <div className="grid size-12 place-items-center rounded-2xl" style={{ background: theme.toolbar.activeBg, color: theme.toolbar.activeText }}>
                <Sparkles className="size-6" />
            </div>
            <h3 className="mt-3 text-sm font-semibold">{t("agent.chat.emptyTitle")}</h3>
            <p className="mt-1 max-w-[260px] text-xs leading-5" style={{ color: theme.node.muted }}>{t("agent.chat.emptyDescription")}</p>
            <div className="mt-4 flex w-full max-w-[300px] flex-col gap-2">
                {EMPTY_EXAMPLES.map((key) => {
                    const text = t(key);
                    return (
                        <button
                            key={key}
                            type="button"
                            className="rounded-xl border px-3 py-2 text-left text-xs leading-5 transition hover:opacity-90"
                            style={{ borderColor: theme.node.stroke, background: theme.node.panel, color: theme.node.text }}
                            onClick={() => fill(text)}
                        >
                            {text}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

export function AgentTaskProgress({ theme, busy }: { theme: (typeof canvasThemes)[keyof typeof canvasThemes]; busy: boolean }) {
    const { t } = useTranslation();
    const plan = useAgentStore((state) => busy ? currentPlanMessage(state.messages) : latestPlanMessage(state.messages));
    if (!plan) return null;
    return (
        <div className="shrink-0 px-4 pt-2">
            <AgentToolCard key={plan.id} title={plan.title || t("agent.events.progress")} text={plan.text} detail={plan.detail} theme={theme} />
        </div>
    );
}

const AgentChatMessageRow = memo(function AgentChatMessageRow({ item, theme, active }: { item: AgentChatItem; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; active: boolean }) {
    const endpoint = useAgentStore((state) => state.url);
    const token = useAgentStore((state) => state.token);
    return (
        <div data-request={item.role === "user" ? item.id : undefined} tabIndex={item.role === "user" ? -1 : undefined} className="scroll-mt-3 rounded-lg focus:outline-2 focus:outline-offset-2" style={{ ...(!item.streamId && historyMessageStyle), outlineColor: theme.node.activeStroke, background: active ? theme.canvas.selectionFill : undefined }}>
            <AgentChatMessage item={agentMessageToChatMessage(item, endpoint, token)} theme={theme} />
        </div>
    );
});

const AgentOperationRow = memo(function AgentOperationRow({ type, items, theme }: { type: "commands" | "tools"; items: AgentChatItem[]; theme: (typeof canvasThemes)[keyof typeof canvasThemes] }) {
    return (
        <div style={items.some((item) => item.streamId) ? undefined : historyMessageStyle}>
            {type === "commands" ? <AgentCommandGroup items={items} theme={theme} /> : <AgentToolGroup items={items} theme={theme} />}
        </div>
    );
});

export function AgentUsageBar({ usage, theme }: { usage: AgentTokenUsage; theme: (typeof canvasThemes)[keyof typeof canvasThemes] }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center justify-center gap-4 px-4 pt-1 text-[11px] tabular-nums" style={{ color: theme.node.muted }}>
            <span className="opacity-70">{t("agent.chat.latestCall")}</span>
            <UsageNumber label={t("agent.chat.input")} value={usage.input} color={theme.node.text} />
            <UsageNumber label={t("agent.chat.cached")} value={usage.cached} color={theme.node.text} />
            <UsageNumber label={t("agent.chat.output")} value={usage.output} color={theme.node.text} />
        </div>
    );
}

function UsageNumber({ label, value, color }: { label: string; value: number; color: string }) {
    const spring = useSpring(value, { stiffness: 110, damping: 24, mass: 0.7 });
    const text = useTransform(spring, (current) => Math.round(current).toLocaleString());
    useEffect(() => spring.set(value), [spring, value]);
    return (
        <span className="inline-flex items-baseline gap-1" aria-label={`${label} ${value.toLocaleString()}`}>
            <span>{label}</span>
            <motion.span aria-hidden className="font-medium" style={{ color }}>
                {text}
            </motion.span>
        </span>
    );
}
