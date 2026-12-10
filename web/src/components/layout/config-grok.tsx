import { Alert, Button, Tag } from "antd";
import { ExternalLink, LogIn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { syncGrokChannel } from "@/services/grok-sync";

/**
 * Grok 账号区。
 *
 * 和 Flow 同一套：用你自己的 Grok 账号登录网页，本地服务转成接口。
 * 图片/视频要付费账号（SuperGrok）；免费号只有 console 聊天额度，这里不展示那些模型。
 */

type Quota = { key?: string; label?: string; kind?: string; remaining?: number; total?: number; windowSeconds?: number };
type Account = {
    masked?: string;
    pool?: string;
    poolLabel?: string;
    status?: string;
    quotas?: Quota[];
    imageRemaining?: number;
    chatRemaining?: number;
    useCount?: number;
    failCount?: number;
    lastUsedAt?: number | null;
    lastFailReason?: string | null;
    tags?: string[];
    canImagine?: boolean;
    canVideo?: boolean;
};
type Status = {
    installed?: boolean;
    python?: boolean;
    running?: boolean;
    installing?: boolean;
    setupLog?: string[];
    port?: number;
    accounts?: Account[];
    entitlement?: { image?: boolean; imagePro?: boolean; video?: boolean };
    egress?: { mode?: string; proxy?: string };
};

/** 额度窗口 → 人话。 */
function windowText(seconds?: number) {
    if (!seconds || seconds <= 0) return "";
    if (seconds <= 3600) return "每小时";
    if (seconds <= 86400) return "每天";
    if (seconds <= 604800) return "每周";
    return `每 ${Math.round(seconds / 86400)} 天`;
}

function timeText(value?: number | null) {
    if (!value) return "从未";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "从未";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function ConfigGrok() {
    const [status, setStatus] = useState<Status>({});
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [busy, setBusy] = useState("");
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [net, setNet] = useState<{ direct?: { ok: boolean; status: string; ms: number } } | null>(null);

    const load = useCallback(async () => {
        try {
            const response = await fetch("/grok/status", { cache: "no-store", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as Status;
            setStatus(data);
            setLoaded(true);
            setLoadError("");
            if (data.running && data.accounts?.length) void syncGrokChannel();
        } catch {
            setLoadError("读不到本地服务的状态，刷新一下；一直这样就是画布服务异常。");
        }
    }, []);

    useEffect(() => {
        void load();
        const timer = window.setInterval(() => void load(), 8000);
        return () => window.clearInterval(timer);
    }, [load]);

    const run = async (action: "install" | "start" | "login" | "import") => {
        setBusy(action);
        setError("");
        setMessage("");
        try {
            const response = await fetch(`/grok/${action}`, { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as { ok?: boolean; message?: string; added?: number; error?: { message?: string } };
            if (!response.ok || data.ok === false) throw new Error(data.error?.message || data.message || "操作失败");
            if (action === "import") {
                setMessage(data.added ? `已导入 ${data.added} 个账号` : "已导入账号");
                void syncGrokChannel();
            } else if (action === "login") {
                setMessage("已打开登录窗口：登录 X / Grok 后回来点「我已登录，导入账号」。");
            } else {
                setMessage(data.message || "完成");
            }
            await load();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "操作失败");
        } finally {
            setBusy("");
        }
    };

    const netcheck = async () => {
        setBusy("netcheck");
        setNet(null);
        try {
            const response = await fetch("/grok/netcheck", { cache: "no-store", headers: { "X-Canvas-Local": "1" } });
            setNet((await response.json()) as typeof net);
        } catch {
            setError("网络自检没跑起来，刷新一下");
        } finally {
            setBusy("");
        }
    };

    const refreshQuota = async () => {
        setBusy("refresh-quota");
        setError("");
        setMessage("");
        try {
            const response = await fetch("/grok/accounts/refresh", { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as { ok?: boolean; refreshed?: number; error?: { message?: string } };
            if (!response.ok || data.ok === false) throw new Error(data.error?.message || "刷新失败");
            setMessage(`额度已刷新（${data.refreshed ?? 0} 个账号）`);
            await load();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "刷新失败");
        } finally {
            setBusy("");
        }
    };

    const accounts = status.accounts || [];
    const ready = Boolean(status.running && accounts.length);

    return (
        <section className="space-y-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Grok</span>
                {ready ? <Tag color="success">已连接</Tag> : status.running ? <Tag color="warning">未登录</Tag> : <Tag>未启动</Tag>}
                {status.running ? <span className="text-xs opacity-55">127.0.0.1:{status.port}</span> : null}
                {status.running && status.egress ? (
                    <span className="text-xs opacity-55">
                        出口{" "}
                        {status.egress.mode === "single_proxy" || status.egress.mode === "proxy_pool"
                            ? `代理 ${(status.egress.proxy || "").replace(/^https?:\/\//, "")}`
                            : "直连"}
                    </span>
                ) : null}
            </div>

            <p className="text-sm opacity-70">
                用你自己的 Grok 账号登录网页，画布里多一个出图出视频的通道（Grok Imagine）。装一次、登录一次，之后一直有效。
            </p>

            {!loaded && !loadError ? <Alert showIcon type="info" title="正在读取 Grok 状态…" /> : null}
            {loadError ? <Alert showIcon type="error" title={loadError} /> : null}
            {loaded && !status.installed && !status.installing ? (
                <Alert showIcon type="warning" title="这台机器还没有 Grok 服务。点下面的「一键安装 Grok 通道」，约 2–4 分钟（要装 Python 3.13 与依赖）。" />
            ) : null}
            {status.installing ? (
                <Alert
                    showIcon
                    type="info"
                    title="正在安装 Grok 通道，这个面板会自动刷新"
                    description={status.setupLog?.length ? <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-xs">{status.setupLog.join("\n")}</pre> : null}
                />
            ) : null}

            <div className="flex flex-wrap gap-2">
                {!status.installed ? (
                    <Button type="primary" loading={busy === "install" || status.installing} onClick={() => void run("install")}>
                        一键安装 Grok 通道
                    </Button>
                ) : null}
                {status.installed && !status.running ? (
                    <Button type="primary" loading={busy === "start"} onClick={() => void run("start")}>
                        启动 Grok 服务
                    </Button>
                ) : null}
                <Button icon={<LogIn className="size-3.5" />} loading={busy === "login"} disabled={!status.installed} onClick={() => void run("login")}>
                    打开登录页
                </Button>
                <Button type="primary" ghost loading={busy === "import"} disabled={!status.running} onClick={() => void run("import")}>
                    我已登录，导入账号
                </Button>
                <Button icon={<RefreshCw className="size-3.5" />} onClick={() => void load()}>
                    刷新
                </Button>
                <Button loading={busy === "netcheck"} onClick={() => void netcheck()}>
                    网络自检
                </Button>
                <Button icon={<ExternalLink className="size-3.5" />} href="/grok/admin" target="_blank">
                    打开 Grok 管理页
                </Button>
            </div>

            {net ? (
                <Alert
                    showIcon
                    type={net.direct?.ok ? "success" : "error"}
                    title={net.direct?.ok ? "能访问 grok.com" : "这台机器现在到不了 grok.com"}
                    description={net.direct?.ok ? null : <span className="text-xs">登录页打不开时先修网络：Grok 在国内需要代理，且代理节点本身要通。</span>}
                />
            ) : null}

            {accounts.length && !status.entitlement?.imagePro ? (
                <Alert
                    showIcon
                    type="warning"
                    title="当前登录的是免费号"
                    description={
                        <span className="text-xs">
                            能出的只有 Lite 图（默认 30 张/天）。Pro 出图、图片编辑、视频都要 SuperGrok 或 X Premium+：
                            在打开的登录窗口里换成付费号再导入一次即可，两个号可以同时留在列表里。
                        </span>
                    }
                />
            ) : null}

            {accounts.length ? (
                <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs opacity-65">
                        <span>共 {accounts.length} 个账号</span>
                        <span>·</span>
                        <span>可用 {accounts.filter((account) => account.status === "active").length}</span>
                        <span>·</span>
                        <span>
                            出图额度{" "}
                            {accounts.reduce((sum, account) => sum + (account.imageRemaining ?? 0), 0)}
                        </span>
                        <span>·</span>
                        <span>视频 {status.entitlement?.video ? "可用" : "需 SuperGrok"}</span>
                        <span>·</span>
                        <span>
                            累计生成 {accounts.reduce((sum, account) => sum + (account.useCount ?? 0), 0)} 次
                            {(() => {
                                const fails = accounts.reduce((sum, account) => sum + (account.failCount ?? 0), 0);
                                const uses = accounts.reduce((sum, account) => sum + (account.useCount ?? 0), 0) + fails;
                                if (!fails) return null;
                                const rate = uses ? Math.round((fails / uses) * 1000) / 10 : 0;
                                return <span className="text-red-500"> · 失败 {fails} 次（{rate}%）</span>;
                            })()}
                        </span>
                        <Button
                            className="ml-auto"
                            size="small"
                            type="link"
                            loading={busy === "refresh-quota"}
                            onClick={() => void refreshQuota()}
                        >
                            刷新额度
                        </Button>
                    </div>
                    {/* 可用账号排前面，其次按出图额度多的在前——多个号时一眼看出该用哪个 */}
                    {[...accounts]
                        .sort((a, b) => {
                            const aReady = a.status === "active";
                            const bReady = b.status === "active";
                            if (aReady !== bReady) return aReady ? -1 : 1;
                            return (b.imageRemaining ?? 0) - (a.imageRemaining ?? 0);
                        })
                        .map((account, index) => (
                        <div key={`${account.masked}-${index}`} className="space-y-2 rounded-lg border p-3 text-sm">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[13px]">{account.masked || "账号"}</span>
                                <Tag color={account.pool === "super" || account.pool === "heavy" ? "gold" : "default"}>
                                    {account.poolLabel || account.pool || "basic"}
                                </Tag>
                                {account.status === "active" ? <Tag color="success">可用</Tag> : <Tag color="error">{account.status || "异常"}</Tag>}
                                {account.canVideo ? <Tag color="blue">可出视频</Tag> : null}
                            </div>

                            {account.quotas?.length ? (
                                <div className="flex flex-wrap gap-1.5">
                                    {account.quotas.map((quota) => (
                                        <span
                                            key={quota.key}
                                            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs"
                                        >
                                            <span className="opacity-70">{quota.label}</span>
                                            <span className="font-medium">
                                                {quota.remaining ?? 0}
                                                <span className="opacity-55">/{quota.total ?? 0}</span>
                                            </span>
                                            {windowText(quota.windowSeconds) ? (
                                                <span className="opacity-45">· {windowText(quota.windowSeconds)}</span>
                                            ) : null}
                                        </span>
                                    ))}
                                </div>
                            ) : (
                                <div className="text-xs opacity-55">还没有额度数据，点右上「刷新额度」拉一次。</div>
                            )}

                            <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs opacity-55">
                                <span>已生成 {account.useCount ?? 0} 次</span>
                                <span>失败 {account.failCount ?? 0} 次</span>
                                <span>最近使用 {timeText(account.lastUsedAt)}</span>
                                {account.tags?.includes("nsfw") ? <span>已开 NSFW</span> : null}
                            </div>

                            {account.lastFailReason ? (
                                <div className="text-xs text-red-500">最近失败：{account.lastFailReason}</div>
                            ) : null}

                            {!account.canVideo && account.canImagine ? (
                                <div className="text-xs opacity-50">
                                    免费号只能出 Lite 图；Pro 出图、图片编辑、视频要 SuperGrok / X Premium+。
                                </div>
                            ) : null}
                            {!account.canImagine ? (
                                <div className="text-xs text-amber-500">
                                    这个号现在没有出图额度（图片 0）。等额度重置，或换一个开了 SuperGrok 的号。
                                </div>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}

            {status.entitlement?.image ? (
                <div className="text-xs opacity-60">
                    已挂到画布的模型：
                    {status.entitlement.imagePro ? "grok-imagine-image · grok-imagine-image-pro · grok-imagine-image-lite" : "grok-imagine-image-lite"}
                    {status.entitlement.imagePro ? " · grok-imagine-image-edit" : ""}
                    {status.entitlement.video ? " · grok-imagine-video" : ""}
                </div>
            ) : null}

            {loaded && !status.installed && !status.installing && status.setupLog?.length ? (
                <Alert showIcon type="error" title="安装没有完成" description={<pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-xs">{status.setupLog.join("\n")}</pre>} />
            ) : null}

            {message ? <Alert showIcon type="success" title={message} /> : null}
            {error ? <Alert showIcon type="error" title={error} /> : null}

            <p className="text-xs opacity-55">
                Grok Imagine 的图片/视频需要付费账号（SuperGrok / X Premium+）；免费号只有 console 聊天额度，出不了图。自动化驱动自有账号有被风控的可能，只用自己的号。
            </p>
        </section>
    );
}
