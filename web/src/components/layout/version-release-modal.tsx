import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Modal, Tag, Timeline } from "antd";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useVersionCheck } from "@/hooks/use-version-check";
import { APP_VERSION } from "@/constant/env";

function getTagColor(type: string) {
    if (type === "新增" || type === "Added") return "green";
    if (type === "修复" || type === "Fixed") return "red";
    if (type === "调整" || type === "Changed") return "blue";
    if (type === "文档" || type === "Docs") return "purple";
    return "default";
}

function releaseTypeLabel(type: string, t: TFunction) {
    const key = ({ 新增: "added", 修复: "fixed", 调整: "changed", 优化: "optimized", 文档: "docs" } as Record<string, string>)[type];
    return key ? t(`version.types.${key}`) : type;
}

type VersionReleaseModalProps = {
    className?: string;
    style?: CSSProperties;
};

/**
 * CHANGELOG 里的 `**加粗**` 和行内 `代码` 原样显示会带一堆星号反引号，
 * 读起来像乱码。这里只处理这两种最常用的行内标记，不引入 Markdown 渲染器。
 */
function renderItemText(content: string) {
    return content.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
            return (
                <strong key={index} className="font-semibold text-stone-900 dark:text-stone-100">
                    {part.slice(2, -2)}
                </strong>
            );
        }
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
            return (
                <code key={index} className="rounded bg-stone-100 px-1 py-0.5 font-mono text-[0.85em] text-stone-800 dark:bg-stone-800 dark:text-stone-200">
                    {part.slice(1, -1)}
                </code>
            );
        }
        return <span key={index}>{part}</span>;
    });
}

/**
 * 自动提示只做一次，按版本号记住。
 * 这个组件在「画布顶栏」和「应用导航」各挂了一份，模块级标记保证只弹一个窗。
 */
const NOTIFIED_VERSION_KEY = "canvas.update.lastNotified";
let notifyShownThisSession = false;

