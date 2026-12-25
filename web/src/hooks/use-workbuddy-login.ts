import { App } from "antd";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { requestWorkbuddy, workbuddyStatus } from "@/services/api/workbuddy";
import { useAgentStore } from "@/stores/use-agent-store";

/** 设置和聊天共用一次验证。切换地址、重新登录或收到新的鉴权错误后，旧响应作废。 */
export function useWorkbuddyLogin() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const status = useAgentStore((state) => state.workbuddyStatus);
    const action = useAgentStore((state) => state.workbuddyRequest?.action);
    const run = useCallback(async (action: "login" | "verify" | "refresh") => {
        const { url, token, workbuddyStatus: previous, workbuddyRequest, setAgentState } = useAgentStore.getState();
        if (!url || !token) {
            if (action !== "refresh") message.warning(t("agent.workbuddy.needConnect"));
            return;
        }
        if (workbuddyRequest && (workbuddyRequest.action !== "refresh" || action === "refresh")) return;
        const request = { action };
        setAgentState({ workbuddyRequest: request });
        const current = () => {
            const state = useAgentStore.getState();
            return state.workbuddyRequest === request && state.workbuddyStatus === previous && state.url === url && state.token === token;
        };
        try {
            if (action === "login") {
                const page = await requestWorkbuddy(url, token, action);
                if (!current()) return;
                if (page.url ? !/^https:\/\//i.test(page.url) : !page.openedLocally) throw new Error(t("agent.panel.workbuddyLoginFailed"));
                setAgentState({
                    workbuddyStatus: {
                        ...previous, installed: true, loggedIn: false, verified: false, loginUrl: page.url,
                        error: page.hint || "请完成扫码，返回画布后会自动检查登录记录。",
                    },
                });
                if (page.url) {
                    const popup = window.open(page.url, "_blank");
                    if (popup) popup.opener = null;
                    else message.warning("浏览器拦截了弹窗，请点「手动打开登录页」。");
                }
                return;
            }
            const data = await requestWorkbuddy(url, token, action);
            if (!current()) return;
            const next = workbuddyStatus(data, previous, action === "verify");
            setAgentState({ workbuddyStatus: next });
            if (action !== "verify") return;
            if (next.error) message.warning(next.error);
            else if (next.verified) message.success("WorkBuddy 连接正常");
            else message.warning("连接测试未通过，请确认扫码完成后再试。");
        } catch (error) {
            if (!current()) return;
            if (action !== "refresh") message.error(error instanceof Error ? error.message : t("agent.workbuddy.readFailed"));
            else if (!previous) setAgentState({ workbuddyStatus: { installed: false, loggedIn: false, error: t("agent.workbuddy.readFailed") } });
        } finally {
            if (useAgentStore.getState().workbuddyRequest === request) setAgentState({ workbuddyRequest: null });
        }
    }, [message, t]);
    return { status, action, run };
}
