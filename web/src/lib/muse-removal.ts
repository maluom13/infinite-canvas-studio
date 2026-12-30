import { isMuseLoginInvalid, type MuseAccountInfo } from "./muse-account-health";

type Assignment = { account: string; status: string };
export function assignedMuseAccounts(tasks: Assignment[]) {
    return new Set(tasks.filter(t => ["queued", "processing", "running", "waiting_quota"].includes(t.status)).map(t => t.account));
}

export async function removeMuseAccount(base: string, id: string) {
    const response = await fetch(`/muse2api/account/delete?${new URLSearchParams({ base, id })}`, { method: "POST" });
    const data = await response.json();
    if (!response.ok || !data.ok) throw new Error(data.error || "删除账号失败");
}

/** 只处理用户核对过的清单。再次检查登录和调度状态，不因列表排序、刷新而扩大范围。 */
export async function removeSelectedMuseAccounts(base: string, selected: MuseAccountInfo[], progress: (n: number) => void) {
    const response = await fetch(`/muse2api/accounts?dispatch=1&base=${encodeURIComponent(base)}`, { cache: "no-store" });
    const data = await response.json() as { accounts?: MuseAccountInfo[]; dispatch?: Assignment[] };
    if (!response.ok || !Array.isArray(data.accounts) || !Array.isArray(data.dispatch)) {
        throw new Error("无法核对账号和任务状态，未执行删除。请刷新后重试。");
    }
    const active = assignedMuseAccounts(data.dispatch);
    const latest = new Map(data.accounts.map(account => [account.id, account]));
    const skipped: string[] = [], failed: string[] = [], removed: string[] = [];
    for (const old of selected) {
        if (!old.id) continue;
        const account = latest.get(old.id);
        if (!account || old.createdAt !== account.createdAt || account.label !== old.label || active.has(old.id)
            || (isMuseLoginInvalid(old) && !isMuseLoginInvalid(account)) || (!old.ready && account.ready)) {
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
