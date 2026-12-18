import { useCallback, useEffect, useMemo, useState } from "react";
import { App } from "antd";
import { useTranslation } from "react-i18next";
import { APP_VERSION } from "@/constant/env";
import { parseChangelog, type ReleaseInfo } from "@/lib/release";

/**
 * 检查的是本分叉自己的版本线，不是上游 basketikun/infinite-canvas。
 * 上游那份永远只有原项目的版本号，查它会导致：本分叉的新版本永远发现不了，
 * 而上游一升版就提示「有新版本」，下载到的却是与本项目增强无关的代码。
 *
 * 每台机器的网络环境不同（raw.githubusercontent 在部分网络下不可达），
 * 所以按顺序尝试多个源，任一成功即用；全部失败时保持当前版本，不误报有新版本。
 */
const REPO = "maluom13/infinite-canvas-studio";
const latestVersionUrls = () => {
    const bust = Date.now();
    return [
        `https://raw.githubusercontent.com/${REPO}/main/VERSION?t=${bust}`,
        `https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/main/VERSION?t=${bust}`,
        `https://cdn.jsdelivr.net/gh/${REPO}@main/VERSION`,
    ];
};
const changelogUrlsFor = (version?: string) => {
    const ref = version && /^v?\d+\.\d+\.\d+/.test(version.trim()) ? version.trim() : "main";
    const bust = Date.now();
    return [
        // 锁定到具体版本 tag 时，jsDelivr 国内秒开且不会返回 @main 的陈旧缓存
        ...(ref !== "main" ? [`https://cdn.jsdelivr.net/gh/${REPO}@${ref}/CHANGELOG.md`] : []),
        `https://gh-proxy.com/https://raw.githubusercontent.com/${REPO}/${ref}/CHANGELOG.md?t=${bust}`,
        `https://raw.githubusercontent.com/${REPO}/${ref}/CHANGELOG.md?t=${bust}`,
        `https://cdn.jsdelivr.net/gh/${REPO}@main/CHANGELOG.md`,
    ];
};

async function fetchFirstAvailable(urls: string[]): Promise<string> {
    const attempts = urls.map(async (url) => {
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const text = await response.text();
        if (!text.trim()) throw new Error("empty response");
        return text;
    });
    // 镜像之间竞速，慢地址不会挡住已经成功的地址。
    return Promise.any(attempts);
}

function isValidVersion(text: string) {
    return /^v?\d+\.\d+\.\d+/.test(text.trim());
}

/**
 * 版本号必须取多个源里最新的那个，而不是「第一个成功的」。
 * 优先走本机 /update/latest（服务端 curl 自动走代理/国内镜像查 GitHub Tags），
 * 本机接口不可用时再竞速浏览器侧直连与国内镜像源。
 */
type LatestMeta = { version: string; changelog?: string };
type LatestMetaCache = LatestMeta & { checkedAt: number };
const LATEST_META_CACHE_TTL = 30_000;
let latestMetaCache: LatestMetaCache | null = null;
let latestMetaRequest: Promise<LatestMeta> | null = null;

async function fetchLatestMeta(withChangelog = false, force = false): Promise<LatestMeta> {
    const now = Date.now();
    if (!force && latestMetaCache && now - latestMetaCache.checkedAt < LATEST_META_CACHE_TTL && (!withChangelog || latestMetaCache.changelog)) {
        return latestMetaCache;
    }

    // 顶栏和画布栏可能各挂一个版本组件，多个组件共享同一个网络请求。
    if (!latestMetaRequest) {
        latestMetaRequest = (async (): Promise<LatestMeta> => {
            try {
                const response = await fetch(`/update/latest?t=${Date.now()}${force ? "&force=1" : ""}`, { cache: "no-store", signal: AbortSignal.timeout(7000) });
                if (response.ok) {
                    const data = (await response.json()) as { version?: string; changelog?: string };
                    if (data.version && isValidVersion(data.version)) return { version: data.version.trim(), changelog: data.changelog };
                }
            } catch {
                // 静态托管或旧版本地服务没有这个接口时，继续走浏览器源。
            }

            const valid: LatestMeta[] = [];
            const remoteProbes = latestVersionUrls().map(async (url): Promise<LatestMeta> => {
                try {
                    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(4000) });
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    const text = (await response.text()).trim();
                    if (!isValidVersion(text)) throw new Error("invalid version");
                    const result = { version: text };
                    valid.push(result);
                    return result;
                } catch {
                    throw new Error("source failed");
                }
            });
            // 至少一个源成功就先返回，最多再等 500ms 收集其它源来比较版本。
            const first = await Promise.any(remoteProbes);
            await Promise.race([Promise.allSettled(remoteProbes), new Promise((resolve) => setTimeout(resolve, 500))]);
            return valid.reduce((best, item) => (isNewerVersion(item.version, best.version) ? item : best), first);
        })().finally(() => {
            latestMetaRequest = null;
        });
    }

    const meta = await latestMetaRequest;
    latestMetaCache = { ...meta, checkedAt: Date.now() };
    if (!withChangelog || meta.changelog) return latestMetaCache;

    // 版本号已经拿到就立即结束检查，日志在弹窗打开后异步补齐。
    return latestMetaCache;
}

