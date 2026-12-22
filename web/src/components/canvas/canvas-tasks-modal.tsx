import { Button, Modal, Tag } from "antd";
import { AlertTriangle, CheckCircle2, Clock3, Film, Loader2, PauseCircle } from "lucide-react";
import { toChineseErrorMessage } from "@/services/api/api-error";

/**
 * 画布任务面板。
 *
 * 以前这里是一坨：长说明 + 原始报错 + 一堆按钮挤在一起，任务多了完全看不清谁在跑、谁卡住。
 * 现在按来源分两块（后台拆段复刻 / 生成节点），每张卡片只留「状态 + 进度 + 一个主操作」，
 * 报错默认折叠成一行，需要时再展开。
 */

export type CanvasTaskJob = {
    id: string;
    /** 来源视频节点 id：用来显示「这条任务是哪个视频的」，不然所有卡片都叫「拆段复刻」 */
    sourceId?: string;
    state?: string;
    model?: string;
    error?: string;
    createdAt?: string | number;
    segments: Array<{ state?: string; start?: number; end?: number; faceAnalysis?: unknown }>;
};

export type CanvasTaskNode = {
    id: string;
    title?: string;
    metadata?: {
        status?: string;
        errorDetails?: string;
        videoTaskId?: string;
        images?: Array<{ taskId?: string }>;
        backgroundRemakeId?: string;
    };
};

type Props = {
    onQueue: () => void;
    queueCount: number;
    open: boolean;
    onClose: () => void;
    jobs: CanvasTaskJob[];
    nodes: CanvasTaskNode[];
    onResume: (job: CanvasTaskJob) => void;
    onDelete: (job: CanvasTaskJob) => void;
    onFilm: (job: CanvasTaskJob) => void;
    onFrames: (job: CanvasTaskJob) => void;
    onLocate: (nodeId: string) => void;
};

const JOB_STATES: Record<string, { text: string; color: string; icon: React.ReactNode }> = {
    completed: { text: "已完成", color: "success", icon: <CheckCircle2 className="size-3.5" /> },
    paused: { text: "已暂停", color: "warning", icon: <PauseCircle className="size-3.5" /> },
    running: { text: "生成中", color: "processing", icon: <Loader2 className="size-3.5 animate-spin" /> },
    uploading: { text: "上传中", color: "processing", icon: <Loader2 className="size-3.5 animate-spin" /> },
};

function jobState(state?: string) {
    return JOB_STATES[state || ""] || { text: state || "未知", color: "default", icon: <Clock3 className="size-3.5" /> };
}

function shortTime(value?: string | number) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function firstLine(text?: string) {
    if (!text) return "";
    const line = text.split(/\r?\n/).find((item) => item.trim()) || "";
    return line.length > 120 ? `${line.slice(0, 120)}…` : line;
}

