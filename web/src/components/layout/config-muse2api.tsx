import { Alert, Button, Input, Popconfirm, Select, Tag } from "antd";
import { Gauge, LogIn, PauseCircle, PlayCircle, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
    classifyAccountNote,
    hasMuseNetworkIssue,
    isMuseLoginInvalid,
    museAccountNote,
    type MuseAccountInfo,
    getQuotaFreshness,
    groupMuseAccounts,
    videoTimeoutsToday,
    isWeeklyQuotaExhausted,
    hasMuseExtraQuota,
    sortMuseAccounts,
    summarizeMuseAccounts,
    videoCapacity,
    videoLimitReason,
} from "@/lib/muse-account-health";
import { syncMuse2apiChannel } from "@/services/muse2api-sync";
import { addedMuseAccount, parseMuseLogin } from "@/lib/muse-login";
import { assignedMuseAccounts, mediaTestUrl, removeSelectedMuseAccounts } from "@/lib/muse-removal";
import { MuseAccountRemoval } from "./muse-account-removal";

/**
 * Muse 账号区。
 *
 * 用户视角只有一件事：登录我的 Muse 账号，然后看还剩多少额度。
 * 所以这里刻意不暴露任何技术细节——不让他填 API Key（画布本地服务会自己从
 * Muse2API 的 .env 里读），也不让他配地址（默认就是本机 18610）。
 *
 * 只有探测到 Muse2API 在跑时才显示这一块；没装的机器看不到。
 */

type Quota = { plan?: string; weeklyUsedPct?: number | null; weeklyReset?: string; extraLeft?: string; extraUsedPct?: number | null; extraExpires?: string; checkedAt?: number | null };
type VideoCapability = { success?: number; failure?: number };
type Account = {
    weeklyVideoLimitedAt?: number;
    id?: string;
    label?: string;
    status?: string;
    ready?: boolean;
    enabled?: boolean;
    expiresAt?: number | null;
    expiresEstimated?: boolean;
    useCount?: number;
    videoHistoryOnly?: boolean;
    videoDays?: {day:string;success:number;firstLimit?:string;atLimit?:number;timeouts?:number}[];
    lastUsed?: number | null;
    note?: string;
    createdAt?: number | null;
    lastKeepalive?: number | null;
    syncedAt?: number | null;
    cookieCount?: number | null;
    essentialOk?: boolean | null;
    proxyServer?: string;
    quota?: Quota | null;
    videoCapabilities?: Record<string, VideoCapability>;
};
type Stats = { total?: number; ready?: number; expired?: number; error?: number; disabled?: number; healthy?: number; expiring?: number };
type DispatchTask = {
    id: string; account: string; accountLabel?: string; kind: string; attempt: number; created: number; progress?: number; stage?: string;
    steps?: Array<{ key: string; label: string; detail?: string; status?: string; at?: number }>;
    status: "processing" | "queued" | "waiting_quota" | "completed" | "failed" | "cancelled";
    resumeDay?: string; waitReason?: string;
};

function MuseDispatch({ accounts, tasks }: { accounts: Account[]; tasks: DispatchTask[] | null }) {
    const capacity = videoCapacity(accounts);
    const labels = new Map(accounts.map(a => [a.id, a.label || a.id?.slice(0, 8)]));
    const states = { processing:"生成中", queued:"排队中", waiting_quota:"等待额度", completed:"完成", failed:"失败", cancelled:"已取消" };
    const count = (state: DispatchTask["status"]) => tasks?.filter(t => t.status === state).length || 0;
    return <details className="rounded-lg border border-current/15 p-3 text-xs">
        <summary className="cursor-pointer leading-6">
            <strong className="text-sm">Muse 调度</strong>　视频可尝试 {capacity.available}/{capacity.ready}　今日限额 {capacity.daily}　本周限额 {capacity.weekly}　词元耗尽 {capacity.empty}
            <span className="ml-3 opacity-80">{tasks ? `生成中 ${count("processing")} · 排队 ${count("queued")} · 等额度 ${count("waiting_quota")}` : "暂时读不到任务记录"}</span>
        </summary>
        <p className="my-2 opacity-70">视频次数与词元分开计算。限额后跳过该账号，全部受限时等待恢复。请保持 Muse 服务运行。下方仅显示本机最近任务，时间为提交时间。</p>
        {tasks && !tasks.length && <p>暂无生成任务</p>}
        <div className="max-h-60 divide-y divide-current/10 overflow-auto">
            {tasks?.map(task => <div key={task.id} className="border-b border-current/10 py-2 last:border-b-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="opacity-65">{task.created ? new Date(task.created * 1000).toLocaleString() : "—"}</span>
                    <span title={task.id} className="font-mono">{task.kind === "video" ? "视频" : "图片"} · {task.id.slice(-8)}</span>
                    <span>{task.account ? (task.status === "waiting_quota" ? "上次 " : "") + (task.accountLabel ? `${task.accountLabel} · ${task.account.slice(0, 8)}` : labels.get(task.account) || task.account.slice(0,8)) : "未分配账号"}</span>
                    {task.attempt > 1 && <span>第 {task.attempt} 次尝试</span>}
                    <span className="ml-auto">{task.waitReason || states[task.status]}
                        {task.status === "processing" && (task.kind === "video"
                            ? task.stage && !task.stage.includes("%") ? ` · ${task.stage}` : ""
                            : task.progress != null && ` ${task.progress}%`)}
                        {task.status === "waiting_quota" && task.resumeDay && ` · ${task.resumeDay} 起重试`}
                    </span>
                </div>
                {task.kind === "video" && (task.stage || task.steps?.length) ? <details className="mt-1 rounded bg-current/5 px-2 py-1 text-[11px]">
                    <summary className="cursor-pointer opacity-75">查看生成步骤{task.stage ? ` · ${task.stage}` : ""}</summary>
                    <ol className="mt-1 space-y-1 pl-4">
                        {(task.steps || []).map((step, index) => <li key={`${task.id}-${step.key}-${index}`} className={step.status === "error" ? "text-red-500" : ""}>
                            <span className="font-medium">{step.label}</span>{step.detail ? ` · ${step.detail}` : ""}
                            {step.at ? <span className="ml-1 opacity-50">{new Date(step.at * 1000).toLocaleTimeString()}</span> : null}
                        </li>)}
                    </ol>
                </details> : null}
            </div>)}
        </div>
    </details>;
}
type EnvInfo = {
    targetHome?: string;
    vendorDir?: string;
    hasSource?: boolean;
    hasHome?: boolean;
    venvReady?: boolean;
    hasKey?: boolean;
    python?: string;
    canSetup?: boolean;
    startableHome?: string;
    /** 启动脚本正在后台补齐 Muse2API（一键更新不带 venv，升级后靠它自动恢复） */
    setupRunning?: boolean;
};
type SetupState = { running?: boolean; ok?: boolean; phase?: string; log?: string[]; error?: string };
type LegacyProcess = { port?: number; pid?: number; name?: string; command?: string; legacy?: boolean };
type LegacyInfo = {
    found?: boolean;
    running?: boolean;
    home?: string;
    ports?: number[];
    processes?: LegacyProcess[];
    autostart?: Array<{ path?: string; name?: string; value?: string }>;
};
type Probe = {
    available?: boolean;
    base?: string;
    home?: string | null;
    hasKey?: boolean;
    keyOk?: boolean;
    reason?: string;
    tried?: Array<{ home: string; keyHead: string; status: string }>;
    legacy?: LegacyInfo;
    env?: EnvInfo;
    setup?: SetupState;
};

/** 诊断信息只显示路径末两段，够认出来又不至于把面板撑爆。 */
function shortPath(value: string) {
    const parts = value.split(/[\\/]/).filter(Boolean);
    return parts.slice(-2).join("\\");
}

type MediaTest = { duration?:number; actual_seconds?:number|null; stage?: string; queue_elapsed?: number; elapsed?: number; total_elapsed?: number; account?: string; account_label?: string; id: string; kind: "image" | "video"; status: "queued" | "running" | "failed" | "done"; filename?: string; error?: string };

