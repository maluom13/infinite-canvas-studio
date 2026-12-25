import { useEffect, useRef, useState } from "react";
import { App, AutoComplete, Button, Checkbox, Dropdown, Input, Segmented } from "antd";
import { nanoid } from "nanoid";
import { ChevronDown, ChevronUp, History, Orbit, Plus } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { agentInput, canvasActions, canvasPlan, compactAgentHistory, creativeText, filmWorkflowPlan, followUp, parseProposal, selectedCopy, type CanvasProposal } from "@/lib/agent/external-turn";
import { antigravityAccount, chatModels, MagpieOffline, sendExternalChat, type AntigravityStatus, type ChatLine } from "@/services/api/external-chat";
import { useAgentStore } from "@/stores/use-agent-store";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { AgentChatComposer } from "./agent-chat-composer";
import { AgentChatTimeline } from "./agent-chat";
import { accountRequest, readRelayAccount, type RelayAccount } from "@/services/api/relay-account";
import { chooseHandle, loadHandle, saveHandle, supportsAccountHandle, type AccountHandle } from "@/lib/agent/relay-file";

const quickPrompts = {
    inspect: "先查当前画布，用中文汇报：当前画布标题、节点类型和数量、选中的素材、每个素材的用途、正在生成或失败的任务、生成账号和阶段，以及下一步最适合走的工作流。只检查，不生成、不修改。",
    operator: "请做一次画布运营体检：根据当前画布判断它现在能做什么、哪些流程已经具备、哪些节点或任务有问题、如何用最少步骤继续完成目标。先给出检查结果和建议，不要生成、不修改。",
    video: "请为以下内容写一段可直接用于视频生成的提示词。写清主体、连续动作、机位、光线和收尾，不添加未提供的卖点。",
    storyboard: "请把以下内容拆成衔接自然、景别不同的分镜，逐镜写清时长、画面和动作。",
};

const relays = [
    { value: "file", label: "账号文件", base: "" },
    { value: "sub2api", label: "Sub2API", base: import.meta.env.VITE_SUB2API_BASE_URL || "" },
    { value: "cliproxyapi", label: "CLIProxyAPI", base: import.meta.env.VITE_CLIPROXYAPI_BASE_URL || "http://127.0.0.1:8317/v1" },
    { value: "relay", label: "自定义", base: "" },
];

export function ExternalChat({ visible }: { visible: boolean }) {
    const [profile, setProfile] = useState(() => {
        const last = localStorage.getItem("canvas-relay-profile");
        return relays.find(r => r.value === last)?.value || (localStorage.getItem("canvas-relay-base") ? "relay" : "file");
    });
    const engine = useAgentStore((s) => s.externalEngine);
    const projectId = useAgentStore((s) => s.canvasContext?.snapshot.projectId);
    const set = useAgentStore((s) => s.setAgentState);
    return <section className={visible ? "flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2" : "hidden"} aria-label="画布 Agent">
        <Segmented block options={[{ label: "Google 反重力", value: "antigravity" }, { label: "Magpie", value: "magpie" }, { label: "反代", value: "relay" }]}
            value={engine} onChange={(value) => set({ externalEngine: value as typeof engine })} />
        <ChatSession key={"google-" + projectId} local active={visible && engine === "antigravity"} />
        {engine === "relay" && <Segmented block size="small" options={relays.map(({ label, value }) => ({ label, value }))}
            value={profile} onChange={setProfile} />}
        {relays.map(r => <ChatSession key={r.value + "-" + projectId} relay={r} local={false}
            active={visible && engine === "relay" && profile === r.value} />)}
        <ChatSession key={"magpie-" + projectId} local={false} magpie active={visible && engine === "magpie"} />
    </section>;
}

