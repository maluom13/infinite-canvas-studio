import { useEffect } from "react";
import { App, Button } from "antd";
import { useTranslation } from "react-i18next";

import { useWorkbuddyLogin } from "@/hooks/use-workbuddy-login";
import { canvasThemes } from "@/lib/canvas-theme";

type ConnectTheme = (typeof canvasThemes)[keyof typeof canvasThemes];

/** WorkBuddy 账号卡片：展示本机 CodeBuddy CLI 状态并触发一次登录。 */
export function WorkbuddyAccount({ url, token, theme }: { url: string; token: string; theme: ConnectTheme }) {
    const { t } = useTranslation();
    const { modal } = App.useApp();
    const { status, action, run } = useWorkbuddyLogin();
    const pendingLoginUrl = status?.loginUrl;
    const ready = Boolean(url && token);

    useEffect(() => {
        if (url && token) void run("refresh");
    }, [run, url, token]);

    const login = () => {
        if (!status?.loggedIn) {
            void run("login");
            return;
        }
        modal.confirm({
            title: t("agent.workbuddy.switchConfirmTitle"),
            content: t("agent.workbuddy.switchConfirmText"),
            okText: t("agent.workbuddy.continueSwitch"),
            cancelText: t("agent.workbuddy.cancel"),
            onOk: () => void run("login"),
        });
    };

    const statusText = !ready ? t("agent.workbuddy.needConnect") : !status ? t("agent.workbuddy.checking") : !status.installed && status.error ? "连接异常" : !status.installed ? t("agent.workbuddy.notInstalled")
        : action === "verify" ? "正在验证登录…" : status.verified ? "登录验证通过" : status.loggedIn ? "已有登录记录，待验证" : t("agent.workbuddy.notLoggedIn");
    const okColor = "#16a34a";
    const dangerColor = "#dc2626";
    const dotColor = !status?.installed ? theme.node.muted : status.verified ? okColor : "#d97706";

    return (
        <section className="rounded-lg border p-3" style={{ borderColor: theme.node.stroke }}>
            <div className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-full" style={{ background: dotColor }} />
                <span className="text-sm font-semibold" style={{ color: theme.node.text }}>
                    {t("agent.workbuddy.title")}
                </span>
                <span className="truncate text-xs" style={{ color: theme.node.muted }}>
                    {statusText}
                </span>
            </div>
            <div className="mt-1.5 text-xs leading-5" style={{ color: theme.node.muted }}>
                {t("agent.workbuddy.desc")}
            </div>
            {status?.version ? (
                <div className="mt-1 text-xs" style={{ color: theme.node.muted }}>
                    {t("agent.workbuddy.cliVersion", { version: status.version })}
                </div>
            ) : null}
            {status?.cliPath && <details className="mt-1 break-all text-xs" style={{ color: theme.node.muted }}>
                <summary className="cursor-pointer">查看 CLI 路径</summary>{status.cliPath}
            </details>}
            {status?.error ? (
                <div className="mt-2 text-xs" style={{ color: pendingLoginUrl ? theme.node.text : dangerColor }}>
                    {status.error}
                </div>
            ) : null}
            {status && !status.installed && !status.error ? (
                <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                    未检测到本机 WorkBuddy 客户端。如需使用 WorkBuddy，请先安装并打开一次 WorkBuddy 客户端，再点下方「刷新」。
                </div>
            ) : null}
            {pendingLoginUrl ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-2 text-xs">
                    <a href={pendingLoginUrl} target="_blank" rel="noopener noreferrer" className="font-medium !text-blue-500 underline">
                        手动打开登录页
                    </a>
                    <span style={{ color: theme.node.muted }}>（扫码完成后点下方「验证登录」）</span>
                </div>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
                {status?.installed ? (
                    <Button type={status.loggedIn ? "default" : "primary"} size="small" loading={action === "login"} disabled={action === "verify"} onClick={() => void login()}>
                        {status.loggedIn ? t("agent.workbuddy.switchAccount") : t("agent.workbuddy.login")}
                    </Button>
                ) : null}
                <Button type={status?.loggedIn && !status.verified ? "primary" : "default"} size="small" loading={action === "verify"} disabled={!ready || action === "login"} onClick={() => void run("verify")}>
                    {t("agent.workbuddy.verify")}
                </Button>
                <Button size="small" loading={action === "refresh"} disabled={!ready || Boolean(action)} onClick={() => void run("refresh")}>
                    {t("agent.workbuddy.refresh")}
                </Button>
            </div>
            <div className="mt-2 text-xs leading-5" style={{ color: theme.node.muted, opacity: 0.75 }}>
                {status?.loggedIn ? "验证登录会发送一条简短测试消息，刷新状态只检查本机记录。" : t("agent.workbuddy.loginHint")}
            </div>
        </section>
    );
}
