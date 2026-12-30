import { Button, Checkbox, Modal, Tag } from "antd";
import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { hasMuseNetworkIssue, isMuseLoginInvalid, type MuseAccountInfo } from "@/lib/muse-account-health";
import { removeSelectedMuseAccounts, sameRemovalTarget } from "@/lib/muse-removal";

type Account = MuseAccountInfo & { id: string };
type Props = {
    accounts: MuseAccountInfo[];
    active: ReadonlySet<string>;
    checking: ReadonlySet<string>;
    removeAccounts: (accounts: Account[], progress: (n: number) => void, signal: AbortSignal) => ReturnType<typeof removeSelectedMuseAccounts>;
    onFinish: (message: string) => void;
};

export function MuseAccountRemoval({ accounts, active, checking, removeAccounts, onFinish }: Props) {
    const [selected, setSelected] = useState<Map<string, Account> | null>(null);
    const [progress, setProgress] = useState("");
    const [feedback, setFeedback] = useState("");
    const pending = useRef<AbortController | null>(null);
    useEffect(() => () => pending.current?.abort(), []);
    const rows = accounts.filter((a): a is Account => Boolean(a.id)).sort((a,b) => Number(isMuseLoginInvalid(b)) - Number(isMuseLoginInvalid(a)));
    const available = rows.filter(a => !active.has(a.id) && !checking.has(a.id));
    const invalid = available.filter(isMuseLoginInvalid);
    // 保留勾选当时的状态，刷新后恢复的账号不允许被当作原先的失效账号删除。
    const chosen = available.flatMap(a => {
        const old = selected?.get(a.id);
        return old && sameRemovalTarget(old, a) ? [old] : [];
    });
    const picked = new Set(chosen.map(a => a.id));
    // 曾因状态变化而取消的勾选，在任务结束或账号恢复后不能自动选回来。
    useEffect(() => {
        if (selected && !progress && chosen.length < selected.size) {
            setSelected(new Map(chosen.map(a => [a.id, a])));
        }
    }, [selected, chosen, progress]);
    const choose = (items: Account[]) => {
        setFeedback("");
        setSelected(new Map(items.map(a => [a.id, a])));
    };
    const remove = async () => {
        if (pending.current || !chosen.length) return;
        const controller = new AbortController();
        pending.current = controller;
        setFeedback("");
        setProgress("正在核对任务…");
        try {
            const { removed, skipped, failed, unverified = [] } = await removeAccounts(chosen, n => {
                if (!controller.signal.aborted) setProgress(`已处理 ${n}/${chosen.length}`);
            }, controller.signal);
            const summary = [
                `已移除 ${removed.length} 个账号`,
                skipped.length && `${skipped.length} 个状态变化或有任务，已跳过`,
                failed.length && `${failed.length} 个删除失败`,
                unverified.length && `${controller.signal.aborted ? "已停止" : "核对中断"}，剩余 ${unverified.length} 个未删除`,
            ].filter(Boolean).join("，");
            if (failed.length || unverified.length) {
                choose(chosen.filter(a => failed.includes(a.id) || unverified.includes(a.id)));
                setFeedback(summary + "。请核对剩余勾选项。");
            } else setSelected(null);
            onFinish(summary);
        } catch {
            setFeedback("暂时无法核对账号、生成或实测任务，未执行删除。请检查服务后重新确认。");
        } finally {
            pending.current = null;
            setProgress("");
        }
    };
    return <>
        {invalid.length > 0 && <Button size="small" onClick={() => choose(invalid)}>清理登录失效（{invalid.length}）</Button>}
        <Button size="small" icon={<Trash2 className="size-3.5" />} onClick={() => choose([])}>批量删除</Button>
        <Modal title="批量删除 Muse 账号" open={selected !== null} width={540} closable={!progress}
            onCancel={() => {
                if (!pending.current) return setSelected(null);
                pending.current.abort();
                setProgress("正在停止…");
            }}
            onOk={() => void remove()} okText={progress || `确认删除 ${chosen.length} 个`} cancelText={progress ? "停止后续删除" : "取消"}
            okButtonProps={{ danger: true, loading: !!progress, disabled: !!progress || !chosen.length }}
            cancelButtonProps={{ disabled: progress === "正在停止…" }}>
            <p className="mb-3 text-sm">只移除本机登录记录，不注销原账号。重新使用时需要再次登录。</p>
            <div className="flex flex-wrap items-center gap-2">
                <Button size="small" disabled={!!progress || !invalid.length} onClick={() => choose(invalid)}>仅选登录失效（{invalid.length}）</Button>
                <Button size="small" disabled={!!progress || !available.length} onClick={() => choose(available)}>全选可删除项（{available.length}）</Button>
                <Button size="small" disabled={!!progress} onClick={() => choose([])}>清空</Button>
                <span className="ml-auto text-xs">已选 {chosen.length} / {rows.length}</span>
            </div>
            <div className="my-3 max-h-[46vh] overflow-y-auto rounded-lg border border-current/10">
                {rows.map(a => {
                    const busy = active.has(a.id) || checking.has(a.id);
                    const label = a.label || a.id.slice(0, 8);
                    return <div key={a.id} className="flex items-center gap-3 border-b border-current/10 px-3 last:border-0 hover:bg-black/5 dark:hover:bg-white/5">
                        <Checkbox id={`remove-muse-${a.id}`} checked={picked.has(a.id)} disabled={busy || !!progress} aria-label={`选择 ${label}`}
                            onChange={e => choose(e.target.checked ? [...chosen, a] : chosen.filter(item => item.id !== a.id))} />
                        <label className="min-w-0 flex-1 cursor-pointer truncate py-2" title={label} htmlFor={`remove-muse-${a.id}`}>{label}</label>
                        <span className="font-mono text-xs opacity-60">{a.id.slice(0, 8)}</span>
                        <Tag color={busy ? "processing" : isMuseLoginInvalid(a) ? "error" : undefined}>
                            {active.has(a.id) ? "任务中" : checking.has(a.id) ? "操作中" : isMuseLoginInvalid(a) ? "登录失效" : a.enabled === false ? "已停用" : hasMuseNetworkIssue(a) ? "网络待确认" : a.ready ? "已登录" : "待确认"}
                        </Tag>
                    </div>;
                })}
            </div>
            <p className="text-xs opacity-70">列表包含全部分区。生成、实测或操作中的账号暂不可选。网络异常、额度用完和停用的账号不会自动勾选。</p>
            {progress && <p className="mt-2 text-xs">停止后不再提交下一项，已提交的删除无法撤回。</p>}
            {feedback && <p role="alert" className="mt-2 text-sm text-amber-600">{feedback}</p>}
        </Modal>
    </>;
}
