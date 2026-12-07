import { Button } from "antd";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useConfigStore, modelOptionName } from "@/stores/use-config-store";
import { canvasThemes } from "@/lib/canvas-theme";

type ConnectTheme = (typeof canvasThemes)[keyof typeof canvasThemes];

export function CodexAccount({ theme }: { theme: ConnectTheme }) {
    const { t } = useTranslation();
    const imageModel = useConfigStore((state) => state.config.imageModel);
    const videoModel = useConfigStore((state) => state.config.videoModel);
    const [status, setStatus] = useState<{ loggedIn: boolean; pending: boolean; error: string } | null>(null);
    const refresh = async () => {
        try {
            const response = await fetch("/local-codex/status", { headers: { "X-Canvas-Local": "1" }, cache: "no-store" });
            if (!response.ok) throw new Error();
            setStatus(await response.json());
        } catch { setStatus({ loggedIn: false, pending: false, error: t("agent.codex.readFailed") }); }
    };
    useEffect(() => { void refresh(); }, []);
    useEffect(() => { if (!status?.pending) return; const timer = setInterval(() => void refresh(), 2500); return () => clearInterval(timer); }, [status?.pending]);
    const login = async () => {
        try {
            const response = await fetch("/local-codex/login", { method: "POST", headers: { "X-Canvas-Local": "1" } });
            if (!response.ok) throw new Error();
            setStatus((current) => ({ loggedIn: current?.loggedIn || false, pending: true, error: "" }));
        } catch { setStatus({ loggedIn: false, pending: false, error: t("agent.codex.loginFailed") }); }
    };
    const statusText = !status ? t("agent.codex.checking") : status.pending ? t("agent.codex.pending") : status.loggedIn ? t("agent.codex.loggedIn") : t("agent.codex.notLoggedIn");
    const dotColor = !status ? theme.node.muted : status.pending ? "#d97706" : status.loggedIn ? "#16a34a" : theme.node.muted;
    return (
        <section className="rounded-lg border p-3" style={{ borderColor: theme.node.stroke }}>
            <div className="flex items-center gap-2">
                <span className="size-2 shrink-0 rounded-full" style={{ background: dotColor }} />
                <span className="text-sm font-semibold" style={{ color: theme.node.text }}>{t("agent.codex.title")}</span>
            </div>
            <div className="mt-1.5 text-xs leading-5" style={{ color: theme.node.muted }}>{t("agent.codex.desc")}</div>
            <div className="mt-2 space-y-1 text-xs" style={{ color: theme.node.muted }}>
                <div>{t("agent.codex.imageModel", { model: imageModel ? modelOptionName(imageModel) : t("agent.codex.unset") })}</div>
                <div>{t("agent.codex.videoModel", { model: videoModel ? modelOptionName(videoModel) : t("agent.codex.unset") })}</div>
            </div>
            <div className="mt-2 text-xs leading-5" style={{ color: theme.node.muted }}>{statusText}</div>
            {status?.error ? <div className="mt-2 text-xs" style={{ color: "#dc2626" }}>{status.error}</div> : null}
            <div className="mt-3 flex flex-wrap gap-2">
                {status ? <Button type={status.loggedIn ? "default" : "primary"} size="small" loading={status.pending} onClick={() => void login()}>{status.loggedIn ? t("agent.codex.relogin") : t("agent.codex.login")}</Button> : null}
                <Button size="small" onClick={() => void refresh()}>{t("agent.codex.refresh")}</Button>
            </div>
            <div className="mt-2 text-xs leading-5" style={{ color: theme.node.muted, opacity: 0.75 }}>{t("agent.codex.hint")}</div>
        </section>
    );
}
