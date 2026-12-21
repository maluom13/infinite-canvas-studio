import { useCallback, useEffect, useState } from "react";
import { App, Button } from "antd";
import { useTranslation } from "react-i18next";

import { canvasThemes } from "@/lib/canvas-theme";

type WorkbuddyStatus = { installed: boolean; loggedIn: boolean; verified?: boolean; cliPath: string; version: string; account: string; error: string };
type ConnectTheme = (typeof canvasThemes)[keyof typeof canvasThemes];

/** WorkBuddy 账号卡片：展示本机 CodeBuddy CLI 状态并触发一次登录。 */
export function WorkbuddyAccount({ url, token, theme }: { url: string; token: string; theme: ConnectTheme }) {
    const { t } = useTranslation();
    const { message, modal } = App.useApp();
    const [status, setStatus] = useState<WorkbuddyStatus | null>(null);
    const [loading, setLoading] = useState(false);
    const [probing, setProbing] = useState(false);

    const request = useCallback(
        async (path: string, init?: RequestInit) => {
            const base = url.replace(/\/$/, "");
            const response = await fetch(`${base}${path}`, {
                ...init,
                headers: { "content-type": "application/json", "x-canvas-agent-token": token, ...(init?.headers || {}) },
                cache: "no-store",
            });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
            return body as WorkbuddyStatus;
        },
        [url, token],
    );

    const refresh = useCallback(
        async (probe = false) => {
            if (!url || !token) {
                setStatus({ installed: false, loggedIn: false, cliPath: "", version: "", account: "", error: t("agent.workbuddy.needConnect") });
                return;
            }
            if (probe) setProbing(true);
            else setLoading(true);
            try {
                const next = await request(`/agent/workbuddy/status${probe ? "?probe=1" : ""}`);
                setStatus(next);
                if (probe && next.loggedIn && !next.verified) message.warning("请重启画布后再验证 WorkBuddy 登录。");
            } catch (error) {
                setStatus({ installed: false, loggedIn: false, cliPath: "", version: "", account: "", error: error instanceof Error ? error.message : t("agent.workbuddy.readFailed") });
            } finally {
                if (probe) setProbing(false);
                else setLoading(false);
            }
        },
        [request, url, token, t, message],
    );

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const [loggingIn, setLoggingIn] = useState(false);
    const [pendingLoginUrl, setPendingLoginUrl] = useState("");
    const openLoginPage = async () => {
        // 连点会重复启动登录流程，几个流程互相抢 state，最后一个反而拿不到地址。
        if (loggingIn) return;
        setLoggingIn(true);
        setPendingLoginUrl("");
        try {
            const body = (await request("/agent/workbuddy/login", { method: "POST", body: "{}" })) as unknown as { url?: string; openedLocally?: boolean; hint?: string };
            if (!body?.url && body?.openedLocally) {
                message.info({ content: body.hint || t("agent.workbuddy.loginHint"), duration: 15 });
                return;
            }
            // 没有地址时不能说「已打开」，否则用户对着一个没开的页面等扫码
            if (!body?.url) {
                message.warning(t("agent.workbuddy.readFailed"));
                return;
            }
            setPendingLoginUrl(body.url);
            const popup = window.open(body.url, "_blank");
            if (!popup) {
                message.warning({ content: "浏览器拦截了登录弹窗，请点下方「手动打开登录页」完成扫码，再点「验证登录」", duration: 12 });
            } else {
                message.success({ content: t("agent.panel.workbuddyLoginOpened"), duration: 8 });
            }
        } catch (error) {
            message.error({
                content: error instanceof Error ? error.message : t("agent.workbuddy.readFailed"),
                duration: 12,
            });
        } finally {
            setLoggingIn(false);
        }
    };

    const login = () => {
        if (!status?.loggedIn) {
            void openLoginPage();
            return;
        }
        modal.confirm({
            title: t("agent.workbuddy.switchConfirmTitle"),
            content: t("agent.workbuddy.switchConfirmText"),
            okText: t("agent.workbuddy.continueSwitch"),
            cancelText: t("agent.workbuddy.cancel"),
            onOk: () => void openLoginPage(),
        });
    };

    const statusText = !status ? t("agent.workbuddy.checking") : !status.installed ? t("agent.workbuddy.notInstalled")
        : status.verified ? "登录验证通过" : status.loggedIn ? "有登录记录，可点「验证登录」实测" : t("agent.workbuddy.notLoggedIn");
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
            {status?.cliPath ? (
                <div className="mt-1 break-all text-[11px]" style={{ color: theme.node.muted, opacity: 0.7 }}>
                    {status.cliPath}
                </div>
            ) : null}
            {status?.error ? (
                <div className="mt-2 text-xs" style={{ color: dangerColor }}>
                    {status.error}
                </div>
            ) : null}
            {status && !status.installed ? (
                <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-xs leading-5 text-amber-700 dark:text-amber-300">
                    未检测到本机 WorkBuddy 客户端。如需使用 WorkBuddy，请先安装并打开一次 WorkBuddy 客户端，再点下方「刷新」。
                </div>
            ) : null}
            {pendingLoginUrl ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-2.5 py-2 text-xs">
                    <a href={pendingLoginUrl} target="_blank" rel="noopener noreferrer" className="font-medium !text-blue-500 underline">
                        点此手动打开 WorkBuddy 登录页
                    </a>
                    <span style={{ color: theme.node.muted }}>（扫码完成后点下方「验证登录」）</span>
                </div>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
                {status?.installed ? (
                    <Button type={status.loggedIn ? "default" : "primary"} size="small" loading={loggingIn} onClick={() => void login()}>
                        {status.loggedIn ? t("agent.workbuddy.switchAccount") : t("agent.workbuddy.login")}
                    </Button>
                ) : null}
                <Button size="small" loading={probing} onClick={() => void refresh(true)}>
                    {t("agent.workbuddy.verify")}
                </Button>
                <Button size="small" loading={loading} onClick={() => void refresh()}>
                    {t("agent.workbuddy.refresh")}
                </Button>
            </div>
            <div className="mt-2 text-xs leading-5" style={{ color: theme.node.muted, opacity: 0.75 }}>
                {t("agent.workbuddy.loginHint")}
            </div>
        </section>
    );
}