async function fetchLatestVersion(): Promise<string> {
    const meta = await fetchLatestMeta();
    return meta.version;
}

function readLocalReleases(): ReleaseInfo[] {
    return __APP_RELEASES__ || [];
}

function toVersionParts(version: string) {
    // 支持 v0.20.1 以及更细的 v0.20.1.2 四段写法：主版本看前三段，第四段留给需要时递增。
    // 只按前三段比较，会让「第四段不同」被判成同一版本，从而永远提示已是最新。
    const match = version.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ? Number(match[4]) : 0];
}

function isNewerVersion(latestVersion: string, currentVersion: string) {
    const latest = toVersionParts(latestVersion);
    const current = toVersionParts(currentVersion);
    if (!latest || !current) return false;
    return latest.some((value, index) => value > current[index] && latest.slice(0, index).every((part, prevIndex) => part === current[prevIndex]));
}

export function useVersionCheck() {
    const { t } = useTranslation();
    const currentVersion = APP_VERSION;
    const { message } = App.useApp();
    const localReleases = useMemo(readLocalReleases, []);
    const [latestVersion, setLatestVersion] = useState(currentVersion);
    const [releases, setReleases] = useState<ReleaseInfo[]>(localReleases);
    const [checking, setChecking] = useState(false);
    const [open, setOpen] = useState(false);
    const hasNewVersion = isNewerVersion(latestVersion, currentVersion);

    const checkLatestVersion = useCallback(async () => {
        try {
            const version = await fetchLatestVersion();
            setLatestVersion(version || currentVersion);
            return true;
        } catch {
            return false;
        }
    }, [currentVersion]);

    const checkLatestRelease = useCallback(
        async (showMessage = false) => {
            setChecking(true);
            try {
                const meta = await fetchLatestMeta(false, showMessage);
                const version = meta.version;
                setLatestVersion(version || currentVersion);
                if (showMessage) message.success(t("version.updated"));
                void (async () => {
                    const changelog = meta.changelog?.trim() || (await fetchFirstAvailable(changelogUrlsFor(version)).catch(() => ""));
                    if (!changelog.trim()) return;
                    const remote = parseChangelog(changelog);
                    const localVersions = new Set(localReleases.map((release) => release.version));
                    setReleases([...localReleases, ...remote.filter((release) => !localVersions.has(release.version))]);
                })();
                return true;
            } catch {
                setLatestVersion(currentVersion);
                setReleases(localReleases);
                // 网络不通时不要把「检查失败」和「有新版本」混在一起：
                // 保持当前版本号，提示网络原因，避免用户以为已经是最新。
                if (showMessage) message.error(t("version.updateFailed"));
                return false;
            } finally {
                setChecking(false);
            }
        },
        [currentVersion, localReleases, message, t],
    );

    useEffect(() => {
        void checkLatestVersion();
    }, [checkLatestVersion]);

    const openReleaseModal = useCallback(() => {
        setOpen(true);
        void checkLatestRelease();
    }, [checkLatestRelease]);

    return {
        open,
        setOpen,
        openReleaseModal,
        latestVersion,
        releases,
        checking,
        hasNewVersion,
        checkLatestRelease,
    };
}