export function CanvasTasksModal({ onQueue, queueCount, open, onClose, jobs, nodes, onResume, onDelete, onFilm, onFrames, onLocate }: Props) {
    const activeNodes = nodes.filter(
        (node) => node.metadata?.status === "loading" || node.metadata?.status === "error" || node.metadata?.videoTaskId || node.metadata?.images?.some((image) => image.taskId),
    );
    const running = jobs.filter((job) => job.state && job.state !== "completed" && job.state !== "paused").length + activeNodes.filter((node) => node.metadata?.status === "loading").length;
    const paused = jobs.filter((job) => job.state === "paused").length;
    const failed = activeNodes.filter((node) => node.metadata?.status === "error").length;

    return (
        <Modal title="画布任务" open={open} onCancel={onClose} footer={null} width={620}>
            <button type="button" onClick={onQueue} className="mb-4 flex w-full items-center justify-between rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-left hover:bg-blue-500/20"><span className="font-medium">批量出片{queueCount ? " · " + queueCount + " 项待处理" : ""}</span><span className="text-xs text-blue-500">查看队列 →</span></button>
            <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full bg-stone-100 px-2 py-0.5 dark:bg-stone-800">进行中 {running}</span>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">已暂停 {paused}</span>
                <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-600 dark:bg-red-950/40 dark:text-red-300">失败 {failed}</span>
                <span className="ml-auto opacity-50">后台拆段任务可关闭页面</span>
            </div>

            {jobs.length ? (
                <section className="mb-4">
                    <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold opacity-70">
                        <Film className="size-3.5" />后台拆段复刻
                    </div>
                    <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                        {jobs.map((job) => {
                            const state = jobState(job.state);
                            const total = job.segments.length;
                            const done = job.segments.filter((segment) => segment.state === "completed").length;
                            const hasFailed = job.segments.some((segment) => segment.state === "failed");
                            const needsAnalysis = job.segments.some((segment) => segment.state === "pending" && !segment.faceAnalysis);
                            const error = toChineseErrorMessage(job.error, "后台任务已暂停，可点击继续分析。");
                            const source = job.sourceId ? nodes.find((node) => node.id === job.sourceId) : undefined;
                            const percent = total ? Math.round((done / total) * 100) : 0;
                            return (
                                <div key={job.id} className="rounded-xl border border-stone-200 p-3 dark:border-stone-800">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={source?.title || undefined}>
                                            {source?.title || "拆段复刻"}
                                        </span>
                                        <Tag color={state.color} className="m-0 inline-flex items-center gap-1">
                                            {state.icon}
                                            {state.text}
                                        </Tag>
                                        <span className="text-xs opacity-60">
                                            {total ? `${done}/${total} 段` : "还没切出片段"}
                                        </span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] opacity-45">
                                        <span>{shortTime(job.createdAt) || "时间未知"}</span>
                                        <span>·</span>
                                        <span className="font-mono">#{job.id.slice(0, 6)}</span>
                                        {job.model ? <span>· {job.model}</span> : null}
                                        {source ? <span>· 来自画布视频「{source.title || source.id.slice(0, 8)}」</span> : null}
                                        <div className="ml-auto flex gap-1.5">
                                            {source ? (
                                                <Button size="small" onClick={() => onLocate(source.id)}>
                                                    定位视频
                                                </Button>
                                            ) : null}
                                            {total ? (
                                                <Button size="small" onClick={() => onFrames(job)}>
                                                    抽帧验片
                                                </Button>
                                            ) : null}
                                            {job.state === "paused" ? (
                                                <Button size="small" type="primary" onClick={() => onResume(job)}>
                                                    {hasFailed ? "重试失败段" : needsAnalysis ? "继续分析" : "继续生成"}
                                                </Button>
                                            ) : null}
                                            {job.segments.length > 0 && job.segments.every((segment) => segment.state === "completed") ? (
                                                <Button size="small" onClick={() => onFilm(job)}>
                                                    拼成成片
                                                </Button>
                                            ) : null}
                                            <Button size="small" danger onClick={() => onDelete(job)}>
                                                删除
                                            </Button>
                                        </div>
                                    </div>

                                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100 dark:bg-stone-800">
                                        <div className="h-full rounded-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
                                    </div>

                                    {job.error ? (
                                        <details className="mt-2 text-xs">
                                            <summary className="cursor-pointer list-none text-red-500">
                                                <span className="inline-flex items-center gap-1">
                                                    <AlertTriangle className="size-3.5" />
                                                    {firstLine(error)}
                                                </span>
                                            </summary>
                                            <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/5 p-2 text-[11px] leading-4 opacity-80 dark:bg-white/5">{error}</pre>
                                        </details>
                                    ) : null}
                                    {job.state === "paused" && total > done && !job.error ? <div className="mt-2 text-[11px] opacity-60">已完成片段不会重复提交，继续后只处理未完成片段。</div> : null}
                                </div>
                            );
                        })}
                    </div>
                </section>
            ) : null}

            <section>
                <div className="mb-2 text-xs font-semibold opacity-70">生成节点</div>
                {activeNodes.length ? (
                    <div className="max-h-[36vh] space-y-1.5 overflow-y-auto pr-1">
                        {activeNodes.map((node) => {
                            const status = node.metadata?.status;
                            const taskId = node.metadata?.videoTaskId || node.metadata?.images?.map((image) => image.taskId).filter(Boolean).join("、");
                            return (
                                <div key={node.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-200 px-3 py-2 text-sm dark:border-stone-800">
                                    <span className="min-w-0 flex-1 truncate">{node.title || "生成节点"}</span>
                                    {status === "loading" ? (
                                        <Tag color="processing" className="m-0">进行中</Tag>
                                    ) : status === "error" ? (
                                        <Tag color="error" className="m-0">失败</Tag>
                                    ) : (
                                        <Tag className="m-0">已完成</Tag>
                                    )}
                                    <span className="max-w-[40%] truncate font-mono text-[11px] opacity-45" title={taskId || undefined}>
                                        {taskId || (node.metadata?.backgroundRemakeId ? "见上方后台任务" : "无任务号")}
                                    </span>
                                    <Button size="small" type="text" onClick={() => onLocate(node.id)}>
                                        定位
                                    </Button>
                                    {node.metadata?.errorDetails ? (
                                        <details className="w-full text-xs">
                                            <summary className="cursor-pointer text-red-500">{firstLine(toChineseErrorMessage(node.metadata.errorDetails))}</summary>
                                            <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/5 p-2 text-[11px] leading-4 opacity-80 dark:bg-white/5">{toChineseErrorMessage(node.metadata.errorDetails)}</pre>
                                        </details>
                                    ) : null}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="rounded-lg border border-dashed border-stone-200 py-6 text-center text-xs opacity-55 dark:border-stone-800">
                        当前没有进行中或失败的生成节点
                    </div>
                )}
            </section>
        </Modal>
    );
}
