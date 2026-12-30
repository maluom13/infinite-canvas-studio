import { Button, Checkbox, Modal, Tag } from "antd";
import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { isMuseLoginInvalid, type MuseAccountInfo } from "@/lib/muse-account-health";
import { assignedMuseAccounts, removeSelectedMuseAccounts } from "@/lib/muse-removal";

type Account = MuseAccountInfo & { id: string };
type Props = {
    accounts: MuseAccountInfo[];
    tasks: { account: string; status: string }[] | null;
    base: string;
    disabled: boolean;
    onFinish: (message: string) => void;
};

export function MuseAccountRemoval({ accounts, tasks, base, disabled, onFinish }: Props) {
    const [selected, setSelected] = useState<Map<string, Account> | null>(null);
    const [progress, setProgress] = useState("");
    const [feedback, setFeedback] = useState("");
    const lock = useRef(false);
    const active = assignedMuseAccounts(tasks || []);
    const rows = accounts.filter((a): a is Account => Boolean(a.id)).sort((a,b) => Number(isMuseLoginInvalid(b)) - Number(isMuseLoginInvalid(a)));
    const available = rows.filter(a => !active.has(a.id));
    const invalid = available.filter(isMuseLoginInvalid);
    // 保留勾选当时的状态，刷新后恢复的账号不允许被当作原先的失效账号删除。
    const chosen = available.flatMap(a => {
        const old = selected?.get(a.id);
        return old && old.label === a.label && old.createdAt === a.createdAt && (!isMuseLoginInvalid(old) || isMuseLoginInvalid(a)) ? [old] : [];
    });
    const picked = new Set(chosen.map(a => a.id));
    const choose = (items: Account[]) => {
        setFeedback("");
        setSelected(new Map(items.map(a => [a.id, a])));
    };
    const remove = async () => {
        if (lock.current || !tasks || !chosen.length || disabled) return;
        lock.current = true;
        setFeedback("");
        setProgress("正在核对任务…");
        try {
            const { removed, skipped, failed } = await removeSelectedMuseAccounts(base, chosen, n => setProgress(`正在移除 ${n}/${chosen.length}`));
            const summary = [`已移除 ${removed.length} 个账号`, skipped.length && `${skipped.length} 个状态变化或有任务，已跳过`, failed.length && `${failed.length} 个删除失败`].filter(Boolean).join("，");
            if (failed.length) {
                choose(chosen.filter(a => failed.includes(a.id)));
                setFeedback(summary + "。已保留失败项的勾选。");
            } else setSelected(null);
            onFinish(summary);
        } catch {
            setFeedback("无法核对账号和任务状态，未执行删除。请刷新后重试。");
        } finally {
            lock.current = false;
            setProgress("");
        }
    };
    return <>
        {invalid.length > 0 && <Button size="small" disabled={disabled} onClick={() => choose(invalid)}>清理登录失效（{invalid.length}）</Button>}
        <Button size="small" icon={<Trash2 className="size-3.5" />} disabled={disabled} onClick={() => choose([])}>批量删除</Button>
        <Modal title="批量删除 Muse 账号" open={selected !== null} width={540} closable={!progress}
            onCancel={() => { if (!lock.current) setSelected(null); }}
            onOk={() => void remove()} okText={progress || `确认删除 ${chosen.length} 个`} cancelText="取消"
            okButtonProps={{ danger: true, loading: !!progress, disabled: disabled || !chosen.length || !tasks }}
            cancelButtonProps={{ disabled: !!progress }}>
            <p className="mb-3 text-sm">只移除本机登录记录，不注销原账号。重新使用时需要再次登录。</p>
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" disabled={!!progress || !invalid.length} onClick={() => choose(invalid)}>仅选登录失效（{invalid.length}）</Button>
                <Button size="small" disabled={!!progress} onClick={() => choose(available)}>全选可删除项</Button>
                <Button size="small" disabled={!!progress} onClick={() => choose([])}>清空</Button>
                <span className="ml-auto text-xs">已选 {chosen.length} / {rows.length}</span>
            </div>
            <div className="my-3 max-h-[46vh] overflow-y-auto rounded-lg border border-current/10">
                {rows.map(a => {
                    const busy = active.has(a.id);
                    const label = a.label || a.id.slice(0, 8);
                    return <div key={a.id} className="flex items-center gap-3 border-b border-current/10 px-3 last:border-0 hover:bg-black/5 dark:hover:bg-white/5">
                        <Checkbox id={`remove-muse-${a.id}`} checked={picked.has(a.id)} disabled={busy || !!progress} aria-label={`选择 ${label}`}
                            onChange={e => choose(e.target.checked ? [...chosen, a] : chosen.filter(item => item.id !== a.id))} />
                        <label className="min-w-0 flex-1 cursor-pointer truncate py-2" title={label} htmlFor={`remove-muse-${a.id}`}>{label}</label>
                        <span className="font-mono text-xs opacity-60">{a.id.slice(0, 8)}</span>
                        <Tag color={busy ? "processing" : isMuseLoginInvalid(a) ? "error" : undefined}>
                            {busy ? "任务中" : isMuseLoginInvalid(a) ? "登录失效" : a.enabled === false ? "已停用" : a.ready ? "已登录" : "待确认"}
                        </Tag>
                    </div>;
                })}
            </div>
            <p className="text-xs opacity-70">任务中的账号不可选。网络异常、额度用完和停用的账号不会自动勾选。</p>
            {!tasks && <p role="alert" className="mt-2 text-sm text-amber-600">暂时无法确认任务状态，请刷新账号列表。</p>}
            {feedback && <p role="alert" className="mt-2 text-sm text-amber-600">{feedback}</p>}
        </Modal>
    </>;
}
