import { Alert, Button, Input, Tag } from "antd";
import { Gauge, LogIn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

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
type Account = { id?: string; label?: string; status?: string; ready?: boolean; expiresAt?: number | null; expiresEstimated?: boolean; useCount?: number; quota?: Quota | null };
type Stats = { total?: number; ready?: number; expired?: number; error?: number };
type Probe = {
    available?: boolean;
    base?: string;
    home?: string | null;
    hasKey?: boolean;
    keyOk?: boolean;
    reason?: string;
    tried?: Array<{ home: string; keyHead: string; status: string }>;
};

/** 诊断信息只显示路径末两段，够认出来又不至于把面板撑爆。 */
function shortPath(value: string) {
    const parts = value.split(/[\\/]/).filter(Boolean);
    return parts.slice(-2).join("\\");
}

export function ConfigMuse2api() {
    const [available, setAvailable] = useState(false);
    const [base, setBase] = useState("http://127.0.0.1:18610");
    const [hasKey, setHasKey] = useState(true);
    // 探测结论：no-key / key-rejected / not-muse2api / offline，用来给出不同的引导
    const [probeReason, setProbeReason] = useState("");
    // 探测时试过哪些安装目录、各自什么结果——两台机器各装一份时全靠它认
    const [probeTried, setProbeTried] = useState<Probe["tried"]>([]);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [stats, setStats] = useState<Stats | null>(null);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState("");
    const [label, setLabel] = useState("");
    // 登录窗口开着的时候别去抢浏览器读额度，两件事会打架
    const [polling, setPolling] = useState(false);
    const pollTimer = useRef<number | null>(null);
    // 额度要真的开一次 muse.ai 面板，慢；只在进面板时补一次，之后交给「查额度」
    const autoQuota = useRef(false);

    useEffect(() => {
        let alive = true;
        void (async () => {
            try {
                const response = await fetch("/muse2api/probe", { cache: "no-store" });
                const data = (await response.json()) as Probe;
                if (!alive) return;
                setAvailable(Boolean(data?.available));
                if (data?.base) setBase(data.base);
                setHasKey(Boolean(data?.hasKey));
                setProbeReason(String(data?.reason || ""));
                setProbeTried(data?.tried || []);
            } catch {
                if (alive) setAvailable(false);
            }
        })();
        return () => {
            alive = false;
            if (pollTimer.current) window.clearTimeout(pollTimer.current);
        };
    }, []);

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

    if (!available) return null;

    return (
        <div className="space-y-3 rounded-lg border border-cyan-300/60 bg-cyan-50/50 p-4 dark:border-cyan-800 dark:bg-cyan-950/20">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Muse 账号</span>
                <Tag color={stats?.ready ? "success" : accounts.length ? "warning" : "default"}>
                    {accounts.length ? `${accounts.length} 个账号` : "还没有账号"}
                </Tag>
                {stats?.ready != null && accounts.length ? <Tag>{stats.ready} 个可用</Tag> : null}
                {stats?.expired ? <Tag color="error">{stats.expired} 个已过期</Tag> : null}
            </div>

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
                <Alert
                    showIcon
                    type="error"
                    title="18610 端口上跑的不是 Muse2API（很可能是旧的 MuseCanvas）。请关掉它，改用 Muse2API；两者默认都占 18610，不能同时开。"
                />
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
            {message && probeReason !== "key-rejected" ? <Alert showIcon type="info" title={message} /> : null}

            {accounts.length ? (
                <div className="space-y-2">
                    {accounts.map((account) => (
                        <div key={account.id} className="rounded-md border border-cyan-300/40 bg-white/60 p-3 text-sm dark:border-cyan-800/60 dark:bg-black/20">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="min-w-0 truncate font-medium">{account.label || account.id?.slice(0, 8)}</span>
                                <StatusTag status={account.status} />
                                {account.useCount ? <span className="text-xs opacity-55">已用 {account.useCount} 次</span> : null}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs opacity-70">
                                <span>{expiryText(account)}</span>
                                {account.quota?.plan ? <span>{account.quota.plan}</span> : null}
                                {account.quota?.weeklyUsedPct != null ? (
                                    <span>
                                        本周已用 {formatPct(account.quota.weeklyUsedPct)}
                                        {account.quota.weeklyReset ? `（${account.quota.weeklyReset} 重置）` : ""}
                                    </span>
                                ) : null}
                                {account.quota?.extraLeft ? <span>{account.quota.extraLeft}</span> : null}
                                {!account.quota ? <span className="opacity-70">额度未读取</span> : null}
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                <Button
                                    size="small"
                                    icon={<Gauge className="size-3.5" />}
                                    loading={busy === `quota:${account.id}`}
                                    onClick={() => void readQuota(account)}
                                >
                                    查额度
                                </Button>
                                {account.quota?.checkedAt ? <span className="text-xs opacity-50">更新于 {timeText(account.quota.checkedAt)}</span> : null}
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
