import { useEffect, useRef, useState } from "react";
import { App, AutoComplete, Button, Input, Segmented } from "antd";
import { ArrowUp, ChevronDown, ChevronUp, Orbit, Square } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { replyNode, selectedCopy } from "@/lib/agent/external-turn";
import { antigravityAccount, chatModels, sendExternalChat, type AntigravityStatus, type ChatLine } from "@/services/api/external-chat";
import { useAgentStore } from "@/stores/use-agent-store";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { AgentChatTimeline } from "./agent-chat";

export function ExternalChat({ visible }: { visible: boolean }) {
    const engine = useAgentStore((s) => s.externalEngine);
    const projectId = useAgentStore((s) => s.canvasContext?.snapshot.projectId);
    const set = useAgentStore((s) => s.setAgentState);
    return <section className={visible ? "flex min-h-0 flex-1 flex-col gap-2 px-2 pb-2" : "hidden"} aria-label="外接助手">
        <Segmented block options={[{ label: "Google 反重力", value: "antigravity" }, { label: "Magpie", value: "magpie" }, { label: "反代", value: "relay" }]}
            value={engine} onChange={(value) => set({ externalEngine: value as typeof engine })} />
        <ChatSession key={"google-" + projectId} local active={visible && engine === "antigravity"} />
        <ChatSession key={"relay-" + projectId} local={false} active={visible && engine === "relay"} />
        <ChatSession key={"magpie-" + projectId} local={false} magpie active={visible && engine === "magpie"} />
    </section>;
}

