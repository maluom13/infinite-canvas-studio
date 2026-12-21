import { PublisherConsole } from "@/components/publisher-console";
import { aiChoices, declaredDescription, type AiChoice } from "@/services/api/publication-disclosure";
import { CreatorAccounts } from "@/components/creator-accounts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, DatePicker, Empty, Input, Modal, Select, Spin } from "antd";
import dayjs from "dayjs";
import { Check, CheckCircle2, Clock, ExternalLink, Play, RefreshCw, Search, Upload, XCircle } from "lucide-react";

import { PublicationDialog } from "@/pages/canvas/publication-dialog";
import { canSubmit, retryPlatforms, type PublisherStatus, generatePublicationCopy, publicationBrand, publicationPlatforms, publishVideoToPlatform, type PublicationCopy, type PublicationFailure, type PublicationPlatform } from "@/services/api/publication";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

type Account = PublisherStatus;
type Work = { key: string; projectId: string; projectTitle: string; node: CanvasNodeData };
type HistoryRecord = { id: string; platform: PublicationPlatform; title: string; status: "success" | "scheduled" | "failed"; message?: string; hint?: string; projectTitle?: string; at: number; attempts?: number; logId?: string; scheduledAt?: number };
type FailedPlatform = { platform: PublicationPlatform; error: string; logId?: string };
type BatchItem = {
    key: string; title: string; stage: string; failed?: boolean; done?: boolean; failedPlatforms?: FailedPlatform[];
    targets: PublicationPlatform[]; active?: PublicationPlatform; copies?: PublicationCopy[]; content?: string; projectTitle: string;
};

const platformName = (id: PublicationPlatform) => publicationPlatforms.find((platform) => platform.id === id)?.name || id;

