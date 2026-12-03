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

type Account = { masked?: string; pool?: string; status?: string; remaining?: number };
type Status = {
    installed?: boolean;
    python?: boolean;
    running?: boolean;
    installing?: boolean;
    setupLog?: string[];
    port?: number;
    accounts?: Account[];
};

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

    const accounts = status.accounts || [];
    const ready = Boolean(status.running && accounts.length);

    return (
        <section className="space-y-4 py-2">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Grok</span>
                {ready ? <Tag color="success">已连接</Tag> : status.running ? <Tag color="warning">未登录</Tag> : <Tag>未启动</Tag>}
                {status.running ? <span className="text-xs opacity-55">127.0.0.1:{status.port}</span> : null}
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

            {accounts.length ? (
                <div className="space-y-2">
                    {accounts.map((account, index) => (
                        <div key={`${account.masked}-${index}`} className="flex flex-wrap items-center gap-3 rounded-lg border p-2 text-sm">
                            <span className="min-w-0 flex-1 truncate">{account.masked || "账号"}</span>
                            <span className="opacity-65">{account.pool || "basic"}</span>
                            <span className="opacity-65">{typeof account.remaining === "number" ? `剩 ${account.remaining}` : "额度未知"}</span>
                            {account.status === "active" ? <Tag color="success">可用</Tag> : <Tag color="error">{account.status || "异常"}</Tag>}
                        </div>
                    ))}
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
