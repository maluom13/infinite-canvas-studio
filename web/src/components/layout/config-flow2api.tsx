import { Alert, Button, Tag } from "antd";
import { ExternalLink, LogIn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { syncFlow2apiChannel } from "@/services/flow2api-sync";

/**
 * Google Flow 账号区。
 *
 * 定位和 Muse 一样：用你自己的 Google 账号，不买 API。
 * 区别是 Flow 必须有登录态（Cookie）才能生成，所以这里的主动作是
 * 「打开登录页 → 登录 Google → 回来点导入」，Cookie 由本地服务从浏览器读，不用手抄。
 */

type Account = { id?: number; email?: string; credits?: number; active?: boolean; imageEnabled?: boolean; videoEnabled?: boolean };
type UsageModel = { model: string; calls: number; last: number; avg: number; total: number; updatedAt: number };
type Usage = { credits: number | null; models: UsageModel[] };

/** Flow 界面上能看到的参考点数（图片不计，按用户要求只看视频）。
 *  值是"720p、10 秒、×1"这一档的实测值；分辨率/时长/条数变化时 Flow 会另外报价。 */
const VIDEO_PRICES: Array<{ key: string; name: string; note: string; credits?: number; retired?: boolean }> = [
    { key: "omni-1.2", name: "Omni 1.2 Flash", note: "最新，3–15s" },
    { key: "omni-1.1", name: "Omni 1.1 Flash", note: "720p · 10s · ×1", credits: 15, retired: true },
    { key: "veo-3.1-lite", name: "Veo 3.1 · Lite", note: "轻量，便宜档" },
    { key: "veo-3.1-fast", name: "Veo 3.1 · Fast", note: "快速档", retired: true },
    { key: "veo-3.1-quality", name: "Veo 3.1 · Quality", note: "画质档，最贵", retired: true },
];

const modelLabel = (model: string) => {
    const text = model
        .replace(/-i2v-/, " · 图生视频 · ")
        .replace(/-r2v-/, " · 参考图 · ")
        .replace(/-(\d+)s-/, " · $1s · ")
        .replace("landscape", "横屏")
        .replace("portrait", "竖屏")
        .replace(/veo-3\.1-/i, "Veo 3.1 · ")
        .replace(/omni-/i, "Omni ");
    return text || model;
};
type Status = {
    installed?: boolean;
    python?: boolean;
    running?: boolean;
    installing?: boolean;
    setupLog?: string[];
    port?: number;
    accounts?: Account[];
};

export function ConfigFlow2api() {
    const [status, setStatus] = useState<Status>({});
    const [loaded, setLoaded] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [net, setNet] = useState<{ direct?: { ok: boolean; status: string }; proxy?: { ok: boolean; status: string } | null; proxyUrl?: string } | null>(null);
    const [busy, setBusy] = useState("");
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [usage, setUsage] = useState<Usage | null>(null);

    const load = useCallback(async () => {
        try {
            const response = await fetch("/flow/status", { cache: "no-store", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as Status;
            setStatus(data);
            setLoaded(true);
            setLoadError("");
            if (data.running && data.accounts?.length) void syncFlow2apiChannel();
        } catch {
            // 读不到状态时不要冒充「没安装」——那会让人去点一键安装。
            setLoadError("读不到本地服务的状态，刷新一下；一直这样就是画布服务异常。");
        }
    }, []);

    useEffect(() => {
        void load();
        const timer = window.setInterval(() => void load(), 8000);
        return () => window.clearInterval(timer);
    }, [load]);

    useEffect(() => {
        const pull = async () => {
            try {
                const response = await fetch("/flow/usage", { cache: "no-store", headers: { "X-Canvas-Local": "1" } });
                setUsage((await response.json()) as Usage);
            } catch {
                // 读不到就保持上一次
            }
        };
        void pull();
        const timer = window.setInterval(() => void pull(), 12000);
        return () => window.clearInterval(timer);
    }, []);

    const run = async (action: "install" | "start" | "login" | "import", success: string) => {
        setBusy(action);
        setError("");
        setMessage("");
        try {
            const response = await fetch(`/flow/${action}`, { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as { ok?: boolean; message?: string; email?: string; credits?: number; existed?: boolean; error?: { message?: string } };
            if (!response.ok || data.ok === false) throw new Error(data.error?.message || data.message || "操作失败");
            if (action === "import") {
                const suffix = typeof data.credits === "number" && data.credits > 0 ? `，剩余 ${data.credits} 额度` : "";
                setMessage(data.existed ? `这个账号已经在库里，已确认可用${data.email ? `：${data.email}` : ""}${suffix}` : data.email ? `已导入 ${data.email}${suffix}` : "已导入账号");
                void syncFlow2apiChannel();
            } else if (action === "login") {
                setMessage("已打开登录窗口：登录 Google 并进入 Flow，然后回来点「我已登录，导入账号」。");
            } else {
                setMessage(data.message || success);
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
            const response = await fetch("/flow/netcheck", { cache: "no-store", headers: { "X-Canvas-Local": "1" } });
            setNet((await response.json()) as typeof net);
        } catch {
            setError("网络自检没跑起来，刷新一下");
        } finally {
            setBusy("");
        }
    };

    const accounts = status.accounts || [];
    const ready = Boolean(status.running && accounts.length);
    // 总览：账号数、可用数、额度合计、能出视频的账号数。
    // 以前只有「已连接/未登录」一个标签，几个号加起来还剩多少点、有没有能出视频的号，全看不出来。
    const summary = {
        total: accounts.length,
        active: accounts.filter((item) => item.active !== false).length,
        credits: accounts.reduce((sum, item) => sum + (typeof item.credits === "number" ? item.credits : 0), 0),
        videoCapable: accounts.filter((item) => item.videoEnabled !== false && item.active !== false).length,
    };
    // 可用的排前面，其次按剩余额度从多到少。
    const sortedAccounts = [...accounts].sort((a, b) => {
        const aReady = a.active !== false;
        const bReady = b.active !== false;
        if (aReady !== bReady) return aReady ? -1 : 1;
        return (b.credits ?? 0) - (a.credits ?? 0);
    });

    return (
        <section className="space-y-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Google Flow</span>
                {ready ? <Tag color="success">已连接</Tag> : status.running ? <Tag color="warning">未登录</Tag> : <Tag>未启动</Tag>}
                {status.running ? <span className="text-xs opacity-55">127.0.0.1:{status.port}</span> : null}
            </div>

            <p className="text-sm opacity-70">
                用你自己的 Google 账号登录 Flow（Veo / Nano Banana），画布里多一个出图出视频的通道。装一次、登录一次，之后一直有效。
            </p>

            {!loaded && !loadError ? <Alert showIcon type="info" title="正在读取 Flow 状态…" /> : null}
            {loadError ? <Alert showIcon type="error" title={loadError} /> : null}
            {loaded && !status.installed && !status.installing ? (
                <Alert showIcon type="warning" title="这台机器还没有 Flow 服务。点下面的「一键安装 Flow 通道」，约 1–3 分钟（需要联网，装 Python 依赖）。" />
            ) : null}
            {status.installing ? (
                <Alert showIcon type="info" title="正在安装 Flow 通道，这里会自动刷新；装完点「启动 Flow 服务」。" description={status.setupLog?.length ? <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-xs">{status.setupLog.join("\n")}</pre> : null} />
            ) : null}

            <div className="flex flex-wrap gap-2">
                {!status.installed ? (
                    <Button type="primary" loading={busy === "install" || status.installing} onClick={() => void run("install", "已开始安装")}>
                        一键安装 Flow 通道
                    </Button>
                ) : null}
                {status.installed && !status.running ? (
                    <Button type="primary" loading={busy === "start"} onClick={() => void run("start", "服务已启动")}>
                        启动 Flow 服务
                    </Button>
                ) : null}
                <Button icon={<LogIn className="size-3.5" />} loading={busy === "login"} disabled={!status.installed} onClick={() => void run("login", "已打开登录窗口")}>
                    打开登录页
                </Button>
                <Button type="primary" ghost loading={busy === "import"} disabled={!status.running} onClick={() => void run("import", "已导入")}>
                    我已登录，导入账号
                </Button>
                <Button icon={<RefreshCw className="size-3.5" />} onClick={() => void load()}>
                    刷新
                </Button>
                <Button loading={busy === "netcheck"} onClick={() => void netcheck()}>
                    网络自检
                </Button>
                <Button icon={<ExternalLink className="size-3.5" />} href="/flow/admin" target="_blank">
                    打开 Flow 管理页
                </Button>
            </div>

            {accounts.length ? (
                <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2 rounded-lg border px-3 py-2 text-xs sm:grid-cols-4">
                        <div>
                            <div className="opacity-55">账号</div>
                            <div className="text-sm font-semibold">
                                {summary.total} 个
                                <span className="ml-1 text-[11px] font-normal opacity-55">可用 {summary.active}</span>
                            </div>
                        </div>
                        <div>
                            <div className="opacity-55">点数合计</div>
                            <div className="text-sm font-semibold">{summary.credits} 点</div>
                        </div>
                        <div>
                            <div className="opacity-55">能出视频的账号</div>
                            <div className="text-sm font-semibold">{summary.videoCapable} 个</div>
                        </div>
                        <div>
                            <div className="opacity-55">服务端口</div>
                            <div className="text-sm font-semibold">{status.port ?? "—"}</div>
                        </div>
                    </div>
                    {sortedAccounts.map((account) => (
                        <div key={account.id || account.email} className="space-y-1 rounded-lg border p-2 text-sm">
                            <div className="flex flex-wrap items-center gap-3">
                                <span className="min-w-0 flex-1 truncate">{account.email || "未识别邮箱"}</span>
                                <span className="opacity-65">{typeof account.credits === "number" ? `${account.credits} 点` : "点数未知"}</span>
                                {account.active === false ? <Tag color="error">已失效</Tag> : <Tag color="success">可用</Tag>}
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-xs">
                                {account.imageEnabled === false ? (
                                    <Tag>不能出图</Tag>
                                ) : (
                                    <Tag color="blue">可出图</Tag>
                                )}
                                {account.videoEnabled === false ? (
                                    <Tag>不能出视频</Tag>
                                ) : (
                                    <Tag color="purple">可出视频</Tag>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            ) : null}

            {/* 点数：只列视频，图片按用户要求不关心 */}
            <div className="rounded-lg border p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium">视频点数</span>
                    <span className="text-xs opacity-65">
                        余额 {usage?.credits ?? status.accounts?.[0]?.credits ?? "未知"} 点
                    </span>
                </div>
                <table className="w-full text-xs">
                    <thead className="opacity-55">
                        <tr className="text-left">
                            <th className="py-1 font-normal">模型</th>
                            <th className="py-1 font-normal">参考点数</th>
                            <th className="py-1 font-normal">你的实测</th>
                        </tr>
                    </thead>
                    <tbody>
                        {VIDEO_PRICES.map((item) => {
                            const measured = usage?.models.find((row) => row.model.includes(item.key));
                            return (
                                <tr key={item.key} className="border-t border-black/5 dark:border-white/10">
                                    <td className="py-1.5">
                                        <span className={item.retired ? "opacity-55" : ""}>{item.name}</span>
                                        <span className="ml-1 opacity-50">{item.note}</span>
                                    </td>
                                    <td className="py-1.5">{typeof item.credits === "number" ? `${item.credits} 点/条` : "按界面报价"}</td>
                                    <td className="py-1.5">{measured ? `${measured.avg} 点（${measured.calls} 次）` : "还没跑过"}</td>
                                </tr>
                            );
                        })}
                        {(usage?.models || [])
                            .filter((row) => !VIDEO_PRICES.some((item) => row.model.includes(item.key)))
                            .map((row) => (
                                <tr key={row.model} className="border-t border-black/5 dark:border-white/10">
                                    <td className="py-1.5">{modelLabel(row.model)}</td>
                                    <td className="py-1.5 opacity-55">—</td>
                                    <td className="py-1.5">
                                        {row.avg} 点（{row.calls} 次，最近 {row.last}）
                                    </td>
                                </tr>
                            ))}
                    </tbody>
                </table>
                <p className="mt-2 text-[11px] opacity-55">
                    点数随分辨率、时长、条数变化，Flow 界面每次都会给出确切数字；「你的实测」是从你这台机器实际生成里扣出来的，越跑越准。
                </p>
            </div>

            {net ? (
                <Alert
                    showIcon
                    type={net.direct?.ok || net.proxy?.ok ? "success" : "error"}
                    title={net.direct?.ok || net.proxy?.ok ? "能访问 flow.google.com" : "这台机器现在到不了 flow.google.com"}
                    description={
                        <div className="space-y-1 text-xs">
                            <div>直连：{net.direct?.ok ? "通" : `不通${net.direct?.status && net.direct.status !== "000" ? `（${net.direct.status}）` : ""}`}</div>
                            <div>代理{net.proxyUrl ? `（${net.proxyUrl}）` : "：未配置"}：{net.proxy ? (net.proxy.ok ? "通" : `不通${net.proxy.status && net.proxy.status !== "000" ? `（${net.proxy.status}）` : ""}`) : "未测试"}</div>
                            {net.direct?.ok || net.proxy?.ok ? null : <div className="opacity-70">代理返回 502/000 通常是代理客户端节点挂了：先重启 Clash，换个节点再试。</div>}
                        </div>
                    }
                />
            ) : null}

            {loaded && !status.installed && !status.installing && status.setupLog?.length ? (
                <Alert showIcon type="error" title="安装没有完成" description={<pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap text-xs">{status.setupLog.join("\n")}</pre>} />
            ) : null}

            {message ? <Alert showIcon type="success" title={message} /> : null}
            {error ? <Alert showIcon type="error" title={error} /> : null}

            <p className="text-xs opacity-55">
                第一次生成可能要在打开的浏览器里过一次验证码；Flow 的额度是 Google AI 套餐自带的，用完为止。用自动化驱动自己的账号有被 Google 风控的可能，建议只用自己的号、别多号轮换。
            </p>
            <p className="text-xs opacity-55">
                登录页打不开、或一直转圈，通常是网络到不了 flow.google.com：先在系统代理里打开它，或改 <code>flow2api\config\setting.toml</code> 的 <code>[proxy]</code>。
            </p>
        </section>
    );
}