function ChatSession({ local, active, magpie = false }: { local: boolean; active: boolean; magpie?: boolean }) {
    const theme = canvasThemes[useThemeStore((s) => s.theme)];
    const { message } = App.useApp();
    const endpoint = useAgentStore((s) => s.url);
    const token = useAgentStore((s) => s.token);
    const connected = useAgentStore((s) => s.connected);
    const [status, setStatus] = useState<AntigravityStatus>();
    const [open, setOpen] = useState(true);
    const [url, setUrl] = useState(() => localStorage.getItem("canvas-relay-base") || "");
    const [key, setKey] = useState("");
    const storage = magpie ? "canvas-magpie-model" : local ? "canvas-agy-model" : "canvas-relay-model";
    const [model, setModel] = useState(() => localStorage.getItem(storage) || "");
    const [models, setModels] = useState<string[]>([]);
    const [history, setHistory] = useState<ChatLine[]>([]);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState("");
    const controller = useRef<AbortController | null>(null);
    const address = { magpie, url: local ? endpoint : url, key: local ? token : key, model };
    const name = magpie ? "Magpie" : local ? "Antigravity" : "反代";
    const latest = history.at(-1);
    const answer = latest?.role === "assistant" ? latest.content : "";

    function cancel() {
        controller.current?.abort();
        controller.current = null;
        setBusy("");
    }

    async function run(action: "refresh" | "login" | "models" | "test" | "send") {
        if (controller.current) return;
        const request = new AbortController();
        controller.current = request;
        setBusy(action);
        setError("");
        const { signal } = request;
        try {
            if (action === "refresh" || action === "login") {
                const result = await antigravityAccount(address, action === "login", signal);
                if (!signal.aborted) setStatus(result);
                return;
            }
            if (action === "models") {
                const list = await chatModels(address, local, signal);
                if (!signal.aborted) {
                    setModels(list);
                    if (magpie) {
                        if (!list.includes(model)) setModel(list.includes("group/never-stuck") ? "group/never-stuck" : list[0]);
                    } else message.success("已读取 " + list.length + " 个模型，请选择对话模型");
                }
                return;
            }
            const lines: ChatLine[] = action === "test" ? [{ role: "user", content: "只回复 OK" }]
                : [...history, { role: "user", content: draft.trim() }];
            const reply = await sendExternalChat(address, local, lines, signal);
            if (signal.aborted) return;
            if (action === "send") {
                setHistory([...lines, { role: "assistant", content: reply }]);
                setDraft("");
                setOpen(false);
            } else message.success(name + " 已收到模型回复");
            if (!local && !magpie) localStorage.setItem("canvas-relay-base", url.trim());
            localStorage.setItem(storage, model.trim());
        } catch (err) {
            if (signal.aborted) return;
            setError(err instanceof Error ? err.message : "请求失败，请检查连接。");
            setOpen(true);
        } finally {
            if (controller.current === request) {
                controller.current = null;
                setBusy("");
            }
        }
    }

    useEffect(() => () => {
        controller.current?.abort();
        controller.current = null;
    }, []);
    useEffect(() => {
        if (!local) return;
        cancel();
        setStatus(undefined);
        setHistory([]);
        setError("");
    }, [local, endpoint, token]);
    useEffect(() => {
        if (active && local && connected && !status) void run("refresh");
        if (active && magpie && !models.length) void run("models");
    }, [magpie, active, local, connected, endpoint, token]);

    function insert(mode: "text" | "image" | "video") {
        const canvas = useAgentStore.getState().canvasContext;
        if (!canvas) return message.info("请先打开画布。");
        const config = useConfigStore.getState().config;
        canvas.applyOps([replyNode(canvas.snapshot, mode, answer, mode === "image" ? config.imageModel : config.videoModel)]);
        message.success(mode === "text" ? "已添加文字节点" : "配置已放入画布，核对提示词后点「开始生成」");
    }

    function attachText() {
        const text = selectedCopy(useAgentStore.getState().canvasContext?.snapshot);
        if (!text) return message.info("请先选中画布中的文字或带提示词的生成配置。");
        setDraft((value) => [value, text].filter(Boolean).join("\n\n"));
    }

    if (!active) return null;
    const muted = { color: theme.node.muted };
    const ready = local ? connected && status?.loggedIn : Boolean((magpie || url.trim()) && model.trim());
    const description = magpie ? "本机 Magpie · 127.0.0.1:3425 · " + (models.length ? models.length + " 个模型，按 Magpie 路由发送" : "请启动网关后读取模型") : local ? !connected ? "请先连接本地 Agent" : status?.loggedIn ? "Google 已登录" : status?.error || "等待验证 CLI 登录"
        : "支持 OpenAI 兼容接口。Key 仅本页使用，切换地址会清除。";
    const disabled = Boolean(busy);
    return <>
        <div className="shrink-0 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}>
            <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
                <Orbit className="size-4" />
                <span className="min-w-0 flex-1 truncate font-medium">{magpie ? "Magpie" : local ? "Antigravity CLI" : "反代接口"} · {model || (local ? "默认模型" : "选择模型")}</span>
                {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
            {open && <div className="mt-2 flex flex-col gap-2">
                <span style={muted}>{description}</span>
                {local ? <div className="flex flex-wrap items-center gap-2">
                    {status?.installed === false ? <a href="https://antigravity.google/docs/install/?tab=cli" target="_blank" rel="noopener noreferrer" className="underline">安装官方 CLI</a>
                        : !status?.loggedIn && <Button size="small" type="primary" loading={busy === "login"} disabled={disabled || !connected} onClick={() => void run("login")}>登录 Google</Button>}
                    <Button size="small" disabled={disabled || !connected} loading={busy === "refresh"} onClick={() => void run("refresh")}>刷新状态</Button>
                    {busy === "login" && <span>请在浏览器完成 Google 授权</span>}
                </div> : magpie ? null : <>
                    <Input aria-label="反代地址" placeholder="https://你的域名/v1 或完整接口地址" value={url} disabled={disabled} autoComplete="off"
                        onChange={(event) => { setUrl(event.target.value); setKey(""); setModels([]); setHistory([]); setError(""); }} />
                    <Input.Password aria-label="反代 Key" placeholder="API Key（本地免密可留空）" value={key} disabled={disabled} autoComplete="off"
                        onChange={(event) => { setKey(event.target.value); setHistory([]); setError(""); }} />
                </>}
                <div className="flex min-w-0 items-center gap-2">
                    <AutoComplete className="min-w-0 flex-1" value={model} disabled={disabled} options={models.map((value) => ({ value }))}
                        onChange={(value) => { setModel(value); setError(""); }} placeholder={local ? "模型 ID，留空用默认模型" : "选择或输入模型 ID"} />
                    <Button size="small" loading={busy === "models"} disabled={disabled || (local ? !ready : !magpie && !url.trim())} onClick={() => void run("models")}>读取模型</Button>
                    <Button size="small" loading={busy === "test"} disabled={!ready || disabled} onClick={() => void run("test")}>测试连接</Button>
                </div>
                <span style={muted}>测试会发一条简短消息。{magpie ? "仅保存模型选择。" : local ? "使用本机 Google 登录。" : "仅在成功后保存地址和模型。"}对话仅发送文字。</span>
            </div>}
        </div>
        {history.length ? <>
            <AgentChatTimeline theme={theme} messages={history.map((line, index) => ({
                id: name + index, role: line.role, text: line.content, title: line.role === "assistant" ? name : "",
            }))} bootstrap={false} pendingTool={null} pendingApprovals={[]} sending={busy === "send"} waiting={false}
                onRejectTool={() => undefined} onApproveTool={() => undefined} onApprovalDecision={() => undefined} />
            {answer && <div className="flex flex-wrap gap-1">
                <Button size="small" onClick={() => insert("text")}>放入画布</Button>
                <Button size="small" onClick={() => insert("image")}>建生图配置</Button>
                <Button size="small" onClick={() => insert("video")}>建视频配置</Button>
                <Button size="small" type="text" disabled={disabled} onClick={() => setHistory([])}>清空对话</Button>
            </div>}
        </> : <div className="flex min-h-0 flex-1 flex-col justify-center gap-2 overflow-auto px-2 text-sm">
            <strong>把想法变成画布里的提示词</strong>
            <span className="text-xs leading-5" style={muted}>可以引用选中的文字或提示词。先看回复，再决定是否放到画布上。</span>
            {!draft && <div className="flex flex-wrap gap-2">
                <Button size="small" onClick={() => setDraft("请为以下内容写一段可直接用于视频生成的提示词。写清主体、连续动作、机位、光线和收尾，不添加未提供的卖点。\n")}>写视频提示词</Button>
                <Button size="small" onClick={() => setDraft("请把以下内容拆成衔接自然、景别不同的分镜，逐镜写清时长、画面和动作。\n")}>拆分镜</Button>
            </div>}
        </div>}
        {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
        <Input.TextArea value={draft} onChange={(event) => setDraft(event.target.value)} autoSize={{ minRows: 2, maxRows: 6 }}
            placeholder="输入文字，Shift + Enter 换行" disabled={busy === "send"} onPressEnter={(event) => {
                if (event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (ready && draft.trim() && !disabled) void run("send");
            }} />
        <div className="flex items-center justify-between gap-1">
            <Button size="small" type="text" disabled={disabled} onClick={attachText}>引用选中文字</Button>
            {busy ? <Button size="small" icon={<Square className="size-3" />} onClick={cancel}>{busy === "send" ? "回复中 · 停止" : "取消"}</Button>
                : <Button size="small" type="primary" disabled={!draft.trim() || !ready} icon={<ArrowUp className="size-4" />} onClick={() => void run("send")}>发送</Button>}
        </div>
    </>;
}