export function VersionReleaseModal({ className, style }: VersionReleaseModalProps) {
    const { t } = useTranslation();
    const { open, setOpen, openReleaseModal, latestVersion, releases: rawReleases, checking, hasNewVersion, checkLatestRelease } = useVersionCheck();
    // 打开弹窗先看「我这一版改了什么」：当前版本块排在最前，其余按 CHANGELOG 原顺序。
    // 以前直接按文件顺序渲染，最近一次更新反而被压在几十条历史下面，等于看不到。
    const releases = useMemo(() => {
        const current = rawReleases.find((release) => release.version === APP_VERSION);
        if (!current) return rawReleases;
        return [current, ...rawReleases.filter((release) => release !== current)];
    }, [rawReleases]);
    const downloadUrl = "https://github.com/maluom13/infinite-canvas-studio/archive/refs/heads/main.zip";

    // 一键更新：只有从本机程序目录打开时才有 /update/apply（静态托管没有）
    const [updateSupported, setUpdateSupported] = useState(false);
    const [updating, setUpdating] = useState(false);
    const [updateSeconds, setUpdateSeconds] = useState(0);
    const [updatePhase, setUpdatePhase] = useState("");
    const [updateError, setUpdateError] = useState("");
    const [updateStalled, setUpdateStalled] = useState(false);
    const [updateFailed, setUpdateFailed] = useState(false);
    const [prefetch, setPrefetch] = useState<{ version?: string; state?: string; bytes?: number; total?: number }>({});
    const timersRef = useRef<number[]>([]);

    useEffect(() => {
        let alive = true;
        fetch("/update/status", { cache: "no-store" })
            .then((response) => response.json())
            .then((data: { supported?: boolean }) => {
                if (alive) setUpdateSupported(Boolean(data?.supported));
            })
            .catch(() => {
                // 没有这个端点就退回下载链接
            });
        return () => {
            alive = false;
        };
    }, []);

    // 组件卸载时清掉计时器，避免离开画布后还在轮询
    useEffect(() => () => timersRef.current.forEach((id) => window.clearInterval(id)), []);

    // 打开弹窗就在后台把安装包下好：用户读更新的这十几秒正好用上，
    // 点「立即更新」时直接进解压/覆盖，下载那 10–16 秒就省掉了。
    useEffect(() => {
        if (!open || !hasNewVersion || !updateSupported || !latestVersion) return;
        let alive = true;
        void fetch(`/update/prefetch?version=${encodeURIComponent(latestVersion)}`, { method: "POST" }).catch(() => undefined);
        const timer = window.setInterval(() => {
            void (async () => {
                try {
                    const response = await fetch("/update/prefetch/status", { cache: "no-store" });
                    const data = (await response.json()) as { version?: string; state?: string; bytes?: number; total?: number };
                    if (!alive) return;
                    setPrefetch(data);
                    if (data.state === "ready" || data.state === "failed") window.clearInterval(timer);
                } catch {
                    // 服务正在重启，忽略
                }
            })();
        }, 1500);
        return () => {
            alive = false;
            window.clearInterval(timer);
        };
    }, [open, hasNewVersion, updateSupported, latestVersion]);

    const startOneClickUpdate = async () => {
        if (updating) return;
        setUpdating(true);
        setUpdateFailed(false);
        setUpdateSeconds(0);
        setUpdatePhase("");
        setUpdateError("");
        setUpdateStalled(false);
        const startedAt = Date.now();

        try {
            // 把目标版本一起带上：更新脚本自己的默认版本是它出厂那一版，
            // 只传 -Force 会变成「把同一版再装一遍」。
            const query = latestVersion ? `?version=${encodeURIComponent(latestVersion)}` : "";
            const response = await fetch(`/update/apply${query}`, { method: "POST" });
            if (!response.ok) setUpdateFailed(true);
        } catch {
            // 更新脚本会停掉本服务，请求中途断开是正常的
        }

        const tick = window.setInterval(() => setUpdateSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000);
        let lastPhase = "";
        // 只有「磁盘上的 VERSION 已经是目标版本」才算更新完成。
        // 以前只探「服务能连上」就刷新，更新还在下载时页面就刷回去了，
        // 用户看到版本没变，只能再点一次——这正是「点了跟没点一样」的来源。
        const probe = window.setInterval(() => {
            void (async () => {
                // 先看脚本跑到哪一步：让用户看到「正在下载 / 正在覆盖文件」，
                // 而不是只有一个一直涨的秒数。
                try {
                    const progressResponse = await fetch("/update/progress", { cache: "no-store" });
                    if (progressResponse.ok) {
                        const progress = (await progressResponse.json()) as {
                            phase?: string;
                            failed?: boolean;
                            idleSeconds?: number;
                        };
                        if (progress.phase) {
                            lastPhase = progress.phase;
                            setUpdatePhase(progress.phase);
                        }
                        // 脚本已经明确报错，不用再等十分钟
                        if (progress.failed) {
                            timersRef.current.forEach((id) => window.clearInterval(id));
                            setUpdating(false);
                            setUpdateFailed(true);
                            setUpdateError(progress.phase || "");
                            return;
                        }
                        // 两分钟以上没有任何新日志，基本是卡在下载或等锁
                        if ((progress.idleSeconds || 0) > 90 && Date.now() - startedAt > 120000) {
                            setUpdateStalled(true);
                        }
                    }
                } catch {
                    // 服务正在停/正在起，继续走下面的版本探测
                }
                try {
                    const response = await fetch("/update/status", { cache: "no-store" });
                    if (!response.ok) return;
                    const data = (await response.json()) as { version?: string; bootVersion?: string };
                    // 至少等 4 秒，避免旧服务还没停就误判成「已更新完成」。
                    // 不用等更久：下面以 bootVersion 为准，旧进程的 bootVersion 一定是旧值。
                    if (Date.now() - startedAt < 4000) return;
                    // bootVersion 是当前进程启动时的版本。文件换了但进程没重启时它仍是旧值，
                    // 这时刷新页面只会看到旧代码——所以以它为准，不看磁盘上的 version。
                    const running = data.bootVersion || data.version || "";
                    if (latestVersion && running !== latestVersion) {
                        // 7 分钟还没换完，基本是下载或覆盖失败了，别让按钮一直转
                        if (Date.now() - startedAt > 420000) {
                            timersRef.current.forEach((id) => window.clearInterval(id));
                            setUpdating(false);
                            setUpdateFailed(true);
                            setUpdateError(lastPhase || "timeout");
                        }
                        return;
                    }
                    timersRef.current.forEach((id) => window.clearInterval(id));
                    window.location.reload();
                } catch {
                    // 服务正在停/正在起，继续等
                }
            })();
        }, 1500);
        timersRef.current = [tick, probe];
    };

    // 光靠一个小绿点，多数人不会注意到。发现新版时主动弹一次，
    // 但同一版本只弹一次——否则每次打开都打断人，比不提示还糟。
    useEffect(() => {
        if (!hasNewVersion || notifyShownThisSession) return;
        let notified = "";
        try {
            notified = localStorage.getItem(NOTIFIED_VERSION_KEY) || "";
        } catch {
            // 隐私模式下 localStorage 不可用，当作没提示过
        }
        if (notified === latestVersion) return;
        notifyShownThisSession = true;
        const timer = window.setTimeout(() => {
            try {
                localStorage.setItem(NOTIFIED_VERSION_KEY, latestVersion);
            } catch {
                // 存不了就算了，最多下次再提示一次
            }
            openReleaseModal();
        }, 6000);
        return () => window.clearTimeout(timer);
    }, [hasNewVersion, latestVersion, openReleaseModal]);

    const prefetchPercent = prefetch.total && prefetch.bytes ? Math.min(99, Math.max(1, Math.round((prefetch.bytes / prefetch.total) * 100))) : 0;
    const prefetchMine = prefetch.version === latestVersion;

    return (
        <>
            <button
                type="button"
                className={
                    hasNewVersion
                        ? "shrink-0 cursor-pointer rounded-full border border-green-700/20 bg-green-600 px-2.5 py-1 text-[11px] font-medium text-white shadow-sm transition hover:bg-green-700"
                        : className || "shrink-0 cursor-pointer text-xs font-medium text-stone-500 transition hover:text-stone-950 dark:text-stone-400 dark:hover:text-white"
                }
                style={hasNewVersion ? undefined : style}
                onClick={openReleaseModal}
                title={hasNewVersion ? t("version.newAvailableTitle", { version: latestVersion }) : t("version.viewUpdates")}
                aria-label={hasNewVersion ? t("version.newAvailableTitle", { version: latestVersion }) : t("version.viewUpdates")}
            >
                {hasNewVersion ? (
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <span className="size-1.5 rounded-full bg-white/90" />
                        {t("version.newAvailable")}
                    </span>
                ) : (
                    APP_VERSION
                )}
            </button>
            <Modal title={t("version.title")} open={open} width={680} centered footer={null} onCancel={() => setOpen(false)}>
                <div className="mb-5 grid grid-cols-2 gap-3">
                    <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                        <div className="text-xs text-stone-500 dark:text-stone-400">{t("version.currentVersion")}</div>
                        <div className="mt-1 text-base font-semibold text-stone-950 dark:text-stone-100">{APP_VERSION}</div>
                    </div>
                    <div className="rounded-lg border border-stone-200 p-3 dark:border-stone-800">
                        <div className="flex items-center justify-between gap-3">
                            <div className="text-xs text-stone-500 dark:text-stone-400">{t("version.latestVersion")}</div>
                            <button
                                type="button"
                                className="cursor-pointer bg-transparent p-0 text-[11px] font-normal text-stone-400 underline-offset-2 transition hover:text-stone-700 hover:underline dark:text-stone-500 dark:hover:text-stone-300"
                                onClick={() => void checkLatestRelease(true)}
                            >
                                {t(checking ? "version.checking" : "version.checkUpdates")}
                            </button>
                        </div>
                        <div className="mt-1 text-base font-semibold text-stone-950 dark:text-stone-100">{latestVersion}</div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-stone-400 dark:text-stone-500" title={t("version.updateSourceHint")}>
                            {t("version.updateSource")} maluom13/infinite-canvas-studio
                        </div>
                    </div>
                </div>
                {hasNewVersion ? (
                    <div className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 dark:border-green-900 dark:bg-green-950/30">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs font-semibold text-green-800 dark:text-green-300">{t("version.howToUpdate")}</div>
                            {updateSupported ? (
                                <button
                                    type="button"
                                    onClick={() => void startOneClickUpdate()}
                                    disabled={updating}
                                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                                        updating
                                            ? "cursor-default bg-green-600/60 text-white/80"
                                            : "bg-green-600 text-white hover:bg-green-700"
                                    }`}
                                >
                                    {updating
                                        ? updatePhase
                                            ? t("version.updateRunningPhase", { phase: updatePhase, seconds: updateSeconds })
                                            : t("version.updateRunning", { seconds: updateSeconds })
                                        : t("version.updateOneClick", { version: latestVersion })}
                                </button>
                            ) : (
                                <a href={downloadUrl} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-green-700 underline underline-offset-2 dark:text-green-400">
                                    {t("version.updateDownload")}
                                </a>
                            )}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-green-800/90 dark:text-green-300/90">
                            {updating
                                ? updateStalled && updatePhase
                                    ? t("version.updateStalled", { phase: updatePhase })
                                    : t("version.updateRunningHint")
                                : updateFailed
                                  ? updateError && updateError !== "timeout"
                                      ? t("version.updateFailedDetail", { error: updateError })
                                      : t("version.updateStartFailed")
                                  : updateSupported
                                    ? t("version.updateRunningHint")
                                    : t("version.updateSteps")}
                        </div>
                        {updateSupported && !updating && prefetchMine && prefetch.state === "ready" ? (
                            <div className="mt-1 text-xs font-medium text-green-700 dark:text-green-300">{t("version.prefetchReady")}</div>
                        ) : null}
                        {updateSupported && !updating && prefetchMine && prefetch.state === "downloading" ? (
                            <div className="mt-1 text-xs text-green-700/80 dark:text-green-300/80">{t("version.prefetching", { percent: prefetchPercent })}</div>
                        ) : null}
                    </div>
                ) : null}
                <div className="max-h-[56vh] overflow-y-auto pr-2">
                    {/* 关闭时不要在每次移动画布时解析和翻译全部历史版本。 */}
                    {open && <Timeline
                        items={releases.map((release) => ({
                            content: (
                                <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-sm font-semibold text-stone-950 dark:text-stone-100">{release.version === "Unreleased" ? t("version.unreleased") : release.version}</span>
                                        <span className="text-xs text-stone-500 dark:text-stone-400">{release.date}</span>
                                        <div className="flex min-w-0 items-center gap-1.5">
                                            {release.version === latestVersion ? <Tag color="green">{t("version.latest")}</Tag> : null}
                                            {release.version === APP_VERSION ? <Tag>{t("version.current")}</Tag> : null}
                                        </div>
                                    </div>
                                    <div className="mt-2 space-y-1.5">
                                        {release.items.map((item, index) => (
                                            <div key={`${release.version}-${index}`} className="flex items-start gap-2 text-sm leading-6 text-stone-700 dark:text-stone-300">
                                                <Tag color={getTagColor(item.type)} className="m-0 mt-0.5 shrink-0 whitespace-nowrap">
                                                    {releaseTypeLabel(item.type, t)}
                                                </Tag>
                                                <span className="min-w-0 flex-1">{renderItemText(item.content)}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ),
                        }))}
                    />}
                </div>
            </Modal>
        </>
    );
}
