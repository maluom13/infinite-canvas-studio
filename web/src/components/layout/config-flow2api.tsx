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

type Account = { id?: number; email?: string; credits?: number; active?: boolean };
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
    const [busy, setBusy] = useState("");
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        try {
            const response = await fetch("/flow/status", { cache: "no-store" });
            const data = (await response.json()) as Status;
            setStatus(data);
            if (data.running && data.accounts?.length) void syncFlow2apiChannel();
        } catch {
            setStatus({});
        }
    }, []);

    useEffect(() => {
        void load();
        const timer = window.setInterval(() => void load(), 8000);
        return () => window.clearInterval(timer);
    }, [load]);

    const run = async (action: "install" | "start" | "login" | "import", success: string) => {
        setBusy(action);
        setError("");
        setMessage("");
        try {
            const response = await fetch(`/flow/${action}`, { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = (await response.json()) as { ok?: boolean; message?: string; email?: string; credits?: number; error?: { message?: string } };
            if (!response.ok || data.ok === false) throw new Error(data.error?.message || data.message || "操作失败");
            if (action === "import") {
                setMessage(data.email ? `已导入 ${data.email}${typeof data.credits === "number" ? `，剩余 ${data.credits} 额度` : ""}` : "已导入账号");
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

    const accounts = status.accounts || [];
    const ready = Boolean(status.running && accounts.length);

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

            {!status.installed && !status.installing ? (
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
                <Button icon={<ExternalLink className="size-3.5" />} href="/flow/admin" target="_blank">
                    打开 Flow 管理页
                </Button>
            </div>

            {accounts.length ? (
                <div className="space-y-2">
                    {accounts.map((account) => (
                        <div key={account.id || account.email} className="flex flex-wrap items-center gap-3 rounded-lg border p-2 text-sm">
                            <span className="min-w-0 flex-1 truncate">{account.email || "未识别邮箱"}</span>
                            <span className="opacity-65">{typeof account.credits === "number" ? `${account.credits} 额度` : "额度未知"}</span>
                            {account.active === false ? <Tag color="error">已失效</Tag> : <Tag color="success">可用</Tag>}
                        </div>
                    ))}
                </div>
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