export default function PublishPage() {
    const { message, modal } = App.useApp();
    const projects = useCanvasStore((state) => state.projects);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const [accounts, setAccounts] = useState<Account[]>([]);
    const requestId = useRef(0);
    const batchLock = useRef(false);
    const [history, setHistory] = useState<HistoryRecord[]>([]);
    const [loading, setLoading] = useState(false);
    const [batchAi,setBatchAi] = useState<AiChoice>();
    const [selected, setSelected] = useState<PublicationPlatform[]>(publicationPlatforms.map((platform) => platform.id));
    const [keyword, setKeyword] = useState("");
    const [canvasFilter, setCanvasFilter] = useState("all");
    const [checked, setChecked] = useState<Set<string>>(new Set());
    const [preview, setPreview] = useState<Work | null>(null);
    const [target, setTarget] = useState<Work | null>(null);
    const [batchItems, setBatchItems] = useState<BatchItem[] | null>(null);
    const [batchRunning, setBatchRunning] = useState(false);
    const [logView, setLogView] = useState<{ id: string; text: string } | null>(null);
    /** 有值就走平台原生定时发布，空就是立即发。 */
    const [scheduleAt, setScheduleAt] = useState<number | null>(null);

    const refreshHistory = useCallback(async () => {
        try {
            const response = await fetch("/local-publication/history");
            if (!response.ok) throw new Error();
            const data = await response.json() as { data?: HistoryRecord[] };
            setHistory(data.data || []);
        } catch {
            /* 历史读不到不影响主流程 */
        }
    }, []);

    const refreshAccounts = useCallback(async (notify = false) => {
        const request = ++requestId.current;
        setLoading(true);
        try {
            const response = await fetch("/local-publication/accounts");
            if (!response.ok) throw new Error();
            const data = await response.json() as { accounts?: Account[] };
            if (request !== requestId.current) return;
            setAccounts(data.accounts || []);
            if (notify) message.success("账号状态已刷新");
        } catch {
            if (request !== requestId.current) return;
            setAccounts([]);
            if (notify) message.error("账号状态读取失败");
        } finally {
            if (request === requestId.current) setLoading(false);
        }
    }, [message]);

    useEffect(() => {
        void refreshAccounts();
        void refreshHistory();
    }, [refreshAccounts, refreshHistory]);

    const publishingNow = accounts.some(a => ["publishing", "reviewing", "waiting"].includes(a.state || ""));
    useEffect(()=>{
        if (!batchRunning && !publishingNow) return;
        const timer = window.setInterval(()=>void refreshAccounts(),3000);
        return ()=>window.clearInterval(timer);
    },[batchRunning,publishingNow,refreshAccounts]);
    const login = async (platform: string) => {
        try {
            const response = await fetch(`/local-publication/accounts/${platform}/login`, { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "登录失败");
            message.info("已打开登录窗口，扫码后点右上角「刷新账号」");
            void refreshAccounts();
        } catch (error) {
            message.error(error instanceof Error ? error.message : "登录失败");
        }
    };

    const works = useMemo(() => {
        const list: Work[] = [];
        for (const project of projects) {
            for (const node of project.nodes) {
                if (node.type !== CanvasNodeType.Video || !node.metadata?.content) continue;
                list.push({ key: `${project.id}:${node.id}`, projectId: project.id, projectTitle: project.title, node });
            }
        }
        return list;
    }, [projects]);

    const canvasOptions = useMemo(() => {
        const ids = new Map<string, string>();
        works.forEach((work) => ids.set(work.projectId, work.projectTitle));
        return [{ value: "all", label: "全部画布" }, ...[...ids.entries()].map(([value, label]) => ({ value, label }))];
    }, [works]);

    const filtered = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        return works.filter((work) => (canvasFilter === "all" || work.projectId === canvasFilter)
            && (!query || `${work.node.title} ${work.projectTitle}`.toLowerCase().includes(query)));
    }, [works, keyword, canvasFilter]);

    const toggle = (platform: PublicationPlatform) => setSelected((current) => current.includes(platform) ? current.filter((item) => item !== platform) : [...current, platform]);
    const toggleChecked = (key: string) => setChecked((current) => {
        const next = new Set(current);
        next.has(key) ? next.delete(key) : next.add(key);
        return next;
    });
    const allChecked = filtered.length > 0 && filtered.every((work) => checked.has(work.key));
    const connectedCount = accounts.filter((account) => account.connected).length;
    const successCount = history.filter((record) => record.status === "success").length;
    const scheduledCount = history.filter((record) => record.status === "scheduled").length;

    const updateBatch = (key: string, patch: Partial<BatchItem>) => setBatchItems((current) => current ? current.map((item) => item.key === key ? { ...item, ...patch } : item) : current);

    // 生成预览和提交分开。原始目标随作品保存，失败重试只能缩小范围。
    const runBatch = async (onlyKeys?: string[]) => {
        if (batchLock.current) return;
        const items: BatchItem[] = onlyKeys
            ? (batchItems || []).filter(row => onlyKeys.includes(row.key) && row.failed).map(row => ({
                ...row, targets: retryPlatforms(row.targets, row.failedPlatforms),
                active: undefined, failed: false, failedPlatforms: undefined, stage: "等待预览",
            }))
            : works.filter(work => checked.has(work.key)).map(work => ({
                key: work.key, title: work.node.title || work.projectTitle, projectTitle: work.projectTitle,
                content: work.node.metadata?.content, targets: [...selected], stage: "等待生成文案",
            }));
        if (!items.length || !batchAi || items.some(row => !row.targets.length)) return;
        batchLock.current = true;
        setBatchRunning(true);
        setBatchItems(onlyKeys ? batchItems!.map(row => items.find(item => item.key === row.key) || row) : items);
        try {
            for (const row of items) {
                if (!row.content) {
                    updateBatch(row.key, { stage: "这个节点没有视频文件", failed: true });
                    continue;
                }
                updateBatch(row.key, { stage: "准备标题和标签…" });
                try {
                    const work = works.find(item => item.key === row.key);
                    const context = [row.title, work?.node.metadata?.prompt, row.projectTitle].filter(Boolean).join("；").slice(0, 2000) || "短视频作品";
                    const copies = row.copies || await generatePublicationCopy({ context });
                    if (row.targets.some(id => !copies.find(c => c.platform === id)?.title?.trim())) throw new Error("平台文案缺失");
                    updateBatch(row.key, { copies, stage: onlyKeys ? "请核对未成功的平台" : "等待确认" });
                } catch (error) {
                    updateBatch(row.key, { copies: undefined, stage: "文案生成失败 · " + (error instanceof Error ? error.message : "未知原因"), failed: true });
                }
            }
        } finally {
            batchLock.current = false;
            setBatchRunning(false);
        }
    };

    const prepared = (batchItems || []).filter(item => !item.failed && !item.done && item.copies?.length && item.content);
    const blocked = [...new Set(prepared.flatMap(item => item.targets))].filter(id => !canSubmit(accounts.find(a => a.platform === id)));
    const submitBatch = async () => {
        if (batchLock.current || !prepared.length || !batchAi || blocked.length) return;
        batchLock.current = true;
        setBatchRunning(true);
        try {
            for (const row of prepared) {
                const failedPlatforms: FailedPlatform[] = [];
                for (const platform of row.targets) {
                    const copy = row.copies!.find(item => item.platform === platform)!;
                    updateBatch(row.key, { active: platform, stage: "正在提交到" + platformName(platform) });
                    try {
                        await publishVideoToPlatform({ content: row.content!, platform, copy, disclosure:{ai:batchAi}, projectTitle: row.projectTitle, at: scheduleAt || undefined });
                    } catch (error) {
                        const failure = error as PublicationFailure;
                        failedPlatforms.push({ platform, error: failure.hint || failure.message || "未确认发布结果", logId: failure.logId });
                    }
                }
                const ok = row.targets.length - failedPlatforms.length;
                updateBatch(row.key, {
                    active: undefined, done: !failedPlatforms.length, failed: !!failedPlatforms.length, failedPlatforms,
                    stage: (scheduleAt ? "已预约 " : "已提交 ") + ok + " 个平台" + (failedPlatforms.length ? " · 请核对未成功的平台" : ""),
                });
            }
        } finally {
            batchLock.current = false;
            setBatchRunning(false);
            void refreshHistory();
            void refreshAccounts();
        }
    };

    const confirmBatch = () => {
        modal.confirm({
            title: scheduleAt ? "确认批量预约" : "确认批量发布",
            content: "共 " + prepared.length + " 条作品，仅提交预览中列出的平台。请核对平台作品列表和审核中作品，确认没有重复。"
                + (scheduleAt ? "预约时间为 " + dayjs(scheduleAt).format("MM-DD HH:mm") : ""),
            okText: scheduleAt ? "确认预约" : "确认发布", cancelText: "返回核对",
            onOk: () => void submitBatch(),
        });
    };

    const openLog = async (id: string) => {
        setLogView({ id, text: "读取中…" });
        try {
            const response = await fetch(`/local-publication/logs/${id}`);
            const data = await response.json() as { text?: string; error?: string };
            setLogView({ id, text: data.text || data.error || "日志为空" });
        } catch {
            setLogView({ id, text: "日志读取失败，文件可能已被清理" });
        }
    };

    const failedKeys = (batchItems || []).filter((item) => item.failed).map((item) => item.key);

    return (
        <main className="h-full overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] text-stone-950 dark:bg-[radial-gradient(rgba(245,245,244,.12)_1px,transparent_1px)] dark:text-stone-100">
            <div className="mx-auto max-w-6xl px-6 py-8">
                <section className="relative overflow-hidden rounded-3xl border border-stone-200 bg-gradient-to-br from-stone-900 via-stone-900 to-stone-800 p-7 text-stone-100 shadow-xl dark:border-stone-700">
                    <div className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-gradient-to-br from-emerald-400/20 via-orange-400/10 to-rose-500/20 blur-2xl" />
                    <div className="relative flex flex-wrap items-end justify-between gap-6">
                        <div>
                            <div className="text-[11px] uppercase tracking-[0.2em] text-stone-400">Publish Center</div>
                            <h1 className="mt-1 text-4xl font-semibold tracking-normal">自动发布</h1>
                            <p className="mt-2 max-w-xl text-sm leading-6 text-stone-400">登录一次，之后选作品就能自动生成标题和标签，发布到视频号、快手、抖音。</p>
                        </div>
                        <div className="flex gap-6">
                            <Stat label="可发布作品" value={works.length} />
                            <Stat label="已登录平台" value={`${connectedCount}/3`} />
                            <Stat label="成功发布" value={successCount} />
                            <Stat label="已预约" value={scheduledCount} />
                        </div>
                    </div>
                </section>

                <section className="mt-7">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-base font-semibold">1. 发布状态与账号</h2>
                        <Button size="small" icon={<RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />} onClick={() => { void refreshAccounts(true); void refreshHistory(); }}>{loading ? "刷新中" : "刷新账号"}</Button>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-3">
                        {publicationPlatforms.map((platform) => {
                            const account = accounts.find((item) => item.platform === platform.id);
                            const connected = Boolean(account?.connected);
                            const expired = Boolean(account?.expired) || account?.state === "expired";
                            const active = selected.includes(platform.id);
                            const brand = publicationBrand[platform.id];
                            const latest = history.find(record => record.platform === platform.id);
                            const badge = account?.state === "reviewing" ? "核对中" : account?.state === "waiting" ? "等扫码" : account?.state==="publishing" ? "发布中" : expired ? "登录失效" : connected ? "已登录" : "未登录";
                            return (
                                <div key={platform.id} className="relative overflow-hidden rounded-2xl border-2 p-4 transition" style={{ borderColor: expired ? "#dc2626" : active ? brand.color : "rgba(120,113,108,.24)", background: expired ? "rgba(220,38,38,.06)" : active ? brand.tint : "transparent" }}>
                                    <button type="button" onClick={() => toggle(platform.id)} aria-pressed={active} className="flex w-full items-start gap-3 text-left">
                                        <span className="grid size-11 shrink-0 place-items-center rounded-xl text-base font-bold text-white shadow-sm" style={{ background: brand.color }}>{platform.name.slice(0, 1)}</span>
                                        <span className="min-w-0 flex-1">
                                            <span className="flex items-center gap-2">
                                                <span className="text-lg font-semibold leading-snug">{platform.name}</span>
                                                <span className="rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ background: expired ? "rgba(220,38,38,.14)" : connected ? `${brand.color}22` : "rgba(120,113,108,.14)", color: expired ? "#dc2626" : connected ? brand.color : "rgb(120,113,108)" }}>{badge}</span>
                                            </span>
                                            <span className="mt-1 block text-xs text-stone-500 dark:text-stone-400">{account?.message || "请刷新账号状态"}</span>
                                        </span>
                                        <span className="grid size-5 shrink-0 place-items-center rounded-full border-2" style={{ borderColor: active ? brand.color : "rgba(120,113,108,.45)", background: active ? brand.color : "transparent" }}>
                                            {active ? <Check className="size-3 text-white" strokeWidth={3} /> : null}
                                        </span>
                                    </button>
                                    <div className="mt-3 flex flex-wrap items-center gap-2">
                                        <Button size="small" danger={expired} disabled={["publishing","reviewing","waiting"].includes(account?.state || "")} onClick={() => void login(platform.id)}>{expired ? "重新扫码" : connected ? "重新登录" : "扫码登录"}</Button>
                                        <PublisherConsole platform={platform.id} account={account} refresh={() => void refreshAccounts()} />
                                        <a className="inline-flex items-center gap-1 text-xs underline opacity-60 transition hover:opacity-100" href={platform.url} target="_blank" rel="noreferrer"><ExternalLink className="size-3" />普通浏览器</a>
                                    </div>
                                    {latest && <div className="mt-3 border-t border-current/10 pt-2 text-xs leading-5">
                                        <div className="opacity-65">最近一次 · {dayjs(latest.at).format("MM-DD HH:mm")} · {latest.status === "success" ? "已提交" : latest.status === "scheduled" ? "已预约" : "未确认成功"}</div>
                                        <p className="truncate" title={latest.title}>{latest.title}</p>
                                        {latest.status === "failed" && <p className="break-words text-red-500">{latest.hint || latest.message || "请核对创作者后台"}</p>}
                                    </div>}
                                </div>
                            );
                        })}
                    </div>
                    <p className="mt-2 text-xs text-stone-500 dark:text-stone-500">点击卡片选择平台。「浏览器核对」沿用本机保存的登录会话，关闭独立窗口后可继续发布。</p>
                    <CreatorAccounts />
                </section>

                <section className="mt-8">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-base font-semibold">2. 选择作品</h2>
                        <span className="text-xs text-stone-500 dark:text-stone-400">共 {works.length} 个视频 · 已选 {selected.length} 个平台</span>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Input allowClear prefix={<Search className="size-4 text-stone-400" />} placeholder="搜索作品或画布" value={keyword} onChange={(event) => setKeyword(event.target.value)} className="!w-60" />
                        <Select value={canvasFilter} onChange={setCanvasFilter} options={canvasOptions} className="!w-44" />
                        <Button size="small" onClick={() => setChecked(allChecked ? new Set() : new Set(filtered.map((work) => work.key)))}>{allChecked ? "取消全选" : "全选"}</Button>
                        <span className="text-xs text-stone-500 dark:text-stone-400">已勾选 {checked.size}</span>
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                            <Select aria-label="批量 AI 声明" placeholder="批量 AI 声明（必选）" className="min-w-48" options={[...aiChoices]} disabled={batchRunning} value={batchAi} onChange={setBatchAi}/>
                            <DatePicker
                                showTime={{ format: "HH:mm", minuteStep: 5 }}
                                format="MM-DD HH:mm"
                                placeholder="定时发布（可选）"
                                value={scheduleAt ? dayjs(scheduleAt) : null}
                                disabledDate={(current) => current.endOf("day").valueOf() < Date.now()}
                                onChange={(value) => setScheduleAt(value ? value.valueOf() : null)}
                                allowClear
                                disabled={batchRunning}
                                className="!w-40"
                            />
                            <Button type="primary" icon={scheduleAt ? <Clock className="size-4" /> : <Upload className="size-4" />} disabled={!batchAi || !checked.size || !selected.length || batchRunning} loading={batchRunning} onClick={() => void runBatch()}>生成批量预览</Button>
                        </div>
                    </div>
                    {!hydrated ? (
                        <div className="grid place-items-center py-16"><Spin /></div>
                    ) : filtered.length ? (
                        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {filtered.map((work) => {
                                const isChecked = checked.has(work.key);
                                const width = work.node.width;
                                const height = work.node.height;
                                return (
                                    <div key={work.key} className={`group overflow-hidden rounded-2xl border bg-white/70 transition hover:-translate-y-0.5 hover:shadow-xl dark:bg-stone-900/70 ${isChecked ? "border-stone-900 dark:border-stone-100" : "border-stone-200 dark:border-stone-800"}`}>
                                        <div className="relative aspect-video cursor-pointer overflow-hidden bg-stone-900" onClick={() => setPreview(work)}>
                                            <video src={`${work.node.metadata!.content}#t=0.1`} muted playsInline preload="metadata" className="size-full object-cover transition duration-300 group-hover:scale-[1.03]" />
                                            <div className="absolute inset-0 grid place-items-center bg-black/0 opacity-0 transition group-hover:bg-black/25 group-hover:opacity-100">
                                                <span className="grid size-10 place-items-center rounded-full bg-white/90 text-stone-900 shadow"><Play className="size-4" /></span>
                                            </div>
                                            <button
                                                type="button"
                                                aria-pressed={isChecked}
                                                onClick={(event) => { event.stopPropagation(); toggleChecked(work.key); }}
                                                className="absolute left-2 top-2 grid size-6 place-items-center rounded-full border-2 transition"
                                                style={{ borderColor: isChecked ? "#fff" : "rgba(255,255,255,.8)", background: isChecked ? "#fff" : "rgba(0,0,0,.25)" }}
                                                title={isChecked ? "取消选择" : "选择这个作品"}
                                            >
                                                {isChecked ? <Check className="size-3.5 text-stone-900" strokeWidth={3} /> : null}
                                            </button>
                                            {width && height ? <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-medium text-white">{width}×{height}</span> : null}
                                        </div>
                                        <div className="p-3">
                                            <div className="truncate text-sm font-semibold" title={work.node.title}>{work.node.title || "未命名视频"}</div>
                                            <div className="mt-0.5 truncate text-xs text-stone-500 dark:text-stone-400">{work.projectTitle}</div>
                                            <Button type="primary" className="mt-3 w-full" icon={<Upload className="size-4" />} disabled={!selected.length} onClick={() => setTarget(work)}>发布</Button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="py-16"><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={works.length ? "没有匹配的作品" : "还没有可发布的视频，先去画布里生成一个"} /></div>
                    )}
                </section>

                <section className="mt-10">
                    <div className="flex items-baseline justify-between gap-2">
                        <h2 className="text-base font-semibold">3. 发布记录</h2>
                        <span className="text-xs text-stone-500 dark:text-stone-400">最近 {history.length} 条</span>
                    </div>
                    {history.length ? (
                        <div className="mt-3 divide-y divide-stone-200 overflow-hidden rounded-2xl border border-stone-200 dark:divide-stone-800 dark:border-stone-800">
                            {history.slice(0, 10).map((record) => {
                                const brand = publicationBrand[record.platform];
                                const meta = record.status === "success"
                                    ? { label: "成功", color: "#16a34a", icon: <CheckCircle2 className="size-3.5" /> }
                                    : record.status === "scheduled"
                                        ? { label: "已预约", color: "#2563eb", icon: <Clock className="size-3.5" /> }
                                        : { label: "失败", color: "#dc2626", icon: <XCircle className="size-3.5" /> };
                                return (
                                    <div key={record.id} className="flex items-start gap-3 bg-white/60 px-4 py-3 dark:bg-stone-900/60">
                                        <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ background: brand.color }} />
                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-sm font-medium">{record.title}</div>
                                            <div className="truncate text-xs text-stone-500 dark:text-stone-400">{platformName(record.platform)}{record.projectTitle ? ` · ${record.projectTitle}` : ""}{record.status === "scheduled" && record.scheduledAt ? ` · 预约 ${dayjs(record.scheduledAt).format("MM-DD HH:mm")}` : ""}{record.attempts && record.attempts > 1 ? ` · 尝试 ${record.attempts} 次` : ""}</div>
                                            {record.status === "failed" && record.hint ? <div className="mt-1 line-clamp-2 text-[11px] leading-4 text-red-500/90">{record.hint}</div> : null}
                                        </div>
                                        {record.logId ? <button type="button" onClick={() => void openLog(record.logId!)} className="mt-0.5 shrink-0 text-[11px] underline opacity-60 transition hover:opacity-100">日志</button> : null}
                                        <span className="flex shrink-0 items-center gap-1 text-xs" style={{ color: meta.color }}>
                                            {meta.icon}
                                            {meta.label}
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1 text-[11px] text-stone-400"><Clock className="size-3" />{new Date(record.at).toLocaleString("zh-CN", { hour12: false })}</span>
                                    </div>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="mt-3 rounded-2xl border border-dashed border-stone-300 py-10 text-center text-sm text-stone-500 dark:border-stone-700 dark:text-stone-400">还没有发布记录，发布成功后会出现在这里。</div>
                    )}
                </section>
            </div>

            {target ? <PublicationDialog key={`${target.projectId}:${target.node.id}`} node={target.node} projectId={target.projectId} platforms={selected} onClose={() => { setTarget(null); void refreshHistory(); void refreshAccounts(); }} /> : null}

            <Modal title="批量发布预览与进度" open={Boolean(batchItems)} closable={!batchRunning} keyboard={!batchRunning}
                onCancel={() => { if (!batchRunning) setBatchItems(null); }} mask={{ closable: !batchRunning }}
                footer={batchRunning ? null : <div className="flex flex-wrap justify-end gap-2">
                    {failedKeys.length ? <Button onClick={() => void runBatch(failedKeys)}>重新预览失败项（{failedKeys.length}）</Button> : null}
                    <Button onClick={() => setBatchItems(null)}>关闭</Button>
                    {!!prepared.length && <Button type="primary" disabled={!!blocked.length} onClick={confirmBatch}>{scheduleAt ? "确认预约" : "确认发布"}（{prepared.length}）</Button>}
                </div>}>
                <p className="mb-2 text-xs">整批声明 · {aiChoices.find(choice => choice.value === batchAi)?.label}　{scheduleAt ? dayjs(scheduleAt).format("MM-DD HH:mm") : "确认后立即提交"}</p>
                {!!blocked.length && <p className="mb-2 text-xs text-amber-600">
                    请先登录或结束窗口操作 · {blocked.map(platformName).join("、")}
                    <Button type="link" size="small" onClick={() => void refreshAccounts()}>刷新状态</Button>
                    {blocked.map(id => <Button key={id} type="link" size="small" onClick={() => void login(id)}>{platformName(id)}登录</Button>)}
                </p>}
                <div className="max-h-[50vh] space-y-2 overflow-y-auto">
                    {(batchItems || []).map((item) => (
                        <div key={item.key} className="flex items-start gap-3 rounded-lg border border-stone-200 px-3 py-2 dark:border-stone-800">
                            <span className="mt-0.5 grid size-5 shrink-0 place-items-center">
                                {item.failed ? <XCircle className="size-4 text-red-500" /> : item.done ? <CheckCircle2 className="size-4 text-emerald-500" /> : batchRunning ? <Spin size="small" /> : <Clock className="size-4 text-stone-400" />}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-medium">{item.title}</div>
                                <div className={`text-xs ${item.failed ? "text-red-500" : "text-stone-500 dark:text-stone-400"}`}>{item.stage}</div>
                                {item.active && <div className="text-xs">{accounts.find(a => a.platform === item.active && a.state === "publishing")?.message}</div>}
                                {!item.done && item.content && item.copies && <div className="mt-2 space-y-2 text-xs">
                                    <video className="max-h-44 w-full rounded-lg bg-black" controls preload="metadata" src={item.content} />
                                    {item.copies.filter(copy => item.targets.includes(copy.platform)).map(copy => <div key={copy.platform}>
                                        <strong>{platformName(copy.platform)} · {copy.title}</strong>
                                        <p className="whitespace-pre-wrap break-words opacity-80">{declaredDescription(copy.description, { ai: batchAi })}</p>
                                        <p className="text-blue-500">{copy.tags.map(tag => "#" + tag).join(" ")}</p>
                                    </div>)}
                                </div>}
                                {item.failedPlatforms?.length ? (
                                    <div className="mt-1 space-y-0.5">
                                        {item.failedPlatforms.map((failure) => (
                                            <div key={failure.platform} className="text-[11px] leading-4 text-red-500/90">
                                                {platformName(failure.platform)}：{failure.error}
                                                {failure.logId ? <button type="button" onClick={() => void openLog(failure.logId!)} className="ml-1 underline opacity-70 hover:opacity-100">日志</button> : null}
                                                <PublisherConsole platform={failure.platform} account={accounts.find(a => a.platform === failure.platform)} disabled={batchRunning} refresh={() => void refreshAccounts()} />
                                            </div>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    ))}
                </div>
                {batchRunning ? <p className="mt-3 text-xs text-stone-500">处理中，请勿关闭页面。提交结果不明时请先核对平台作品列表。</p> : null}
            </Modal>

            <Modal title={preview?.node.title || "作品预览"} open={Boolean(preview)} onCancel={() => setPreview(null)} footer={null} width={760} destroyOnHidden>
                {preview ? <video src={preview.node.metadata?.content} controls autoPlay className="max-h-[70vh] w-full rounded-lg bg-black" /> : null}
            </Modal>

            <Modal title={`发布日志 · ${logView?.id || ""}`} open={Boolean(logView)} onCancel={() => setLogView(null)} footer={null} width={880}>
                <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap rounded-lg bg-stone-950 p-3 text-[11px] leading-5 text-stone-200">{logView?.text}</pre>
            </Modal>
        </main>
    );
}

function Stat({ label, value }: { label: string; value: number | string }) {
    return (
        <div>
            <div className="text-2xl font-semibold tracking-tight">{value}</div>
            <div className="mt-0.5 text-[11px] text-stone-400">{label}</div>
        </div>
    );
}
