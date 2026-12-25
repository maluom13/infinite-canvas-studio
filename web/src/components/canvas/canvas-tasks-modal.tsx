import { Button, Modal, Tag } from "antd";
import { AlertTriangle, CheckCircle2, Clock3, Film, Loader2, PauseCircle } from "lucide-react";
import { canvasTaskTitle, type CanvasTask, type CanvasTaskGroups } from "@/lib/canvas/canvas-tasks";
import { toChineseErrorMessage } from "@/services/api/api-error";
import type { CanvasNodeData } from "@/types/canvas";
import type { RemakeJob } from "../../../local/remake-types";

type Props = {
    onQueue: () => void;
    queueCount: number;
    open: boolean;
    onClose: () => void;
    tasks: CanvasTaskGroups;
    inputs: Map<string, CanvasNodeData[]>;
    onResume: (job: RemakeJob) => void;
    onDelete: (job: RemakeJob) => void;
    onFilm: (job: RemakeJob) => void;
    onFrames: (job: RemakeJob) => void;
    onLocate: (nodeId: string) => void;
};

const JOB_STATES: Record<string, { text: string; color: string; icon: React.ReactNode }> = {
    completed: { text: "已完成", color: "success", icon: <CheckCircle2 className="size-3.5" /> },
    paused: { text: "已暂停", color: "warning", icon: <PauseCircle className="size-3.5" /> },
    queued: { text: "排队中", color: "processing", icon: <Clock3 className="size-3.5" /> },
    splitting: { text: "拆段中", color: "processing", icon: <Loader2 className="size-3.5 animate-spin" /> },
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

export function CanvasTasksModal(props: Props) {
    return (
        <Modal title="画布任务" open={props.open} onCancel={props.onClose} footer={null} width={620} destroyOnHidden>
            <TaskList {...props} />
        </Modal>
    );
}

function TaskList(props: Props) {
    const { onQueue, queueCount, tasks, onLocate } = props;
    const { running, paused, failed, completed } = tasks;
    const pending = running.length + paused.length + failed.length;
    const renderTask = (task: CanvasTask) => "node" in task
        ? <NodeRow key={task.node.id} node={task.node} title={canvasTaskTitle(task.node, props.inputs.get(task.node.id))} onLocate={onLocate} />
        : <RemakeCard key={task.job.id} task={task} actions={props} />;

    return (
        <>
            <div className="flex flex-wrap items-center gap-2 pb-3 pt-1 text-xs" aria-live="polite">
                <Tag color={running.length ? "processing" : "default"}>进行中 {running.length}</Tag>
                <Tag color={paused.length ? "warning" : "default"}>已暂停 {paused.length}</Tag>
                <Tag color={failed.length ? "error" : "default"}>失败 {failed.length}</Tag>
                <div className="ml-auto">
                    <Button type="link" size="small" onClick={onQueue}>
                        批量出片{queueCount ? " · " + queueCount + " 项待处理" : ""} · 查看队列 →
                    </Button>
                </div>
            </div>
            {running.length > 0 && (
                <section aria-label="进行中的任务" className="mb-3 max-h-[32vh] space-y-2 overflow-y-auto pr-1 [overflow-anchor:none]">
                    {running.map(renderTask)}
                </section>
            )}
            <div className={running.length ? "max-h-[26vh] overflow-y-auto pr-1" : "max-h-[52vh] overflow-y-auto pr-1"}>
                {paused.length > 0 && <section aria-label="已暂停的任务" className="mb-3 space-y-2">{paused.map(renderTask)}</section>}
                {failed.length > 0 && <section aria-label="失败的任务" className="mb-3 space-y-2">{failed.map(renderTask)}</section>}
                {completed.length > 0 && (
                    <details open={!pending}>
                        <summary className="cursor-pointer py-2 text-xs font-medium opacity-75">已完成 · {completed.length}</summary>
                        <div className="space-y-1.5">{completed.map(renderTask)}</div>
                    </details>
                )}
                {!pending && !completed.length && <div className="py-6 text-center text-sm opacity-60">当前画布还没有生成任务</div>}
            </div>
        </>
    );
}

const NODE_LABELS: Record<string, string> = { video: "视频", image: "图片", audio: "音频", text: "文本", config: "配置" };

function NodeRow({ node, title, onLocate }: { node: CanvasNodeData; title: string; onLocate: Props["onLocate"] }) {
    const meta = node.metadata;
    const loading = meta?.status === "loading";
    const waiting = loading && meta.videoTaskId && meta.videoResumeDay;
    const failed = meta?.status === "error";
    const taskId = meta?.videoTaskId || meta?.images?.map((image) => image.taskId).filter(Boolean).join("、");
    const type = NODE_LABELS[node.type] || "内容";
    const video = node.type === "video";
    const resolution = meta?.vquality?.match(/^(\d+)p?$/i)?.[1];
    const info = [
        video && meta?.seconds && `${meta.seconds} 秒`,
        video && resolution && `${resolution}p`,
        meta?.model?.split("::").pop(),
        !loading && !failed && (meta?.generationAccountLabel || meta?.generationAccountId),
        waiting && `${waiting} 自动尝试恢复`,
    ].filter(Boolean).join(" · ");
    const error = failed && meta?.errorDetails ? toChineseErrorMessage(meta.errorDetails) : "";

    return (
        <div className={`rounded-lg border px-3 py-2 ${loading && !waiting ? "border-blue-500/40 bg-blue-500/5" : "border-current/10"}`}>
            <div className="flex items-center gap-2 text-sm">
                <div className="min-w-0 flex-1">
                    <div className="truncate font-medium" title={title}>{title || `${type}生成`}</div>
                    <div className="flex items-center gap-2 text-xs opacity-60">
                        {info && <span className="min-w-0 truncate" title={info}>{info}</span>}
                        {taskId && <span className="max-w-[45%] truncate font-mono text-[11px]" title={taskId}>{taskId}</span>}
                    </div>
                </div>
                {waiting ? <Tag color="warning">等待额度</Tag> : loading ? (
                    <Tag color="processing">
                        <span className="flex items-center gap-1"><Loader2 className="size-3.5 animate-spin" />{type}生成中</span>
                    </Tag>
                ) : failed ? <Tag color="error">{type}失败</Tag> : <Tag>{type}已完成</Tag>}
                <Button size="small" type="text" onClick={() => onLocate(node.id)}>定位</Button>
            </div>
            {error && (
                <details className="mt-1 text-xs">
                    <summary className="cursor-pointer break-all text-red-500">{firstLine(error)}</summary>
                    <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-all rounded-md p-2 text-[11px] leading-4 opacity-80">{error}</pre>
                </details>
            )}
        </div>
    );
}

function RemakeCard({ task, actions }: { task: Extract<CanvasTask, { job: RemakeJob }>; actions: Props }) {
    const { job, source, segment } = task;
    const { onLocate, onFrames, onResume, onFilm, onDelete } = actions;
    const state = jobState(job.state);
    const total = job.segments.length;
    const done = job.segments.filter((segment) => segment.state === "completed").length;
    const hasFailed = job.segments.some((segment) => segment.state === "failed");
    const needsAnalysis = job.segments.some((segment) => segment.state === "pending" && !segment.faceAnalysis);
    const error = toChineseErrorMessage(job.error, "后台任务已暂停，可点击继续分析。");
    const percent = total ? Math.round((done / total) * 100) : 0;
    return (
        <div className="rounded-xl border border-current/10 p-3">
            <div className="flex flex-wrap items-center gap-2">
                <Film className="size-4 opacity-70" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium" title={source?.title || undefined}>
                    后台拆段复刻{source?.title && ` · ${source.title}`}
                </span>
                <Tag color={state.color}>
                    <span className="flex items-center gap-1">{state.icon}{state.text}</span>
                </Tag>
                <span className="text-xs opacity-60">
                    {total ? `${done}/${total} 段` : "还没切出片段"}
                </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] opacity-75">
                <span>{shortTime(job.createdAt) || "时间未知"}</span>
                <span>·</span>
                <span className="font-mono">#{job.id.slice(0, 6)}</span>
                {job.model ? <span>· {job.model}</span> : null}
                {job.state !== "completed" && job.state !== "paused" && <span>· 可关闭页面</span>}
                <div className="ml-auto flex max-w-full flex-wrap justify-end gap-1.5">
                    {segment && <Button size="small" onClick={() => onLocate(segment.id)}>定位片段</Button>}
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

            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-current/10">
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
                    <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md p-2 text-[11px] leading-4 opacity-80">{error}</pre>
                </details>
            ) : null}
            {job.state === "paused" && total > done && !job.error ? <div className="mt-2 text-[11px] opacity-60">已完成片段不会重复提交，继续后只处理未完成片段。</div> : null}
        </div>
    );
}
