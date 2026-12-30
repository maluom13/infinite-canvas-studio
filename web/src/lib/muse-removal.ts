import { isMuseLoginInvalid, type MuseAccountInfo } from "./muse-account-health";

type Assignment = { account: string; status: string };
type MediaTest = { id: string; status: string };
export const mediaTestUrl = "/muse2api/v1/media-tests";

export function assignedMuseAccounts(tasks: Assignment[], media: MediaTest[] = []) {
    const active = new Set(tasks.filter(t => ["queued", "processing", "running", "waiting_quota"].includes(t.status)).map(t => t.account));
    for (const job of media) if (job.status === "queued" || job.status === "running") active.add(job.id);
    return active;
}

export function sameRemovalTarget(old: MuseAccountInfo, current: MuseAccountInfo) {
    return old.id === current.id && old.createdAt === current.createdAt && old.label === current.label
        && old.enabled === current.enabled && old.ready === current.ready && old.status === current.status
        && (!isMuseLoginInvalid(old) || isMuseLoginInvalid(current));
}

async function removeMuseAccount(base: string, id: string) {
    const response = await fetch(`/muse2api/account/delete?${new URLSearchParams({ base, id })}`, { method: "POST" });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "删除账号失败");
}

async function canRemoveMuseAccount(base: string, old: MuseAccountInfo & { id: string }, signal?: AbortSignal) {
    const [response, tests] = await Promise.all([
        fetch(`/muse2api/accounts?dispatch=1&base=${encodeURIComponent(base)}`, { cache: "no-store", signal }),
        fetch(mediaTestUrl, { cache: "no-store", signal }),
    ]);
    const data = await response.json() as { accounts?: MuseAccountInfo[]; dispatch?: Assignment[] };
    const media = tests.ok ? await tests.json() : null;
    if (!response.ok || !Array.isArray(data.accounts) || !Array.isArray(data.dispatch) || !Array.isArray(media)) {
        throw new Error("无法核对账号和任务状态");
    }
    const current = data.accounts.find(account => account.id === old.id);
    return !!current && sameRemovalTarget(old, current) && !assignedMuseAccounts(data.dispatch, media).has(old.id);
}

type RemovalResult = { removed: string[]; skipped: string[]; failed: string[]; unverified?: string[] };

/** 每次提交前重新核对。停止只中断只读检查，已发出的删除仍等结果并计入统计。 */
export async function removeSelectedMuseAccounts(base: string, selected: MuseAccountInfo[], progress: (n: number) => void,
    signal?: AbortSignal): Promise<RemovalResult> {
    const targets = selected.filter((a): a is MuseAccountInfo & { id: string } => Boolean(a.id));
    const skipped: string[] = [], failed: string[] = [], removed: string[] = [];
    for (const [index, old] of targets.entries()) {
        let allowed: boolean;
        try {
            signal?.throwIfAborted();
            allowed = await canRemoveMuseAccount(base, old, signal);
            signal?.throwIfAborted();
        } catch {
            if (!index && !signal?.aborted) throw new Error("无法核对账号和任务状态，未执行删除。请刷新后重试。");
            return { removed, skipped, failed, unverified: targets.slice(index).map(a => a.id) };
        }
        if (!allowed) {
            skipped.push(old.id);
        } else {
            try {
                await removeMuseAccount(base, old.id);
                removed.push(old.id);
            } catch {
                failed.push(old.id);
            }
        }
        progress(removed.length + failed.length + skipped.length);
    }
    return { removed, skipped, failed };
}
