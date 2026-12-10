import { Alert, Button, Input, Select, Tag } from "antd";
import { Gauge, LogIn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { syncMuse2apiChannel } from "@/services/muse2api-sync";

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
type Account = {
    id?: string;
    label?: string;
    status?: string;
    ready?: boolean;
    enabled?: boolean;
    expiresAt?: number | null;
    expiresEstimated?: boolean;
    useCount?: number;
    lastUsed?: number | null;
    note?: string;
    createdAt?: number | null;
    lastKeepalive?: number | null;
    syncedAt?: number | null;
    cookieCount?: number | null;
    essentialOk?: boolean | null;
    proxyServer?: string;
    quota?: Quota | null;
};
type Stats = { total?: number; ready?: number; expired?: number; error?: number; disabled?: number; healthy?: number; expiring?: number };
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
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [stats, setStats] = useState<Stats | null>(null);
    // 账号卡片排序：默认按「剩余额度多的排前面」，也可以按剩余有效期、最近使用排
    const [orderBy, setOrderBy] = useState<"quota" | "expiry" | "recent">("quota");
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState("");
    const [label, setLabel] = useState("");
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
            if (pollTimer.current) window.clearTimeout(pollTimer.current);
        };
    }, [refreshProbe]);

    const loadAccounts = useCallback(async (silent = false) => {
        try {
            const response = await fetch(`/muse2api/accounts?base=${encodeURIComponent(base)}`, { cache: "no-store" });
            const data = (await response.json()) as { accounts?: Account[]; stats?: Stats; error?: string; detail?: string };
            if (data?.error || data?.detail) {
                setMessage(String(data.error || data.detail));
                return [];
            }
            const list = data.accounts || [];
            setAccounts(list);
            setStats(data.stats || null);
            if (!silent) setMessage("");
            setHasKey(true);
            // 有可用账号就把 Muse 渠道接进模型下拉，不然用户选模型时看不到 Muse
            if (list.some((account) => account.ready)) void syncMuse2apiChannel();
            return list;
        } catch (error) {
            setMessage(`读取账号失败：${error instanceof Error ? error.message : String(error)}`);
            return [];
        }
    }, [base]);

    useEffect(() => {
        if (available) void loadAccounts();
    }, [available, loadAccounts]);

    // 后台正在装（升级后第一次启动就是这种状态）：每 4 秒看一眼，装完自动显示账号区
    useEffect(() => {
        if (!env.setupRunning) return;
        const timer = window.setInterval(() => void refreshProbe(), 4000);
        return () => window.clearInterval(timer);
    }, [env.setupRunning, refreshProbe]);

    const startLogin = async () => {
        setBusy("login");
        setMessage("");
        try {
            const params = new URLSearchParams({ base });
            if (label.trim()) params.set("label", label.trim());
            const response = await fetch(`/muse2api/login?${params.toString()}`, { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
            setMessage(data.ok ? data.message || "已打开登录窗口" : data.error || "启动失败");
            if (!data.ok) return;
            // 登录要人操作，轮询把新账号接出来；账号数变多就停，最多等 5 分钟
            // （不能只看「有没有账号」——已经有一个账号的机器会立刻停）
            const before = accounts.length;
            let attempts = 0;
            setPolling(true);
            const poll = async () => {
                attempts += 1;
                const list = await loadAccounts(true);
                if (list.length > before) {
                    setPolling(false);
                    return;
                }
                if (attempts < 60) pollTimer.current = window.setTimeout(() => void poll(), 5000);
                else setPolling(false);
            };
            pollTimer.current = window.setTimeout(() => void poll(), 8000);
        } catch (error) {
            setMessage(`启动登录窗口失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    const readQuota = async (account: Account) => {
        if (!account.id) return;
        setBusy(`quota:${account.id}`);
        setMessage("");
        try {
            const params = new URLSearchParams({ base, id: account.id });
            const response = await fetch(`/muse2api/quota?${params.toString()}`, { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; quota?: Quota; error?: string };
            if (!data.ok || !data.quota) {
                setMessage(data.error || "没读到额度，请稍后再试。");
                return;
            }
            setAccounts((current) => current.map((item) => (item.id === account.id ? { ...item, quota: data.quota } : item)));
            setMessage("额度已更新。");
        } catch (error) {
            setMessage(`读额度失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    const readAllQuota = async () => {
        const targets = accounts.filter((account) => account.id && account.ready);
        if (!targets.length) {
            setMessage("没有可用账号，先登录。");
            return;
        }
        setBusy("quota:all");
        setMessage("");
        let done = 0;
        for (const account of targets) {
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
        setMessage(done ? `已刷新 ${done} 个账号的额度。` : "没读到额度，请稍后再试。");
        setBusy("");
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

    // 总览：把每个账号的关键数字汇总成一行，省得逐个卡片心算。
    // extraLeft 是「剩余 8.9 亿个词元」这种中文串，只能按单位粗略折算成词元数。
    // 周限额已用满的账号不算进「剩余可用额度」——它有额外额度也轮不到它先上，
    // 算进去会让总数虚高，用户以为还有一大坨。
    const overview = useMemo(() => {
        const readyList = accounts.filter((item) => item.ready);
        let tokenTotal = 0;
        let tokenKnown = 0;
        let weeklySum = 0;
        let weeklyKnown = 0;
        let exhausted = 0;
        let nearestExpiry: number | null = null;
        for (const item of readyList) {
            const weekly = item.quota?.weeklyUsedPct;
            if (typeof weekly === "number") {
                weeklySum += weekly;
                weeklyKnown += 1;
                if (weekly >= 100) exhausted += 1;
            }
            // 周限额满的账号不计入剩余额度合计
            if (!(typeof weekly === "number" && weekly >= 100)) {
                const tokens = parseTokenCount(item.quota?.extraLeft);
                if (tokens != null) {
                    tokenTotal += tokens;
                    tokenKnown += 1;
                }
            }
            if (item.expiresAt) {
                const ms = item.expiresAt * 1000;
                if (ms > Date.now() && (nearestExpiry == null || ms < nearestExpiry)) nearestExpiry = ms;
            }
        }
        return {
            ready: readyList.length,
            tokenTotal: tokenKnown ? tokenTotal : null,
            weeklyAvg: weeklyKnown ? weeklySum / weeklyKnown : null,
            exhausted,
            nearestExpiry,
        };
    }, [accounts]);

    // 排序：可用账号优先，其次按选定的维度。没读过额度的排最后，不占前排视线。
    const sortedAccounts = useMemo(() => {
        const value = (item: Account) => {
            if (orderBy === "expiry") return item.expiresAt || 0;
            if (orderBy === "recent") return item.lastUsed || 0;
            const tokens = parseTokenCount(item.quota?.extraLeft);
            return tokens ?? -1;
        };
        return [...accounts].sort((a, b) => {
            if (a.ready !== b.ready) return a.ready ? -1 : 1;
            return value(b) - value(a);
        });
    }, [accounts, orderBy]);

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
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Muse 账号</span>
                <Tag color={stats?.ready ? "success" : accounts.length ? "warning" : "default"}>
                    {accounts.length ? `${accounts.length} 个账号` : "还没有账号"}
                </Tag>
                {stats?.ready != null && accounts.length ? <Tag>{stats.ready} 个可用</Tag> : null}
                {stats?.expiring ? <Tag color="warning">{stats.expiring} 个 7 天内到期</Tag> : null}
                {stats?.error ? <Tag color="error">{stats.error} 个会话异常</Tag> : null}
                {stats?.expired ? <Tag color="error">{stats.expired} 个已过期</Tag> : null}
                {stats?.disabled ? <Tag>{stats.disabled} 个已停用</Tag> : null}
            </div>

            {accounts.length ? (
                <div className="grid gap-2 rounded-md border border-cyan-300/40 bg-white/50 px-3 py-2 text-xs dark:border-cyan-800/60 dark:bg-black/20 sm:grid-cols-3">
                    <div>
                        <div className="opacity-55">可用账号剩余额度合计</div>
                        <div className="text-sm font-semibold">
                            {overview.tokenTotal != null ? formatTokenCount(overview.tokenTotal) : "还没读到额度"}
                            {overview.exhausted ? <span className="ml-1 text-xs font-normal opacity-60">（{overview.exhausted} 个周限额已满，未计入）</span> : null}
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
                <Button type="primary" icon={<LogIn className="size-4" />} loading={busy === "login"} onClick={() => void startLogin()}>
                    登录 Muse 账号
                </Button>
                <Button icon={<RefreshCw className="size-3.5" />} onClick={() => void loadAccounts()}>
                    刷新
                </Button>
                {accounts.length ? (
                    <Button loading={busy === "quota:all"} disabled={polling} onClick={() => void readAllQuota()}>
                        全部查额度
                    </Button>
                ) : null}
            </div>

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
                    <div className="flex items-center gap-2 text-xs opacity-70">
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
                        <span className="opacity-60">可用账号始终排前面</span>
                    </div>
                    {sortedAccounts.map((account) => (
                        <div key={account.id} className="space-y-2 rounded-md border border-cyan-300/40 bg-white/60 p-3 text-sm dark:border-cyan-800/60 dark:bg-black/20">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="min-w-0 truncate font-medium">{account.label || account.id?.slice(0, 8)}</span>
                                <StatusTag status={account.status} />
                                {account.enabled === false ? <Tag>已停用</Tag> : null}
                                {account.quota?.weeklyUsedPct != null && account.quota.weeklyUsedPct >= 100 ? (
                                    <Tag color="warning">周限额已满</Tag>
                                ) : null}
                                {account.quota?.plan ? <Tag>{account.quota.plan}</Tag> : null}
                                {account.useCount ? <span className="text-xs opacity-55">已用 {account.useCount} 次</span> : null}
                                <span className="ml-auto text-xs opacity-45">ID {account.id?.slice(0, 8)}</span>
                            </div>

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
                                        {account.quota.extraExpires ? <span className="opacity-45">· {account.quota.extraExpires}</span> : null}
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
                                <span className="truncate" title={account.proxyServer || ""}>
                                    {account.proxyServer ? `代理 ${account.proxyServer}` : "直连（未设代理）"}
                                </span>
                                <span>账号状态 {account.enabled === false ? "已停用" : "启用中"}</span>
                            </div>

                            {account.note ? (
                                <div className="rounded-md border border-amber-300/50 bg-amber-50/40 px-2 py-1 text-xs text-amber-700 dark:border-amber-800/60 dark:bg-amber-950/20 dark:text-amber-300">
                                    最近一次异常：{account.note}
                                </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    size="small"
                                    icon={<Gauge className="size-3.5" />}
                                    loading={busy === `quota:${account.id}`}
                                    disabled={busy === "quota:all" || polling}
                                    onClick={() => void readQuota(account)}
                                >
                                    查额度
                                </Button>
                                {account.quota?.checkedAt ? <span className="text-xs opacity-45">额度更新于 {timeText(account.quota.checkedAt)}</span> : null}
                            </div>
                        </div>
                    ))}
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

/**
 * 「剩余 8.9 亿个词元」这种中文串 → 词元数。
 * 只做量级估算：8.9 亿 = 8.9e8。用于汇总和排序，不用于精确计算。
 */
function parseTokenCount(text?: string | null) {
    if (!text) return null;
    const match = /([\d.]+)\s*(亿|万|千|billion|million|thousand|b|m|k)?/i.exec(text);
    if (!match) return null;
    const base = Number(match[1]);
    if (!Number.isFinite(base)) return null;
    const unit = (match[2] || "").toLowerCase();
    const scale: Record<string, number> = {
        亿: 1e8,
        万: 1e4,
        千: 1e3,
        billion: 1e9, b: 1e9,
        million: 1e6, m: 1e6,
        thousand: 1e3, k: 1e3,
    };
    return base * (scale[unit] ?? 1);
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