function MuseMonitor() {
    const [state, setState] = useState<{minutes:number;checked:number;checking:boolean;results:string[]}>();
    const [error,setError] = useState("");
    const refresh = useCallback(async (minutes?:number) => {
        try {
            const res = await fetch("/muse2api/monitor" + (minutes ? "?minutes=" + minutes : ""), minutes ? {method:"POST",headers:{"X-Canvas-Local":"1"}} : {});
            if (!res.ok) throw new Error();
            setState(await res.json());
            setError("");
        } catch { setError(minutes ? "检查间隔保存失败" : "无法读取检查状态，请检查画布后台"); }
    },[]);
    useEffect(() => {
        void refresh();
        const timer = window.setInterval(() => void refresh(), 10000);
        return () => window.clearInterval(timer);
    },[refresh]);
    return <div className="space-y-1 text-xs">
        <div className="flex flex-wrap items-center gap-2">后台自动检查
            <Select size="small" value={state?.minutes} options={[1,2,3,4,5].map(value=>({value,label:"每 "+value+" 分钟"}))} onChange={value=>void refresh(value)} />
            {state?.checking ? "正在验证账号…" : state?.checked ? "上次检查 " + new Date(state.checked).toLocaleTimeString() : "等待首次检查"}
        </div>
        {error ? <div role="alert">{error}</div> : state?.results.map((line,i)=><div key={i}>{line}</div>)}
        <div className="opacity-70">检查登录和工作区，尝试唤醒休眠环境。额度取自缓存，不提交生成任务。</div>
    </div>;
}