function ChatSession({ local, active, magpie = false, relay }: { local: boolean; active: boolean; magpie?: boolean; relay?: typeof relays[number] }) {
    const theme = canvasThemes[useThemeStore((s) => s.theme)];
    const { message } = App.useApp();
    const endpoint = useAgentStore((s) => s.url);
    const token = useAgentStore((s) => s.token);
    const connected = useAgentStore((s) => s.connected);
    const [status, setStatus] = useState<AntigravityStatus>();
    const [open, setOpen] = useState(true);
    const prefix = "canvas-" + (relay?.value || (magpie ? "magpie" : "agy"));
    const [url, setUrl] = useState(() => relay ? localStorage.getItem(prefix + "-base") || relay.base : "");
    const [key, setKey] = useState("");
    const fileMode = relay?.value === "file";
    const [account, setAccount] = useState<RelayAccount>();
    const [savedFile, setSavedFile] = useState<AccountHandle | null>(null);
    const [remember, setRemember] = useState(false);
    const [choosing, setChoosing] = useState(false);
    useEffect(() => {
        if (!fileMode || !supportsAccountHandle) return;
        let live = true;
        loadHandle().then(handle => { if (live) setSavedFile(handle); }).catch(() => {});
        return () => { live = false; };
    }, [fileMode]);
    const picker = useRef<HTMLInputElement>(null);
    const storage = prefix + "-model";
    const [model, setModel] = useState(() => fileMode ? "" : localStorage.getItem(storage) || "");
    const [models, setModels] = useState<string[]>([]);
    const [offline, setOffline] = useState(false);
    const [history, setHistory] = useState<ChatLine[]>([]);
    const [proposal, setProposal] = useState<CanvasProposal>();
    const [notice, setNotice] = useState("");
    const [taskId, setTaskId] = useState("");
    const [refs, setRefs] = useState<string[]>([]);
    const snapshot = useAgentStore(s => s.canvasContext?.snapshot);
    const selectedMedia = active && snapshot ? snapshot.nodes.filter(n => (n.type === "image" || n.type === "video") && snapshot.selectedNodeIds.includes(n.id)) : [];
    const outputId = active && taskId ? snapshot?.connections.find(c => c.fromNodeId === taskId)?.toNodeId : undefined;
    const task = active && taskId ? snapshot?.nodes.find(n => n.id === (outputId || taskId))?.metadata : undefined;
    const [draft, setDraft] = useState("");
    const editor = useRef<HTMLDivElement>(null);
    const confirmTools = useAgentStore(s => s.confirmTools);
    const [archives, setArchives] = useState<{ history: ChatLine[]; answer: string; draft: string }[]>([]);
    const [answer, setAnswer] = useState("");
    const missingSubject = Object.values(quickPrompts).includes(draft.trim());
    const [error, setError] = useState("");
    const [busy, setBusy] = useState("");
    const controller = useRef<AbortController | null>(null);
    const draftRef = useRef(draft);
    const historyRef = useRef(history);
    const followUpQueueRef = useRef<string[]>([]);
    const [queuedFollowUps, setQueuedFollowUps] = useState(0);
    draftRef.current = draft;
    historyRef.current = history;
    const address = { magpie, url: local ? endpoint : url, key: local ? token : key, model };
    const name = magpie ? "Magpie" : local ? "Antigravity" : "反代";

    function switchThread(index?: number) {
        const target = index === undefined ? undefined : archives[index];
        const rest = archives.filter((_, i) => i !== index);
        setArchives(history.length || draft ? [{ history, answer, draft }, ...rest] : rest);
        setHistory(target?.history || []);
        setAnswer(target?.answer || "");
        setDraft(target?.draft || "");
        setRefs([]);
        setError("");
        setProposal(undefined);
        setTaskId("");
        setNotice("");
    }

    function clearChat() {
        setTaskId("");
        setHistory([]);
        setAnswer("");
        setArchives([]);
        setProposal(undefined);
        setNotice("");
        setRefs([]);
    }

    function execute(plan: CanvasProposal) {
        const canvas = useAgentStore.getState().canvasContext;
        if (!canvas || canvas.snapshot.projectId !== snapshot?.projectId) return setError("请先打开原画布。");
        try {
            const id = nanoid();
            const result = plan.action === "film_workflow"
                ? filmWorkflowPlan(canvas.snapshot, plan, id, useConfigStore.getState().config, refs)
                : canvasPlan(canvas.snapshot, plan, id, useConfigStore.getState().config, refs);
            const { ops, add } = result;
            canvas.applyOps(ops);
            setTaskId(plan.action.startsWith("generate_") || plan.action === "film_workflow" ? id : "");
            const meta = add.metadata as { model?: string; seconds?: string; size?: string } | undefined;
            const summary = [canvasActions[plan.action], meta?.model?.split("::").pop(), meta?.seconds && meta.seconds + " 秒", meta?.size].filter(Boolean).join(" · ");
            setNotice(summary + (plan.action.startsWith("generate_") ? " · 已交给画布" : " · 已放入画布"));
            setProposal(undefined);
            setRefs([]);
            setError("");
        } catch (err) {
            setError(err instanceof Error ? err.message : "画布操作失败");
        }
    }

    function requestAction(plan: CanvasProposal) {
        if (useAgentStore.getState().confirmTools || refs.length) setProposal(plan);
        else execute(plan);
    }

    function cancel() {
        controller.current?.abort();
        controller.current = null;
        followUpQueueRef.current = [];
        setQueuedFollowUps(0);
        setBusy("");
        setNotice("已停止当前外接智能体任务，未发送排队引导。");
    }

    async function run(action: "refresh" | "login" | "models" | "test" | "send", file?: File, handle?: AccountHandle) {
        const requestDraft = action === "send" ? draftRef.current : draft;
        // 外接接口通常是一次一请求，无法把文字注入已经发出的 HTTP 请求。
        // 运行中输入不再被丢弃，而是排队到同一段对话的下一轮，自动带上上一轮回复。
        if (action === "send" && controller.current) {
            const followUpText = requestDraft.trim();
            if (!followUpText) return;
            followUpQueueRef.current.push(followUpText);
            setQueuedFollowUps(followUpQueueRef.current.length);
            draftRef.current = "";
            setDraft("");
            setNotice(`已加入后续引导，当前回复完成后自动发送（排队 ${followUpQueueRef.current.length} 条）`);
            return;
        }
        if (controller.current) return;
        if (action === "send") {
            if (proposal) return;
            setNotice("正在请求外接智能体…");
            const direct = followUp(requestDraft, answer);
            if (direct) {
                setDraft("");
                draftRef.current = "";
                setOpen(false);
                requestAction(direct);
                return;
            }
        }
        const request = new AbortController();
        controller.current = request;
        setBusy(action);
        setError("");
        const { signal } = request;
        try {
            let credential = account;
            if (file) {
                const raw = await file.text();
                if (signal.aborted) return;
                credential = readRelayAccount(raw);
                if (handle !== savedFile && (handle || savedFile)) {
                    try {
                        await saveHandle(handle || null);
                        if (signal.aborted) return;
                        setSavedFile(handle || null);
                    } catch {
                        if (savedFile) throw new Error("无法清除原文件引用，请检查浏览器存储权限。");
                        message.warning("浏览器无法记住文件，本次仍可使用。");
                    }
                }
                setAccount(credential);
                setModels([]);
                setModel("");
                clearChat();
            }
            if (fileMode && !credential) throw new Error("请先选择账号文件。");
            if (action === "refresh" || action === "login") {
                const result = await antigravityAccount(address, action === "login", signal);
                if (!signal.aborted) setStatus(result);
                return;
            }
            if (action === "models") {
                const list = credential ? (await accountRequest(credential, signal)).models : await chatModels(address, local, signal);
                if (!signal.aborted) {
                    setModels(list);
                    setOffline(false);
                    if (!local && (file || !list.includes(model))) {
                        const preferred = fileMode ? localStorage.getItem(storage) : magpie ? "group/never-stuck" : "";
                        setModel(preferred && list.includes(preferred) ? preferred : list[0]);
                    }
                    if (!magpie) message.success("已读取 " + list.length + " 个模型，请确认对话模型");
                }
                return;
            }
            const lines: ChatLine[] = action === "test" ? [{ role: "user", content: "只回复 OK" }]
                : [...compactAgentHistory(historyRef.current), { role: "user", content: requestDraft.trim() }];
            const input = action === "send" && snapshot ? agentInput(lines, snapshot) : lines;
            const reply = credential ? (await accountRequest(credential, signal, { model, messages: input })).reply
                : await sendExternalChat(address, local, input, signal);
            if (signal.aborted) return;
            if (action === "send") {
                const plan = snapshot && parseProposal(reply);
                setProposal(plan);
                const creative = plan?.text || creativeText(requestDraft, reply);
                if (creative) setAnswer(creative);
                const nextHistory: ChatLine[] = [...lines, { role: "assistant", content: plan?.text || reply.replace(/<\/?draft>/gi, "") }];
                historyRef.current = nextHistory;
                setHistory(nextHistory);
                setDraft("");
                draftRef.current = "";
                setOpen(false);
            } else message.success(name + " 已收到模型回复");
            if (relay) {
                if (!fileMode) localStorage.setItem(prefix + "-base", url.trim());
                localStorage.setItem("canvas-relay-profile", relay.value);
            }
            localStorage.setItem(storage, model.trim());
        } catch (err) {
            if (signal.aborted) return;
            if (err instanceof MagpieOffline) {
                setOffline(true);
                setModels([]);
            } else {
                setOffline(false);
                setError(err instanceof Error ? err.message : "请求失败，请检查连接。");
            }
            setOpen(true);
        } finally {
            if (controller.current === request) {
                controller.current = null;
                setBusy("");
                const next = followUpQueueRef.current.shift();
                setQueuedFollowUps(followUpQueueRef.current.length);
                if (next) {
                    draftRef.current = next;
                    setDraft(next);
                    setNotice(`正在发送后续引导${followUpQueueRef.current.length ? `，剩余 ${followUpQueueRef.current.length} 条` : ""}…`);
                    window.setTimeout(() => { void run("send"); }, 0);
                }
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
        clearChat();
        setError("");
    }, [local, endpoint, token]);
    useEffect(() => {
        if (active && local && connected && !status) void run("refresh");
        if (active && magpie && !models.length) void run("models");
    }, [magpie, active, local, connected, endpoint, token]);

    function attachText() {
        const text = selectedCopy(useAgentStore.getState().canvasContext?.snapshot);
        if (!text) return message.info("请先选中画布中的文字或带提示词的生成配置。");
        setDraft((value) => [value.trimEnd(), text].filter(Boolean).join("\n\n"));
        setError("");
    }

    function preparePrompt(template: string) {
        const text = selectedCopy(useAgentStore.getState().canvasContext?.snapshot);
        setDraft(template + "\n\n" + (text || ""));
        setError("");
        editor.current?.querySelector<HTMLElement>('[contenteditable=true]')?.focus();
    }

    async function pickAccount(restore = false) {
        if (!restore && (!remember || account)) return picker.current?.click();
        setChoosing(true);
        try {
            const handle = restore ? savedFile : await chooseHandle();
            if (!handle || (restore && await handle.requestPermission({ mode: "read" }) !== "granted")) {
                setError("未获得文件读取权限，请重新选择账号 JSON。");
                return;
            }
            await run("models", await handle.getFile(), handle);
        } catch (err) {
            if (!(err instanceof DOMException && err.name === "AbortError")) setError("无法读取账号文件，请取消勾选「记住文件」并重新导入。");
        } finally { setChoosing(false); }
    }

    async function removeAccount() {
        setAccount(undefined); setModel(""); setModels([]); clearChat(); setError("");
        setRemember(false);
        if (savedFile) {
            try { await saveHandle(null); setSavedFile(null); }
            catch { setError("账号已移除，但未能清除文件引用，请检查浏览器存储权限。"); }
        }
    }

    if (!active) return null;
    const muted = { color: theme.node.muted };
    const canRead = fileMode ? Boolean(account) : Boolean(url.trim() && (relay?.value === "relay" || key.trim()));
    const ready = local ? connected && status?.loggedIn : Boolean((magpie ? models.length : canRead) && model.trim());
    const description = magpie ? "本机 Magpie · 127.0.0.1:3425 · " + (models.length ? models.length + " 个模型，按 Magpie 路由发送" : "请启动网关后读取模型") : local ? !connected ? "请先连接本地 Agent" : status?.loggedIn ? "Google 已登录" : status?.error || "等待验证 CLI 登录"
        : (relay?.value === "cliproxyapi" ? "使用客户端 API Key，远程服务请改填服务商地址。" : relay?.value === "sub2api" ? "使用 Sub2API 的接口地址和 API Key，勿填登录密码。" : "支持 OpenAI 兼容接口。") + "密钥仅本页使用。";
    const disabled = choosing || Boolean(busy);
    const needsFile = fileMode && !account;
    return <>
        {fileMode && <input type="file" hidden accept=".json,application/json" ref={picker} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void run("models", file);
        }} />}
        {offline ? <div className="shrink-0 space-y-2 rounded-xl border p-3 text-xs leading-5" role="status" style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}>
            <strong className="text-sm">未连接到本机 Magpie</strong>
            <p style={muted}>使用 Sub2API 或 CLIProxyAPI 可直接接入反代，无需安装 Magpie。</p>
            <div className="flex flex-wrap gap-2">
                <Button size="small" type="primary" onClick={() => useAgentStore.setState({ externalEngine: "relay" })}>接入反代</Button>
                <Button size="small" loading={busy === "models"} onClick={() => void run("models")}>重新检测 Magpie</Button>
            </div>
        </div> : <div className="shrink-0 rounded-xl border px-3 py-2 text-xs" style={{ borderColor: theme.node.stroke, background: theme.toolbar.panel }}>
            <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => setOpen(!open)}>
                <Orbit className="size-4" />
                <span className="min-w-0 flex-1 truncate font-medium">{magpie ? "Magpie" : local ? "Antigravity CLI" : fileMode ? "Codex 账号文件" : "反代接口"} · {needsFile ? savedFile ? "待恢复" : "未导入" : model || (local ? "默认模型" : "选择模型")}</span>
                {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
            </button>
            {open && <div className="mt-2 flex flex-col gap-2">
                <span style={muted}>{fileMode ? needsFile ? "请选择本人授权的 CLIProxyAPI 或 Sub2API 单账号 JSON。导入后自动读取模型，保留当前草稿。" : "已导入账号。测试连接会发送一条简短消息。" : description}</span>
                {local ? <div className="flex flex-wrap items-center gap-2">
                    {status?.installed === false ? <a href="https://antigravity.google/docs/install/?tab=cli" target="_blank" rel="noopener noreferrer" className="underline">安装官方 CLI</a>
                        : !status?.loggedIn && <Button size="small" type="primary" loading={busy === "login"} disabled={disabled || !connected} onClick={() => void run("login")}>登录 Google</Button>}
                    <Button size="small" disabled={disabled || !connected} loading={busy === "refresh"} onClick={() => void run("refresh")}>刷新状态</Button>
                    {busy === "login" && <span>请在浏览器完成 Google 授权</span>}
                </div> : magpie ? null : fileMode ? <div className="flex flex-wrap items-center gap-2">
                    {savedFile && needsFile && <Button size="small" type="primary" disabled={disabled} onClick={() => void pickAccount(true)}>恢复上次账号</Button>}
                    <Button size="small" type={needsFile && !savedFile ? "primary" : "default"} disabled={disabled} onClick={() => void pickAccount()}>{account ? "更换账号文件" : "导入账号 JSON"}</Button>
                    {(account || savedFile) && <Button size="small" disabled={disabled} onClick={() => void removeAccount()}>{account ? "移除账号" : "忘记文件"}</Button>}
                    {supportsAccountHandle && needsFile && <Checkbox disabled={disabled} checked={remember} onChange={e => setRemember(e.target.checked)}>导入时记住文件（仅保存引用）</Checkbox>}
                </div> : <>
                    <Input aria-label="反代地址" placeholder="https://你的域名/v1 或完整接口地址" value={url} disabled={disabled} autoComplete="off"
                        onChange={(event) => { setUrl(event.target.value); setKey(""); setModel(""); setModels([]); clearChat(); setError(""); }} />
                    <Input.Password aria-label="反代 Key" placeholder={relay?.value === "relay" ? "API Key（本地免密可留空）" : "API Key · 填写后点击读取模型"} value={key} disabled={disabled} autoComplete="off"
                        onChange={(event) => { setKey(event.target.value); setModels([]); clearChat(); setError(""); }} />
                </>}
                {!needsFile && <div className="flex min-w-0 items-center gap-2">
                    <AutoComplete className="min-w-0 flex-1" value={model} disabled={disabled} options={models.map((value) => ({ value }))}
                        onChange={(value) => { setModel(value); setError(""); }} placeholder={local ? "模型 ID，留空用默认模型" : "选择或输入模型 ID"} />
                    <Button size="small" loading={busy === "models"} disabled={disabled || (local ? !ready : !magpie && !canRead)} onClick={() => void run("models")}>读取模型</Button>
                    <Button size="small" loading={busy === "test"} disabled={!ready || disabled} onClick={() => void run("test")}>测试连接</Button>
                </div>}
                {!needsFile && <span style={muted}>{!fileMode && "测试会发一条简短消息。"}图片和视频由画布配置的模型生成，会消耗额度。</span>}
            </div>}
        </div>}
        <div className="flex shrink-0 items-center gap-1 rounded-xl border px-2 py-1 text-xs" style={{ borderColor: theme.node.stroke }}>
            <span className="min-w-0 flex-1 truncate">{history[0]?.content || "新对话"}</span>
            {answer && <Dropdown trigger={["click"]} disabled={disabled || !!proposal} menu={{
                items: (Object.keys(canvasActions) as CanvasProposal["action"][]).map(action => ({
                    key: action, label: action === "add_text" ? "放入画布" : canvasActions[action],
                })),
                onClick: ({ key }) => requestAction({ action: key as CanvasProposal["action"], text: answer }),
            }}><Button size="small" title={answer}>画布操作</Button></Dropdown>}
            <Dropdown trigger={["click"]} disabled={disabled || !archives.length} menu={{
                items: archives.map((item, i) => ({ key: String(i), label: <span className="block max-w-60 truncate">{item.history[0]?.content || item.draft}</span> })),
                onClick: ({ key }) => switchThread(Number(key)),
            }}><Button size="small" type="text" aria-label="本页历史对话" icon={<History className="size-4" />} /></Dropdown>
            <Button size="small" type="text" aria-label="新建对话" disabled={disabled} icon={<Plus className="size-4" />} onClick={() => switchThread()} />
            <Button size="small" type="text" disabled={disabled || !history.length} onClick={() => { setHistory([]); setAnswer(""); setProposal(undefined); setNotice(""); setTaskId(""); setRefs([]); }}>清空对话</Button>
        </div>
        {history.length ? <div className="flex min-h-36 flex-1 flex-col">
            <AgentChatTimeline theme={theme} messages={history.map((line, index) => ({
                id: name + index, role: line.role, text: line.content, title: line.role === "assistant" ? name : "",
            }))} bootstrap={false} pendingTool={null} pendingApprovals={[]} sending={busy === "send"} waiting={false}
                onRejectTool={() => undefined} onApproveTool={() => undefined} onApprovalDecision={() => undefined} />
        </div> : <div className="flex min-h-40 flex-1 flex-col justify-center gap-2 overflow-auto px-2 text-sm">
            <strong>直接说你想在画布上做什么</strong>
            <span className="text-xs leading-5" style={muted}>例如「生成一段 15 秒的练武视频」。已有提示词时，直接说「生成视频」即可沿用最近的创作稿。</span>
            <span className="text-xs leading-5" style={muted}>快捷按钮会带入选中文字或配置中的提示词。图片和视频请用文字描述，确认后再发送。</span>
            {!draft.trim() && <div className="flex flex-wrap gap-2">
                <Button size="small" onClick={() => preparePrompt(quickPrompts.inspect)}>查画布</Button>
                <Button size="small" onClick={() => preparePrompt(quickPrompts.operator)}>运营体检</Button>
                <Button size="small" onClick={() => preparePrompt(quickPrompts.video)}>写视频提示词</Button>
                <Button size="small" onClick={() => preparePrompt(quickPrompts.storyboard)}>拆分镜</Button>
            </div>}
        </div>}
        {notice && <div role="status" className="text-xs break-words">{notice}{queuedFollowUps > 0 ? ` · 后续引导排队 ${queuedFollowUps} 条` : ""}
            {task?.status === "loading" ? " · 生成中" : task?.status === "error" ? " · " + (task.errorDetails || "生成失败，请查看节点") : task?.status === "success" ? " · 已完成" : ""}
        </div>}
        {(selectedMedia.length > 0 || refs.length > 0) && <Checkbox checked={refs.length > 0} disabled={disabled}
            onChange={e => setRefs(e.target.checked ? selectedMedia.map(n => n.id) : [])}>
            下次生成引用{refs.length ? "已选" : "当前"} {refs.length || selectedMedia.length} 个素材
        </Checkbox>}
        {proposal && <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="w-full truncate" title={proposal.text}>{proposal.text}</span>
            <span>{proposal.action.startsWith("generate_") ? "使用上方提示词，生成会消耗额度" : "按上方内容操作画布"}</span>
            <Button size="small" type="primary" disabled={disabled} onClick={() => execute(proposal)}>确认{canvasActions[proposal.action]}</Button>
            <Button size="small" onClick={() => { setProposal(undefined); setError(""); }}>取消</Button>
        </div>}
        {error && <div role="alert" className="text-xs text-red-500">{error}</div>}
        {missingSubject && <div role="status" className="text-xs" style={muted}>请在下方补充画面内容，或点击「引用选中文字」。
            <Button size="small" type="link" onClick={() => { setDraft(draft.trim() + "\n\n练功场上，一名拳手连续击打木桩。15 秒，16:9 横屏，2D 漫画风格。"); editor.current?.querySelector<HTMLElement>('[contenteditable=true]')?.focus(); }}>填入练功场示例</Button>
        </div>}
        {needsFile && <Button size="small" type="primary" disabled={disabled} onClick={() => { setOpen(true); void pickAccount(Boolean(savedFile)); }}>{savedFile ? "恢复账号后继续" : "选择账号后继续"}</Button>}
        <div className="shrink-0" ref={editor}>
            <AgentChatComposer external theme={theme} prompt={draft} sending={Boolean(busy)} onStop={cancel}
                allowWhileSending={busy === "send"}
                runningHint="当前外接智能体仍在运行。发送内容后会在当前回复完成后自动继续引导。"
                blockSubmit={!ready || missingSubject || (disabled && busy !== "send") || Boolean(proposal)}
                placeholder="让 Agent 操作画布，例如「生成一段练武视频」"
                onPromptChange={value => { setDraft(value); setError(""); }} onSubmit={() => void run("send")}
                confirmTools={confirmTools} onConfirmToolsChange={value => useAgentStore.getState().setAgentState({ confirmTools: value })}
                left={<Button size="small" type="text" disabled={disabled} onClick={attachText}>引用选中文字</Button>} />
        </div>
    </>;
}