export function ConfigMuse2api() {
    const [probeDone, setProbeDone] = useState(false);
    const [available, setAvailable] = useState(false);
    const [base, setBase] = useState("http://127.0.0.1:18610");
    const [hasKey, setHasKey] = useState(true);
    // 探测结论：no-key / key-rejected / not-muse2api / offline，用来给出不同的引导
    const [probeReason, setProbeReason] = useState("");
    // 探测时试过哪些安装目录、各自什么结果——两台机器各装一份时全靠它认
    const [probeTried, setProbeTried] = useState<Probe["tried"]>([]);
    // 随包源码 / venv 还在不在：决定给「安装」还是只给「启动」
    const [env, setEnv] = useState<EnvInfo>({});
    // 老版本安装包自带的 Muse Canvas：还在占 18610 就会和新通道打架
    const [legacy, setLegacy] = useState<LegacyInfo>({});
    const [setup, setSetup] = useState<SetupState>({});
    const [openingAccount,setOpeningAccount]=useState("");
    const openMuseAccount=async (id:string)=>{
        if (removing.current.has(id)) return;
        setOpeningAccount(id);
        try {
            const result=await fetch("/muse2api/account/window?id="+encodeURIComponent(id),{method:"POST",headers:{"X-Canvas-Local":"1"}});
            const data=await result.json();
            setMessage(data.ok ? "已打开独立 Edge 窗口。若会话已失效，请重新登录。查看后直接关闭窗口即可。" : data.error || "无法打开账号");
        } catch { setMessage("无法连接画布的浏览器服务"); }
        finally {setOpeningAccount("");}
    };
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [dispatch, setDispatch] = useState<DispatchTask[] | null>(null);
    const accountRequest = useRef(0);
    const [stats, setStats] = useState<Stats | null>(null);
    // 账号卡片排序：默认按「剩余额度多的排前面」，也可以按剩余有效期、最近使用排
    const [orderBy, setOrderBy] = useState<"quota" | "expiry" | "recent">("quota");
    const [accountGroup, setAccountGroup] = useState<keyof ReturnType<typeof groupMuseAccounts> | "timeouts" | "all" | null>(null);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState("");
    const [testSeconds,setTestSeconds] = useState(5);
    const [mode,setMode] = useState("both");
    const [jobs,setJobs] = useState<MediaTest[]>([]);
    const [submittingIds, setSubmittingIds] = useState<string[]>([]);
    const submitting = submittingIds.length > 0;
    const [quotaId, setQuotaId] = useState("");
    const [deletingId, setDeletingId] = useState("");
    const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);
    const singleCheck = useRef<AbortController | null>(null);
    useEffect(() => () => singleCheck.current?.abort(), []);
    const skipDuringBatch = useRef(new Set<string>());
    const removing = useRef(new Set<string>());
    const running = jobs.some(j => j.status === "queued" || j.status === "running");
    useEffect(() => {
        let active = true;
        const poll = async () => {
            try {
                const res = await fetch(mediaTestUrl, {cache:"no-store"});
                if (!res.ok) return;
                const data = await res.json();
                if (active && Array.isArray(data)) setJobs(data);
            } catch { /* Retry when the local service returns. */ }
        };
        if (!submitting) void poll();
        const timer = window.setInterval(() => { if (!submitting) void poll(); }, running ? 4000 : 20000);
        return () => { active = false; window.clearInterval(timer); };
    },[running,submitting]);

    const [checkProgress, setCheckProgress] = useState("");
    const [label, setLabel] = useState("");
    const [quickOpen, setQuickOpen] = useState(false);
    const [loginText, setLoginText] = useState("");
    const login = parseMuseLogin(loginText);
    const loginRun = useRef(0);
    const recentLogins = useRef(new Map<string, string>());
    const repeated = login.email && accounts.some(a => a.id && recentLogins.current.get(login.email!.toLowerCase()) === a.id);
    // 登录窗口开着的时候别去抢浏览器读额度，两件事会打架
    const [polling, setPolling] = useState(false);
    const pollTimer = useRef<number | null>(null);
    // 额度要真的开一次 muse.ai 面板，慢；只在进面板时补一次，之后交给「查额度」
    const autoQuota = useRef(false);

    const refreshProbe = useCallback(async () => {
        try {
            const response = await fetch("/muse2api/probe", { cache: "no-store" });
            const data = (await response.json()) as Probe;
            setAvailable(Boolean(data?.available));
            if (data?.base) setBase(data.base);
            setHasKey(Boolean(data?.hasKey));
            setProbeReason(String(data?.reason || ""));
            setProbeTried(data?.tried || []);
            setEnv(data?.env || {});
            setLegacy(data?.legacy || {});
            if (data?.setup) setSetup(data.setup);
            return data;
        } catch {
            setAvailable(false);
            return null;
        } finally {
            setProbeDone(true);
        }
    }, []);

    useEffect(() => {
        void refreshProbe();
        return () => {
            loginRun.current++;
            if (pollTimer.current) window.clearTimeout(pollTimer.current);
        };
    }, [refreshProbe]);

    const loadAccounts = useCallback(async (silent = false, background = false) => {
        const request = ++accountRequest.current;
        try {
            const response = await fetch(`/muse2api/accounts?dispatch=1&base=${encodeURIComponent(base)}`, { cache: "no-store" });
            const data = (await response.json()) as { accounts?: Account[]; dispatch?: DispatchTask[]; stats?: Stats; error?: string; detail?: string };
            if (request !== accountRequest.current) return [];
            if (!response.ok || data?.error || data?.detail) {
                setDispatch(null);
                if (!background) setMessage(String(data.error || data.detail || "账号读取失败"));
                return [];
            }
            const list = data.accounts || [];
            setDispatch(data.dispatch || null);
            setAccounts(list);
            setStats(data.stats || null);
            if (!silent) setMessage("");
            setHasKey(true);
            // 有可用账号就把 Muse 渠道接进模型下拉，不然用户选模型时看不到 Muse
            if (!background && list.some((account) => account.ready)) void syncMuse2apiChannel();
            return list;
        } catch (error) {
            if (request !== accountRequest.current) return [];
            setDispatch(null);
            if (!background) setMessage(`读取账号失败：${error instanceof Error ? error.message : String(error)}`);
            return [];
        }
    }, [base]);

    useEffect(() => {
        if (available) void loadAccounts();
    }, [available, loadAccounts]);

    useEffect(() => {
        if (!available || busy || polling) return;
        let pending = false;
        const timer = window.setInterval(async () => {
            if (pending || document.hidden) return;
            pending = true;
            try { await loadAccounts(true, true); } finally { pending = false; }
        }, 10000);
        return () => { window.clearInterval(timer); accountRequest.current++; };
    }, [available, busy, polling, loadAccounts]);

    // 后台正在装（升级后第一次启动就是这种状态）：每 4 秒看一眼，装完自动显示账号区
    useEffect(() => {
        if (!env.setupRunning) return;
        const timer = window.setInterval(() => void refreshProbe(), 4000);
        return () => window.clearInterval(timer);
    }, [env.setupRunning, refreshProbe]);

    const openInbox = () => {
        if (!login.url) return;
        const left = Math.floor(screen.availWidth / 2);
        window.open(login.url.href, "_blank",
            `popup,noopener,noreferrer,left=${left},top=0,width=${screen.availWidth - left},height=${screen.availHeight}`);
    };

    const startLogin = async (email?: string) => {
        if (busy || polling) return;
        if (!email) {
            setQuickOpen(false);
            setLoginText("");
        }
        if (/https?:\/\/|----/i.test(label)) {
            setMessage("请将邮箱和收件网址粘贴到「快捷登录」，备注中请勿填写网址。");
            return;
        }
        const run = ++loginRun.current;
        setBusy("login");
        setMessage("");
        try {
            // 必须在本人点击时打开，不能等异步登录请求返回后再弹窗。
            if (email) openInbox();
            const params = new URLSearchParams({ base });
            const loginLabel = label.trim() || (email ? "快捷-" + Date.now().toString(36) : "");
            if (loginLabel) params.set("label", loginLabel);
            const response = await fetch(`/muse2api/login?${params.toString()}`, {
                method: "POST", body: email,
                headers: email && login.url ? { "X-Canvas-Login-Size": `${Math.floor(screen.availWidth / 2)},${screen.availHeight}` } : undefined,
            });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
            if (run !== loginRun.current) return;
            setMessage(!data.ok ? data.error || "启动失败" : email
                ? "请等官网加载完成，助手会填写邮箱并点一次「继续」。若已手动修改邮箱，请自行点「继续」。"
                : data.message || "已打开登录窗口");
            if (!data.ok) return;
            const before = new Set(accounts.map(a => a.id));
            let attempts = 0;
            setPolling(true);
            const poll = async () => {
                if (run !== loginRun.current) return;
                attempts += 1;
                const list = await loadAccounts(true);
                if (run !== loginRun.current) return;
                const added = addedMuseAccount(before, list, loginLabel);
                if (added) {
                    setPolling(false);
                    if (email && added.id) recentLogins.current.set(email.toLowerCase(), added.id);
                    setLoginText("");
                    setQuickOpen(false);
                    setLabel("");
                    setAccountGroup("all");
                    setMessage("已添加账号 " + added.label);
                    if (added.ready && added.enabled !== false) {
                        autoQuota.current = true;
                        await readQuota(added, true);
                    }
                    return;
                }
                if (attempts < 60) pollTimer.current = window.setTimeout(() => void poll(), 5000);
                else {
                    setPolling(false);
                    setLoginText("");
                    setMessage("未检测到新增账号，请检查登录窗口并刷新账号列表。");
                }
            };
            pollTimer.current = window.setTimeout(() => void poll(), 8000);
        } catch (error) {
            setMessage(`启动登录窗口失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    const readQuota = async (account: Account, afterLogin = false) => {
        if (!account.id || removing.current.has(account.id)) return;
        setBusy(`quota:${account.id}`);
        const prefix = afterLogin ? `账号 ${account.label || account.id} 已接入。` : "";
        setMessage(afterLogin ? prefix + "正在查询额度…" : "");
        try {
            const params = new URLSearchParams({ base, id: account.id });
            const response = await fetch(`/muse2api/quota?${params.toString()}`, { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; quota?: Quota; error?: string };
            if (!data.ok || !data.quota) {
                setMessage(prefix + (data.error || "没读到额度，请稍后再试。"));
                return;
            }
            setAccounts((current) => current.map((item) => (item.id === account.id ? { ...item, quota: data.quota } : item)));
            setMessage(prefix + "额度已更新。");
        } catch (error) {
            setMessage(prefix + `读额度失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    const readAllQuota = async () => {
        const targets = accounts.filter((account) => account.id && account.enabled !== false);
        if (!targets.length) {
            setMessage("没有可查询的账号，请先登录。");
            return;
        }
        setBusy("quota:all");
        skipDuringBatch.current.clear();
        setMessage("");
        let done = 0;
        for (let i = 0; i < targets.length; i += 1) {
            const account = targets[i];
            if (!account.id || skipDuringBatch.current.has(account.id) || removing.current.has(account.id)) continue;
            setQuotaId(account.id);
            const name = account.label || account.id?.slice(0, 8) || `账号${i + 1}`;
            setCheckProgress(`正在查额度 ${i + 1}/${targets.length}（${name}）…`);
            try {
                const params = new URLSearchParams({ base, id: account.id! });
                const response = await fetch(`/muse2api/quota?${params.toString()}`, { method: "POST" });
                const data = (await response.json()) as { ok?: boolean; quota?: Quota };
                if (data.ok && data.quota) {
                    done += 1;
                    setAccounts((current) => current.map((item) => (item.id === account.id ? { ...item, quota: data.quota } : item)));
                }
            } catch {
                // 单个失败不影响后面的账号
            }
        }
        setQuotaId("");
        setCheckProgress("");
        setMessage(done ? `已刷新 ${done}/${targets.length} 个账号的实时额度。` : "没读到额度，请稍后再试。");
        setBusy("");
    };

    const [testResults, setTestResults] = useState<Record<string, { ok: boolean; text: string }>>({});
    const [testingId, setTestingId] = useState("");
    const runTests = async (single?: Account) => {
        if (busy || polling) return;
        const targets = (single ? [single] : accounts.filter(a => a.enabled !== false))
            .filter((a): a is Account & { id: string } => Boolean(a.id));
        if (!targets.length) return setMessage("没有可测试的已启用账号。");
        setBusy(single ? "test:" + single.id : "test:all");
        skipDuringBatch.current.clear();
        setMessage("");
        if (!single) setTestResults({});
        let passed = 0;
        let updated = 0;
        let skipped = 0;
        try {
            for (const [i, account] of targets.entries()) {
                const id = account.id;
                if (skipDuringBatch.current.has(id) || removing.current.has(id)) {
                    skipped++;
                    continue;
                }
                setTestingId(id);
                setCheckProgress("正在测试 " + (i + 1) + "/" + targets.length + " · " + (account.label || id.slice(0,8)) + "（验证登录并读取额度）");
                let ok = false;
                let text = "";
                try {
                    const params = new URLSearchParams({ base, id });
                    const response = await fetch("/muse2api/account/test?" + params, { method: "POST", signal: AbortSignal.timeout(125000) });
                    const data = await response.json() as { ok?: boolean; message?: string; error?: string; quota?: Quota | null; quotaError?: string };
                    ok = response.ok && data.ok === true && !data.error;
                    if (ok) {
                        passed++;
                        if (data.quota && !data.quotaError) {
                            updated++;
                            text = "登录有效，额度已更新";
                        } else text = "登录有效，" + (data.quotaError || "未读到最新额度");
                    } else text = "测试未通过 · " + (data.error || data.message || "请检查 Muse 服务");
                } catch (error) {
                    text = error instanceof Error && error.name === "TimeoutError" ? "测试超时，请稍后重试" : "无法读取测试结果，请检查画布后台";
                }
                const result = { ok, text: new Date().toLocaleTimeString() + " · " + text };
                setTestResults(prev => ({ ...prev, [id]: result }));
            }
            setTestingId("");
            setCheckProgress("正在刷新账号列表…");
            await loadAccounts(true);
            const checked = targets.length - skipped;
            setMessage(`测试完成 · 登录有效 ${passed}/${checked}，额度更新 ${updated} 个，未通过 ${checked - passed} 个${skipped ? `，跳过 ${skipped} 个` : ""}。`);
        } finally {
            setTestingId("");
            setCheckProgress("");
            setBusy("");
        }
    };

    const mediaButton = (single?: Account) => {
        const ids = (single ? [single] : accounts).filter(a => a.id && a.enabled !== false && a.id !== deletingId).map(a => a.id!);
        const disabled = !ids.length || running || submitting || Boolean(busy) || polling;
        const count = ids.length;
        const summary = [mode !== "video" && count + " 张图片", mode !== "image" && count + " 条视频（请求 " + (mode==="video"?testSeconds:5) + " 秒）"].filter(Boolean).join("、");
        return <Popconfirm disabled={disabled} title={"确认消耗 Muse 额度生成 " + summary + "？"}
            description={count + " 个账号各用一路，同账号依次生成。关闭面板后仍会继续。"} okText="确认生成" cancelText="取消"
            onConfirm={async () => {
                if (disabled || ids.some(id => removing.current.has(id))) return;
                setSubmittingIds(ids);
                try {
                    const res = await fetch(mediaTestUrl, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({ids,mode,duration:mode==="video" && testSeconds!==5 ? testSeconds : undefined})});
                    const data = await res.json();
                    if (!res.ok || !Array.isArray(data)) throw new Error(res.status === 404 ? "请更新并重启 Muse 服务后再测试" : data.detail || "测试提交失败");
                    setJobs(data);
                    setMessage("");
                } catch (e) { setMessage(e instanceof Error ? e.message : "无法确认提交结果，请先查看测试进度"); }
                finally { setSubmittingIds([]); }
            }}>
            <Button type="primary" size={single ? "small" : "middle"} disabled={disabled}>{single ? "实测此账号" : "实测全部账号"}</Button>
        </Popconfirm>;
    };

    const toggleAccount = async (account: Account) => {
        if (!account.id || removing.current.has(account.id)) return;
        const nextEnabled = account.enabled === false;
        setBusy(`toggle:${account.id}`);
        setMessage("");
        try {
            const params = new URLSearchParams({ base, id: account.id, enabled: String(nextEnabled) });
            const response = await fetch(`/muse2api/account/toggle?${params.toString()}`, { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; error?: string };
            if (!response.ok || !data.ok) {
                setMessage(data.error || "切换状态失败");
            } else {
                await loadAccounts(true);
                setMessage(`已${nextEnabled ? "启用" : "停用"}账号 ${account.label || account.id.slice(0, 8)}。`);
            }
        } catch (error) {
            setMessage(`切换状态失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    // 等待新账号登录、查询其他账号和生成实测都不应锁住整张账号表。
    const active = assignedMuseAccounts(dispatch || [], jobs);
    for (const id of submittingIds) active.add(id);
    const checking = new Set([openingAccount, testingId, quotaId, deletingId].filter(Boolean));
    for (const a of accounts) {
        if (a.id && (busy === "quota:" + a.id || busy === "toggle:" + a.id)) checking.add(a.id);
    }
    const removeAccounts = async (selected: MuseAccountInfo[], progress: (n: number) => void, signal: AbortSignal) => {
        const ids = selected.map(a => a.id!).filter(Boolean);
        if (ids.some(id => active.has(id) || checking.has(id) || removing.current.has(id))) {
            throw new Error("账号当前有操作，请重新核对。");
        }
        ids.forEach(id => removing.current.add(id));
        try {
            const result = await removeSelectedMuseAccounts(base, selected, progress, signal);
            // 批量查额度和检查登录使用开始时的名单，不能对已移除的账号发新请求。
            result.removed.forEach(id => skipDuringBatch.current.add(id));
            return result;
        } finally {
            ids.forEach(id => removing.current.delete(id));
        }
    };

    const deleteAccount = async (account: Account) => {
        if (!account.id || singleCheck.current) return;
        const controller = new AbortController();
        singleCheck.current = controller;
        setDeletingId(account.id);
        setMessage("");
        try {
            const { removed, skipped, unverified } = await removeAccounts([account], () => {}, controller.signal);
            void loadAccounts(true);
            setMessage(removed.length ? `已删除账号 ${account.label || account.id.slice(0, 8)}。`
                : unverified?.length ? "已停止核对，未删除。"
                : skipped.length ? "账号状态已变化或任务进行中，未删除。" : "删除失败，请刷新后核对账号状态。");
        } catch {
            setMessage("无法核对账号或任务状态，未删除。请刷新后再试。");
        } finally {
            singleCheck.current = null;
            setDeletingId("");
        }
    };

    // 进面板时如果所有账号都没读过额度，自动补一次，省得用户不知道要点按钮
    useEffect(() => {
        if (autoQuota.current || busy || polling) return;
        const target = accounts.find((account) => account.ready && !account.quota);
        if (!target) return;
        autoQuota.current = true;
        void readQuota(target);
        // readQuota 每次渲染都是新函数，这里只按账号变化触发
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [accounts, busy, polling]);

    // 已经装了、只是没在跑：直接拉起来，不用重装
    const startService = async () => {
        setBusy("start");
        setMessage("");
        try {
            const response = await fetch("/muse2api/start", { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
            setMessage(data.ok ? data.message || "Muse 服务已启动" : data.error || data.message || "启动失败");
            if (data.ok) await refreshProbe();
        } catch (error) {
            setMessage(`启动失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    // 老版本安装包带的 Muse Canvas 还占着 18610：停进程 + 关自启，把端口让给新通道
    const takeoverLegacy = async () => {
        setBusy("legacy");
        setMessage("");
        try {
            const response = await fetch("/muse2api/legacy/stop", { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string; start?: { ok?: boolean; message?: string } };
            setMessage(data.message || data.start?.message || data.error || "已处理旧版 Muse Canvas。");
            const next = await refreshProbe();
            if (next?.available && next?.keyOk) void loadAccounts(true);
        } catch (error) {
            setMessage(`处理失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    // 目录被删了 / 从来没装过：用随包源码就地补齐，不需要重装整个画布
    const installChannel = async () => {
        setBusy("setup");
        setMessage("");
        try {
            const response = await fetch("/muse2api/setup", { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
            if (!data.ok) {
                setMessage(data.error || "启动安装失败");
                return;
            }
            setMessage(data.message || "已开始安装");
            let attempts = 0;
            const poll = async () => {
                attempts += 1;
                try {
                    const status = (await (await fetch("/muse2api/setup/status", { cache: "no-store" })).json()) as SetupState;
                    setSetup(status);
                    if (status.running && attempts < 240) {
                        pollTimer.current = window.setTimeout(() => void poll(), 1500);
                        return;
                    }
                    if (status.ok) {
                        setMessage("Muse 通道已装好，接下来登录一次账号即可。");
                        await refreshProbe();
                    } else if (status.error) {
                        setMessage(status.error);
                    }
                } catch {
                    if (attempts < 240) pollTimer.current = window.setTimeout(() => void poll(), 2000);
                }
            };
            pollTimer.current = window.setTimeout(() => void poll(), 1200);
        } catch (error) {
            setMessage(`安装失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    const overview = useMemo(() => summarizeMuseAccounts(accounts), [accounts]);

    // 排序：真正可出片 > 周限额已满 > 异常/过期/停用，同档内按选定维度降序。
    const sortedAccounts = useMemo(() => sortMuseAccounts(accounts, orderBy), [accounts, orderBy]);
    const groups = groupMuseAccounts(sortedAccounts);
    const invalidCount = groups.offline.filter(isMuseLoginInvalid).length;
    const networkCount = groups.offline.filter(a => a.enabled !== false && hasMuseNetworkIssue(a)).length;
    const tabs = [
        ["available", "视频可用", "有可用余额，暂未发现视频限额。"],
        ["limited", "额度已用完", "视频次数和词元分开计算。视频限额不影响有余额的账号生成图片。"],
        ["unknown", "额度待确认", "额度信息不完整或已过期。查额度后会自动重新分区。"],
        ["offline", "异常或停用", `登录失效 ${invalidCount} · 网络待确认 ${networkCount} · 其他或停用 ${groups.offline.length - invalidCount - networkCount}`],
        ["timeouts", "今日超时", "按本机视频超时次数从多到少显示。超时不等于账号失效，不会自动停用。"],
        ["all", "全部", "按视频可用状态分组排序。"],
    ] as const;
    const timeouts = sortedAccounts.filter(a => videoTimeoutsToday(a) > 0)
        .sort((a, b) => videoTimeoutsToday(b) - videoTimeoutsToday(a));
    const lists = { ...groups, timeouts, all: sortedAccounts };
    const activeGroup = accountGroup ?? tabs.find(([key]) => lists[key].length)?.[0] ?? "available";

    if (!probeDone) {
        return (
            <div className="rounded-lg border border-stone-200 p-4 text-sm opacity-60 dark:border-stone-800">
                正在检测 Muse 环境…
            </div>
        );
    }

    if (!available) {
        const canStart = Boolean(env.venvReady || env.startableHome);
        const canSetup = Boolean(env.canSetup);
        const setupLog = (setup.log || []).slice(-6);
        return (
            <div className="space-y-3 rounded-lg border border-amber-300/60 bg-amber-50/40 p-4 dark:border-amber-800/60 dark:bg-amber-950/20">
                <MuseMonitor />
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-semibold">Muse 账号</span>
                    <Tag color="warning">未连接</Tag>
                </div>
                <p className="text-sm opacity-70">
                    Muse 通道现在没在运行。用下面的按钮把它拉起来，装好后登录一次账号，就能出图、出视频。
                </p>

                {env.setupRunning ? (
                    <Alert
                        showIcon
                        type="info"
                        title="正在后台准备 Muse 通道（首次约 1–2 分钟，升级后会自动补齐）。装好会自动启动，这个面板会自己刷新，不用关窗口。"
                    />
                ) : null}

                {probeReason === "not-muse2api" && legacy.found && legacy.running ? (
                    <LegacyMuseCard
                        legacy={legacy}
                        busy={busy}
                        canStart={canStart}
                        message={message}
                        onTakeover={takeoverLegacy}
                        onStart={startService}
                        onRefresh={refreshProbe}
                    />
                ) : probeReason === "not-muse2api" ? (
                    <Alert
                        showIcon
                        type="error"
                        title="18610 端口上跑的不是 Muse2API（那个程序没认出是旧版 Muse Canvas）。点下面的按钮，画布会自己换一个空闲端口启动 Muse，不影响使用。"
                    />
                ) : null}
                {probeReason === "key-rejected" ? (
                    <Alert
                        showIcon
                        type="error"
                        title="Muse 服务在跑，但密钥对不上：这台机器上装了两份 Muse2API，正在跑的和画布读到的不是同一个。点「启动 Muse 服务」会改用程序目录里的那份；没有的话用已有的那份。"
                    />
                ) : null}

                <div className="flex flex-wrap gap-2">
                    {canStart && !env.setupRunning ? (
                        <Button type="primary" loading={busy === "start"} onClick={() => void startService()}>
                            启动 Muse 服务
                        </Button>
                    ) : null}
                    {canSetup && !env.setupRunning ? (
                        <Button type={canStart ? "default" : "primary"} loading={busy === "setup"} onClick={() => void installChannel()}>
                            {env.hasHome ? "修复 Muse 通道" : "一键安装 Muse 通道"}
                        </Button>
                    ) : null}
                    <Button icon={<RefreshCw className="size-3.5" />} onClick={() => void refreshProbe()}>
                        重新检测
                    </Button>
                </div>

                {setupLog.length ? (
                    <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/5 p-2 text-xs leading-5 dark:bg-white/5">
                        {setupLog.join("\n")}
                    </pre>
                ) : null}

                {message ? <Alert showIcon type="info" title={message} /> : null}

                {!env.venvReady && env.startableHome ? (
                    <p className="text-xs opacity-60">
                        已检测到另一份 Muse2API：{shortPath(env.startableHome)}。点「启动 Muse 服务」会用它，不会再装一份抢 18610。
                    </p>
                ) : null}

                <p className="text-xs opacity-55">
                    {canSetup
                        ? `安装只会动这个目录：${env.targetHome || "muse2api"}。大约 1–2 分钟，装完自动启动，不用重启画布。`
                        : "安装包里没有 Muse2API 源码（多半是安装包不完整）。到程序目录双击 install.cmd 可以补齐；补齐后再回来点「重新检测」。"}
                </p>
            </div>
        );
    }


    return (
        <div className="space-y-3 rounded-lg border border-cyan-300/60 bg-cyan-50/50 p-4 dark:border-cyan-800 dark:bg-cyan-950/20">
            <MuseMonitor />
            <MuseDispatch accounts={accounts} tasks={dispatch} />
            <div className="flex flex-wrap items-center gap-2">
                <strong>真实生成测试</strong>
                {mode==="video" && <Select aria-label="实测请求时长" value={testSeconds} onChange={setTestSeconds} disabled={running || submitting} options={[5,15,20,30].map(value=>({value,label:value+" 秒"+(value>15?"（探索）":"")}))} />}
                <Select value={mode} onChange={setMode} disabled={running || submitting} options={[{value:"both",label:"图片和视频"},{value:"image",label:"只测图片"},{value:"video",label:"只测视频"}]} />
                {mediaButton()}
                <span className="text-xs">消耗额度 · {accounts.filter(a => a.id && a.enabled !== false).length} 路并发 · 红苹果静物</span>
                {jobs.length > 0 && <span aria-live="polite">最近一批 · 成功 {jobs.filter(j=>j.status==="done").length} · 失败 {jobs.filter(j=>j.status==="failed").length} / 共 {jobs.length}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Muse 账号</span>
                <Tag color={overview.usable > 0 ? "success" : accounts.length ? "warning" : "default"}>
                    {accounts.length ? `${accounts.length} 个账号` : "还没有账号"}
                </Tag>
                {accounts.length ? (
                    <Tag color={overview.usable > 0 ? "success" : "warning"}>{overview.usable} 个通用额度可用</Tag>
                ) : null}
                {overview.exhausted ? <Tag color="warning">{overview.exhausted} 个周额度已满且未确认赠送余额</Tag> : null}
                {overview.stale ? <Tag color="processing">{overview.stale} 个额度待更新</Tag> : null}
                {stats?.expiring ? <Tag color="warning">{stats.expiring} 个 7 天内到期</Tag> : null}
                {invalidCount > 0 && <Tag color="error">{invalidCount} 个登录失效</Tag>}
                {networkCount > 0 && <Tag color="warning">{networkCount} 个网络待确认</Tag>}
                {stats?.disabled ? <Tag>{stats.disabled} 个已停用</Tag> : null}
            </div>

            {accounts.length ? (
                <div className="grid gap-2 rounded-md border border-cyan-300/40 bg-white/50 px-3 py-2 text-xs dark:border-cyan-800/60 dark:bg-black/20 sm:grid-cols-3">
                    <div>
                        <div className="opacity-55">可用账号剩余额度合计</div>
                        <div className="text-sm font-semibold">
                            {overview.tokenTotal != null ? formatTokenCount(overview.tokenTotal) : "还没读到额度"}
                            {overview.exhausted ? <span className="ml-1 text-xs font-normal opacity-60">（{overview.exhausted} 个周额度已满且未确认赠送余额，未计入）</span> : null}
                        </div>
                    </div>
                    <div>
                        <div className="opacity-55">本周限额平均已用</div>
                        <div className="text-sm font-semibold">
                            {overview.weeklyAvg != null ? formatPct(overview.weeklyAvg) : "未知"}
                        </div>
                    </div>
                    <div>
                        <div className="opacity-55">最近一个到期</div>
                        <div className="text-sm font-semibold">
                            {overview.nearestExpiry ? `${shortTime(overview.nearestExpiry / 1000)}（剩 ${Math.max(0, Math.ceil((overview.nearestExpiry - Date.now()) / 86_400_000))} 天）` : "无"}
                        </div>
                    </div>
                </div>
            ) : null}

            <p className="text-sm opacity-65">登录一次即可，会话存在本机、48 小时自动续期。多账号会自动轮转。</p>

            <div className="flex flex-wrap gap-2">
                <Input
                    aria-label="账号备注"
                    className="max-w-[200px]"
                    placeholder="备注（可不填）"
                    value={label}
                    onChange={(event) => setLabel(event.target.value)}
                />
                {!quickOpen && <Button type="primary" icon={<LogIn className="size-4" />} disabled={!!busy || polling} onClick={() => void startLogin()}>
                    登录 Muse 账号
                </Button>}
                <Button disabled={!!busy || polling} aria-expanded={quickOpen} onClick={() => { setQuickOpen(!quickOpen); setLoginText(""); }}>
                    {quickOpen ? "收起快捷登录" : "快捷登录"}
                </Button>
                {accounts.length ? (
                    <Button
                        title="逐个验证已启用账号的登录与额度，不生成作品" icon={<ShieldCheck className="size-3.5" />}
                        loading={busy === "test:all"}
                        disabled={Boolean(busy && busy !== "test:all") || polling}
                        onClick={() => void runTests()}
                    >
                        检查全部登录
                    </Button>
                ) : null}
                {accounts.length ? (
                    <Button
                        icon={<Gauge className="size-3.5" />}
                        loading={busy === "quota:all"}
                        disabled={Boolean(busy && busy !== "quota:all") || polling}
                        onClick={() => void readAllQuota()}
                    >
                        全部查额度
                    </Button>
                ) : null}
                <Button icon={<RefreshCw className="size-3.5" />} disabled={Boolean(busy)} onClick={() => void loadAccounts()}>
                    刷新
                </Button>
            </div>
            {quickOpen && <section className="space-y-3 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong>快捷登录</strong>
                    <span className="text-xs opacity-70">仅限本人或已获授权的账号</span>
                </div>
                {!polling && <textarea aria-label="快捷登录邮箱和收件网址" rows={2} autoComplete="off" spellCheck={false}
                    onPaste={event => event.stopPropagation()}
                    className="block w-full resize-y rounded-lg border border-current/20 bg-transparent p-2 text-sm focus:border-cyan-500 focus:outline-none"
                    placeholder="邮箱----验证码网址（也可以只填邮箱）"
                    value={loginText} readOnly={!!busy} onChange={event => setLoginText(event.target.value)} />}
                {loginText && login.error && <p role="alert" className="text-xs text-amber-500">{login.error}</p>}
                {login.email && <p className="select-text break-all text-sm">登录邮箱　{login.email}</p>}
                {repeated && <p className="text-xs text-amber-500">本次打开面板后已用此邮箱添加过账号，请核对下方列表，避免重复登录。</p>}
                {login.url && <p className="break-all text-sm">收件网站　{login.url.hostname}</p>}
                {polling && <p className="text-sm leading-6" role="status">
                    {login.url ? "在收件页复制最新验证码，" : "在邮箱里复制最新验证码，"}
                    回到 Muse 登录窗口，点验证码框并按 Ctrl + V 粘贴。
                </p>}
                <div className="flex flex-wrap items-center gap-2">
                    {!polling && <Button type="primary" disabled={!login.email || !!busy} onClick={() => void startLogin(login.email)}>
                        {login.url ? "同时打开 Muse 和收件页" : "自动填邮箱并请求验证码"}
                    </Button>}
                    {polling && login.url && <Button onClick={openInbox}>没看到收件页？点此打开</Button>}
                </div>
                {!polling && <p className="text-xs leading-5 opacity-70">{login.url && "请先核对收件网站域名。"}本机助手会在 Muse 官网填写邮箱并点击一次「继续」。验证码由本人复制到官网，画布不读取验证码。</p>}
            </section>}
            {polling && <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs">
                正在等待登录，完成后自动查询新账号额度。
                <button type="button" className="underline" onClick={() => {
                    loginRun.current++;
                    if (pollTimer.current) window.clearTimeout(pollTimer.current);
                    setPolling(false);
                    setLoginText("");
                    setMessage("已停止检查。若要取消登录，请关闭独立登录窗口。");
                }}>停止等待</button>
            </div>}
            {checkProgress ? <Alert showIcon type="info" title={checkProgress} /> : null}

            <p className="text-xs opacity-55">点了会弹出一个独立浏览器窗口，在里面登录 muse.ai；登录完账号自动出现在下面，窗口可以关掉。</p>

            {probeReason === "key-rejected" ? (
                <Alert
                    showIcon
                    type="error"
                    title={
                        "18610 上的 Muse2API 不认画布读到的密钥。" +
                        (probeTried?.length
                            ? `试过 ${probeTried.length} 个安装位置：${probeTried.map((item) => `${shortPath(item.home)}（${item.status}）`).join("、")}。`
                            : "") +
                        "最常见的原因是这台机器上装了两份 Muse2API——正在跑的那份和画布读到的那份不是同一个。关掉正在跑的那份，改用程序目录里的 muse2api（双击「启动 Muse.cmd」），再点「刷新」。"
                    }
                />
            ) : probeReason === "not-muse2api" ? (
                legacy.found && legacy.running ? (
                    <LegacyMuseCard
                        legacy={legacy}
                        busy={busy}
                        canStart={Boolean(env.venvReady || env.startableHome)}
                        message={message}
                        onTakeover={takeoverLegacy}
                        onStart={startService}
                        onRefresh={refreshProbe}
                    />
                ) : (
                    <Alert
                        showIcon
                        type="error"
                        title="18610 端口上跑的不是 Muse2API。点下面的「启动 Muse 服务」，画布会自动换一个空闲端口。"
                    />
                )
            ) : probeReason === "no-key" || !hasKey ? (
                <Alert
                    showIcon
                    type="warning"
                    title={
                        "读不到 Muse2API 的密钥（它的安装目录里没有 .env）。" +
                        (probeTried?.length
                            ? `检查过 ${probeTried.length} 个位置：${probeTried.map((item) => shortPath(item.home)).join("、")}。`
                            : "") +
                        "请确认 Muse2API 安装完整，或到它的目录里双击「启动 Muse.cmd」跑一次。"
                    }
                />
            ) : null}
            {/* 端口被占 / 密钥不对时也要给条出路，不能只报错（旧版卡片自带按钮，别重复） */}
            {probeReason === "key-rejected" || (probeReason === "not-muse2api" && !(legacy.found && legacy.running)) ? (
                <div className="flex flex-wrap gap-2">
                    <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={() => void refreshProbe()}>
                        重新检测
                    </Button>
                    {env.venvReady || env.startableHome ? (
                        <Button size="small" type="primary" loading={busy === "start"} onClick={() => void startService()}>
                            启动 Muse 服务
                        </Button>
                    ) : (
                        <Button size="small" type="primary" loading={busy === "setup"} onClick={() => void installChannel()}>
                            一键安装 Muse 通道
                        </Button>
                    )}
                </div>
            ) : null}
            {message && probeReason !== "key-rejected" && probeReason !== "not-muse2api" ? <Alert showIcon type="info" title={message} /> : null}

            {accounts.length ? (
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-black/5 p-1 dark:bg-black/25" role="group" aria-label="按视频额度筛选账号">
                        {tabs.map(([key, label]) => (
                            <button key={key} type="button" aria-pressed={activeGroup === key}
                                onClick={() => setAccountGroup(key)}
                                className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors ${activeGroup === key
                                    ? "bg-white font-medium text-blue-700 shadow-sm dark:bg-blue-500/20 dark:text-blue-300"
                                    : "opacity-75 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/5"}`}>
                                {label}
                                <span className="rounded-full bg-black/5 px-1.5 text-xs tabular-nums dark:bg-white/10">{lists[key].length}</span>
                            </button>
                        ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs opacity-80">
                        <span className="mr-auto">{tabs.find(([key]) => key === activeGroup)?.[2]}</span>
                        <MuseAccountRemoval key={base} accounts={sortedAccounts} active={active} checking={checking}
                            removeAccounts={removeAccounts}
                            onFinish={summary => { setMessage(summary); void loadAccounts(true); }} />
                        <span>排序</span>
                        <Select
                            size="small"
                            value={orderBy}
                            style={{ width: 128 }}
                            onChange={(value) => setOrderBy(value)}
                            options={[
                                { value: "quota", label: "剩余额度" },
                                { value: "expiry", label: "剩余有效期" },
                                { value: "recent", label: "最近使用" },
                            ]}
                        />
                    </div>
                    {!lists[activeGroup].length && <p className="py-5 text-center text-sm opacity-60">此分区暂无账号</p>}
                    {lists[activeGroup].map((account) => {
                        const limit = videoLimitReason(account);
                        const weeklyExhausted = isWeeklyQuotaExhausted(account.quota);
                        const freshness = getQuotaFreshness(account.quota);
                        const noteKind = classifyAccountNote(account.note, account.status);
                        const result = account.id ? testResults[account.id] : undefined;
                        const deleting = deletingId === account.id;
                        const cannotDelete = !account.id || active.has(account.id) || checking.has(account.id) || !!deletingId;
                        const capabilitySummary = Object.entries(account.videoCapabilities || {})
                            .filter(([, value]) => Number(value?.success || 0) > Number(value?.failure || 0))
                            .sort(([a], [b]) => Number(a) - Number(b))
                            .map(([seconds, value]) => `${seconds}秒×${Number(value?.success || 0)}`)
                            .join(" · ");
                        return (
                        <div key={account.id} className="space-y-2 rounded-md border border-cyan-300/40 bg-white/60 p-3 text-sm dark:border-cyan-800/60 dark:bg-black/20">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="min-w-0 truncate font-medium">{account.label || account.id?.slice(0, 8)}</span>
                                {limit && <Tag color="warning">{limit}</Tag>}
                                {videoTimeoutsToday(account) > 0 && <Tag color="warning">今日超时 {videoTimeoutsToday(account)} 次</Tag>}
                                {account.enabled !== false && /工作区暂未分配|未返回 assigned/.test(account.note || "") ? <Tag color="warning">工作区未就绪</Tag> : account.ready && limit ? null : account.ready && weeklyExhausted ? (
                                    hasMuseExtraQuota(account.quota) ? <Tag color="success">周额度已满 · 赠送有余额</Tag> : <Tag color="warning">周额度已满 · 请核对赠送余额</Tag>
                                ) : (
                                    isMuseLoginInvalid(account) ? <Tag color="error">登录失效</Tag>
                                    : hasMuseNetworkIssue(account) && !account.ready ? <Tag color="warning">网络待确认</Tag>
                                    : <StatusTag status={account.status} />
                                )}
                                {account.enabled === false ? <Tag>已停用</Tag> : null}
                                {freshness.resetPassed ? <Tag color="processing">已过重置日</Tag> : null}
                                {freshness.stale && !freshness.missing ? <Tag color="warning">额度待刷新</Tag> : null}
                                {account.quota?.plan ? <Tag>{account.quota.plan}</Tag> : null}
                                {account.useCount ? <span className="text-xs opacity-55">累计调用 {account.useCount} 次</span> : null}
                                <span className="ml-auto text-xs opacity-45">ID {account.id?.slice(0, 8)}</span>
                            </div>

                            {account.videoDays?.length ? (
                                <details className="text-xs">
                                    <summary className="cursor-pointer">
                                        {account.videoHistoryOnly ? "今日视频成功（任务记录）" : "今日视频成功"} <strong>{account.videoDays[0].success}</strong> 条 · {account.videoDays[0].firstLimit
                                            ? <span className="text-amber-500">首次限额 {account.videoDays[0].firstLimit}（当时成功 {account.videoDays[0].atLimit} 条）</span>
                                            : "未记录到今日限额"} · 查看记录
                                    </summary>
                                    <div className="mt-2 space-y-1 rounded-md border p-2">
                                        {account.videoDays.map(row=><div key={row.day}>{row.day}　成功 {row.success} 条　{row.timeouts ? `超时 ${row.timeouts} 次　` : ""}{row.firstLimit ? "首次限额 "+row.firstLimit+" · 当时成功 "+row.atLimit+" 条" : "未记录限额"}</div>)}
                                        <p className="opacity-70">按本机日期，保留最近 7 个有记录的日期（含今天）。{account.videoHistoryOnly ? "按最近 1000 条本机任务估算，已删除或未记录的任务不计入。" : "统计本机 Muse 返回的视频，含测试和候选，不含官网操作。"}首次限额时的条数不代表官方上限。</p>
                                    </div>
                                </details>
                            ) : <div className="text-xs opacity-60">暂无视频统计，请确认 Muse 服务已更新并重启。</div>}

                            <div className="flex flex-wrap gap-1.5">
                                {account.quota?.weeklyUsedPct != null ? (
                                    <span className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs">
                                        <span className="opacity-70">周限额已用</span>
                                        <span className="font-medium">{formatPct(account.quota.weeklyUsedPct)}</span>
                                        {account.quota.weeklyReset ? <span className="opacity-45">· {account.quota.weeklyReset} 重置</span> : null}
                                    </span>
                                ) : null}
                                {account.quota?.extraLeft ? (
                                    <span className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs">
                                        <span className="opacity-70">额外额度</span>
                                        <span className="font-medium">{account.quota.extraLeft.replace(/^剩余\s*/, "")}</span>
                                        {account.quota.extraUsedPct != null ? <span className="opacity-60">· 已用 {formatPct(account.quota.extraUsedPct)}</span> : null}
                                        {account.quota.extraExpires ? <span className="opacity-45">· {/^never$/i.test(account.quota.extraExpires) ? "从不过期" : account.quota.extraExpires}</span> : null}
                                    </span>
                                ) : null}
                                {!account.quota ? <span className="text-xs opacity-55">额度还没读过，点下面「查额度」</span> : null}
                            </div>

                            <div className="grid gap-x-4 gap-y-1 text-xs opacity-60 sm:grid-cols-2">
                                <span>{expiryText(account)}</span>
                                <span>登录于 {shortTime(account.createdAt)}</span>
                                <span>最近使用 {relativeTime(account.lastUsed)}</span>
                                <span>自动保活 {relativeTime(account.lastKeepalive)}</span>
                                <span>
                                    Cookie {account.cookieCount ?? "?"} 条
                                    {account.essentialOk === false ? "（关键项缺失）" : account.essentialOk ? "（关键项齐全）" : ""}
                                </span>
                                <span>最近同步 {relativeTime(account.syncedAt ?? account.quota?.checkedAt)}</span>
                                <span>{capabilitySummary ? `视频能力 ${capabilitySummary}` : "视频能力 等待实测"}</span>
                                <span className="truncate" title={account.proxyServer || ""}>
                                    {account.proxyServer ? `代理 ${account.proxyServer}` : "直连（未设代理）"}
                                </span>
                                <span>账号状态 {account.enabled === false ? "已停用" : "启用中"}</span>
                            </div>

                            {noteKind === "error" ? (
                                <div className="rounded-md border border-amber-300/50 bg-amber-50/40 px-2 py-1 text-xs text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/20 dark:text-amber-300">
                                    {museAccountNote(account)}
                                </div>
                            ) : noteKind === "ok" ? (
                                <div className="rounded-md border border-emerald-400/30 bg-emerald-50/40 px-2 py-1 text-xs text-emerald-700 dark:border-emerald-800/50 dark:bg-emerald-950/20 dark:text-emerald-300">
                                    检测正常：{account.note}
                                </div>
                            ) : noteKind === "info" ? (
                                <div className="rounded-md border border-stone-300/40 bg-stone-50/40 px-2 py-1 text-xs opacity-75 dark:border-white/10 dark:bg-white/5">
                                    {museAccountNote(account)}
                                </div>
                            ) : null}

                            {jobs.filter(j=>j.id===account.id).map(j=><div key={j.kind} className="text-xs break-words">
                                {j.kind === "image" ? "图片" : "视频"}实测 · {j.status === "done" && j.filename
                                    ? <a target="_blank" rel="noreferrer" className="underline" href={"/muse2api/v1/media/" + encodeURIComponent(j.filename)} style={j.kind==="video" && j.actual_seconds && j.actual_seconds+0.1 < (j.duration??5) ? {color:"#e79a27"} : undefined}>{j.kind==="video" ? "请求 "+(j.duration??5)+" 秒 · "+(j.actual_seconds ? "实际 "+Number(j.actual_seconds.toFixed(2))+" 秒" : "时长未知") : "成功"}，查看作品</a>
                                    : j.status === "failed" ? <span className="text-red-500">{j.error || "生成失败"}</span> : j.status === "running" ? (j.stage || "生成中…") : "排队中"}
                                {j.total_elapsed != null ? <span className="ml-2 opacity-70">总计 {formatDuration(j.total_elapsed)} · 排队 {formatDuration(j.queue_elapsed || 0)} · 生成 {formatDuration(j.elapsed || 0)}</span> : null}
                            </div>)}
                            {result && testingId !== account.id ? (
                                <div role="status" className={result.ok ? "text-xs text-emerald-600 dark:text-emerald-400" : "text-xs text-red-500"}>
                                    上次手动测试 · {result.text}
                                </div>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    size="small"
                                    icon={<ShieldCheck className="size-3.5" />}
                                    loading={testingId === account.id}
                                    disabled={!account.id || deleting || Boolean(busy) || polling}
                                    onClick={() => void runTests(account)}
                                >
                                    {testingId === account.id ? "测试中" : "检查登录"}
                                </Button>
                                <Button size="small" loading={openingAccount===account.id} disabled={!account.id || deleting || Boolean(openingAccount)}
                                    onClick={()=>void openMuseAccount(account.id!)}>打开 Muse</Button>
                                {mediaButton(account)}
                                <Button
                                    size="small"
                                    icon={<Gauge className="size-3.5" />}
                                    loading={busy === `quota:${account.id}`}
                                    disabled={deleting || Boolean(busy) || polling}
                                    onClick={() => void readQuota(account)}
                                >
                                    查额度
                                </Button>
                                <Button
                                    size="small"
                                    icon={account.enabled === false ? <PlayCircle className="size-3.5" /> : <PauseCircle className="size-3.5" />}
                                    loading={busy === `toggle:${account.id}`}
                                    disabled={deleting || Boolean(busy) || polling}
                                    onClick={() => void toggleAccount(account)}
                                >
                                    {account.enabled === false ? "启用" : "停用"}
                                </Button>
                                <Popconfirm
                                    title={`确定删除 ${deleteTarget?.label || account.label || account.id?.slice(0, 8)}？`}
                                    disabled={cannotDelete}
                                    onOpenChange={open => setDeleteTarget(open ? account : null)}
                                    description="只移除本机保存的会话，不影响 Muse 原账号。"
                                    okText="删除"
                                    cancelText="取消"
                                    onConfirm={() => {
                                        if (deleteTarget && deleteTarget.id === account.id) void deleteAccount(deleteTarget);
                                    }}
                                >
                                    <Button
                                        size="small"
                                        danger
                                        icon={<Trash2 className="size-3.5" />}
                                        loading={deletingId === account.id}
                                        disabled={cannotDelete}
                                        title={cannotDelete ? "账号有任务或操作正在进行，暂时不能删除" : "移除本机登录记录"}
                                    >
                                        删除
                                    </Button>
                                </Popconfirm>
                                {deleting && <Button size="small" onClick={() => singleCheck.current?.abort()}
                                    title="停止核对，已提交的删除无法撤回">停止核对</Button>}
                                {account.quota?.checkedAt ? (
                                    <span className="text-xs opacity-50">
                                        额度更新于 {timeText(account.quota.checkedAt)}
                                        {freshness.resetPassed ? (
                                            <span className="ml-1 text-amber-500">（已过重置日，点检测更新）</span>
                                        ) : freshness.stale ? (
                                            <span className="ml-1 text-amber-500/80">（较旧）</span>
                                        ) : null}
                                    </span>
                                ) : null}
                            </div>
                        </div>
                        );
                    })}
                </div>
            ) : (
                <p className="text-xs opacity-55">还没有账号。点上面「登录 Muse 账号」登录一次即可。</p>
            )}

            <p className="text-xs opacity-55">
                {accounts.some((account) => account.ready)
                    ? "已接入画布：出图/出视频时在模型下拉里选 Muse 的 muse-image 或 muse-video 即可。"
                    : "登录成功后会自动接入画布，模型下拉里会出现 muse-image / muse-video。密钥由本机自动读取，不用填。"}
            </p>
        </div>
    );
}

function LegacyMuseCard({
    legacy,
    busy,
    canStart,
    message,
    onTakeover,
    onStart,
    onRefresh,
}: {
    legacy: LegacyInfo;
    busy: string;
    canStart: boolean;
    message: string;
    onTakeover: () => Promise<void>;
    onStart: () => Promise<void>;
    onRefresh: () => Promise<Probe | null>;
}) {
    const ports = (legacy.ports?.length ? legacy.ports : [18610, 18611]).slice(0, 2).join(" / ");
    const autostart = legacy.autostart?.length || 0;
    return (
        <div className="space-y-2 rounded-lg border border-red-300/70 bg-red-50/50 p-4 dark:border-red-900/70 dark:bg-red-950/20">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">旧版 Muse Canvas 在抢端口</span>
                <Tag color="error">和新版通道冲突</Tag>
            </div>
            <p className="text-sm opacity-75">
                这台机器装过老版本的安装包，里面带的是 Muse Canvas。它占着 {ports}，新版 Muse 通道起不来；画布连过去又被它的旧接口挡住，所以两边都用不了。
            </p>
            <p className="text-xs opacity-60">
                点下面的按钮：停掉它的后台进程、关掉开机自启，再把新版通道接回 18610。不卸载、不删它的目录和账号数据；想用回旧版随时可以自己打开。
            </p>
            <div className="flex flex-wrap gap-2">
                <Button danger type="primary" loading={busy === "legacy"} onClick={() => void onTakeover()}>
                    停掉旧版，启用新通道
                </Button>
                {canStart ? (
                    <Button loading={busy === "start"} onClick={() => void onStart()}>
                        只换端口启动
                    </Button>
                ) : null}
                <Button icon={<RefreshCw className="size-3.5" />} onClick={() => void onRefresh()}>
                    重新检测
                </Button>
            </div>
            {autostart ? <p className="text-xs opacity-60">检测到 {autostart} 个旧版开机自启，会一并关掉（原值已备份，可恢复）。</p> : null}
            {message ? <Alert showIcon type="info" title={message} /> : null}
        </div>
    );
}

function StatusTag({ status }: { status?: string }) {
    const map: Record<string, { color: string; text: string }> = {
        ok: { color: "success", text: "可用" },
        expired: { color: "error", text: "已过期" },
        error: { color: "error", text: "会话异常" },
        disabled: { color: "default", text: "已停用" },
        unknown: { color: "warning", text: "待验证" },
    };
    const item = map[status || "unknown"] || map.unknown;
    return <Tag color={item.color}>{item.text}</Tag>;
}

function formatPct(value: number) {
    const rounded = Math.round(value * 10) / 10;
    return `${rounded}%`;
}

function formatDuration(value: number) {
    if (!Number.isFinite(value)) return "—";
    if (value < 60) return `${value.toFixed(value < 10 ? 1 : 0)}秒`;
    return `${Math.floor(value / 60)}分${String(Math.round(value % 60)).padStart(2, "0")}秒`;
}

/** 词元数 → 「9.4 亿」这种最省地方的写法。 */
function formatTokenCount(value: number) {
    if (value >= 1e8) return `${(value / 1e8).toFixed(1)} 亿`;
    if (value >= 1e4) return `${(value / 1e4).toFixed(1)} 万`;
    return String(Math.round(value));
}

function shortTime(seconds?: number | null) {
    if (!seconds) return "未知";
    const date = new Date(seconds * 1000);
    if (Number.isNaN(date.getTime())) return "未知";
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 「最近使用 / 保活」这类时间看相对值更有用：3 分钟前比 11月29日 19:04 直观。 */
function relativeTime(seconds?: number | null) {
    if (!seconds) return "从未";
    const diff = Date.now() - seconds * 1000;
    if (!Number.isFinite(diff)) return "从未";
    if (diff < 0) return shortTime(seconds);
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    const days = Math.floor(diff / 86_400_000);
    return days < 30 ? `${days} 天前` : shortTime(seconds);
}

function timeText(seconds: number) {
    const date = new Date(seconds * 1000);
    return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function expiryText(account: Account) {
    if (!account.expiresAt) return "有效期未知";
    const date = new Date(account.expiresAt * 1000);
    const days = Math.ceil((account.expiresAt * 1000 - Date.now()) / 86400000);
    const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    if (days <= 0) return `已于 ${stamp} 过期`;
    return `有效期至 ${stamp}（剩 ${days} 天${account.expiresEstimated ? "，估算" : ""}）`;
}
