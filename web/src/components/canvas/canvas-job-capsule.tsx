import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Crosshair, FastForward, Loader2, X } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useCanvasJobsStore, type CanvasJobItem } from "@/stores/canvas/use-canvas-jobs-store";
import { useThemeStore } from "@/stores/use-theme-store";

function formatElapsed(startedAt: number, finishedAt?: number, now = Date.now()) {
    const secs = Math.max(0, Math.floor(((finishedAt || now) - startedAt) / 1000));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

export function CanvasJobCapsule({ onLocate }: { onLocate: (nodeId: string) => void }) {
    const jobs = useCanvasJobsStore((state) => state.jobs);
    const dismissJob = useCanvasJobsStore((state) => state.dismissJob);
    const clearFinished = useCanvasJobsStore((state) => state.clearFinished);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [expanded, setExpanded] = useState(false);
    const [now, setNow] = useState(() => Date.now());

    const hasRunning = jobs.some((item) => item.status === "running");
    useEffect(() => {
        if (!hasRunning) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [hasRunning]);

    if (!jobs.length) return null;

    const primary = jobs.find((item) => item.status === "running") || jobs[0];
    const extraCount = jobs.length - 1;

    return (
        <div
            className="pointer-events-auto absolute bottom-22 right-5 z-40 w-[372px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border shadow-xl backdrop-blur-xl transition-all"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <JobRow
                job={primary}
                now={now}
                theme={theme}
                onLocate={onLocate}
                onDismiss={() => dismissJob(primary.id)}
                trailing={
                    extraCount > 0 ? (
                        <button
                            type="button"
                            onClick={() => setExpanded((value) => !value)}
                            className="inline-flex h-6 items-center gap-0.5 rounded-md px-1.5 text-[11px] font-medium transition hover:bg-black/5 dark:hover:bg-white/10"
                            title="展开/收起全部任务"
                        >
                            +{extraCount}
                            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
                        </button>
                    ) : null
                }
            />

            {expanded && extraCount > 0 ? (
                <div className="max-h-56 divide-y overflow-y-auto border-t" style={{ borderColor: theme.toolbar.border }}>
                    {jobs
                        .filter((item) => item.id !== primary.id)
                        .map((job) => (
                            <JobRow key={job.id} job={job} now={now} theme={theme} onLocate={onLocate} onDismiss={() => dismissJob(job.id)} compact />
                        ))}
                    {jobs.some((item) => item.status !== "running") ? (
                        <div className="flex justify-end px-3 py-1.5">
                            <button
                                type="button"
                                onClick={clearFinished}
                                className="text-[11px] opacity-65 transition hover:opacity-100"
                            >
                                清空已完成
                            </button>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}

function JobRow({
    job,
    now,
    theme,
    onLocate,
    onDismiss,
    trailing,
    compact = false,
}: {
    job: CanvasJobItem;
    now: number;
    theme: (typeof canvasThemes)["dark"] | (typeof canvasThemes)["light"];
    onLocate: (nodeId: string) => void;
    onDismiss: () => void;
    trailing?: React.ReactNode;
    compact?: boolean;
}) {
    const icon =
        job.status === "running" ? (
            <Loader2 className="size-4 shrink-0 animate-spin text-blue-500" />
        ) : job.status === "done" ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-500" />
        ) : (
            <AlertCircle className="size-4 shrink-0 text-rose-500" />
        );

    return (
        <div className={compact ? "px-3 py-2" : "px-3.5 py-2.5"}>
            <div className="flex items-center gap-2">
                {icon}
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold" style={{ color: theme.toolbar.activeText }}>
                            {job.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums opacity-55">
                            {formatElapsed(job.startedAt, job.finishedAt, now)}
                        </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] tabular-nums opacity-75" title={job.detail}>
                        {job.detail}
                    </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                    {job.status !== "done" && job.onContinue ? (
                        <button
                            type="button"
                            onClick={job.onContinue}
                            className="inline-flex h-6 items-center gap-1 rounded-md bg-amber-500/15 px-2 text-[11px] font-medium text-amber-600 transition hover:bg-amber-500/25 dark:text-amber-300"
                            title={job.status === "error" ? "保留成功素材，只补缺镜" : "跳过当前卡住的等待，直接用已生成的视频继续下一步"}
                        >
                            <FastForward className="size-3" />
                            {job.continueLabel || "继续执行"}
                        </button>
                    ) : null}
                    {job.status === "done" && job.resultNodeId ? (
                        <button
                            type="button"
                            onClick={() => onLocate(job.resultNodeId!)}
                            className="inline-flex h-6 items-center gap-1 rounded-md bg-blue-500/15 px-2 text-[11px] font-medium text-blue-600 transition hover:bg-blue-500/25 dark:text-blue-300"
                            title="聚焦到产出节点"
                        >
                            <Crosshair className="size-3" />
                            定位
                        </button>
                    ) : null}
                    {trailing}
                    {job.status !== "running" ? (
                        <button
                            type="button"
                            onClick={onDismiss}
                            className="grid size-6 place-items-center rounded-md opacity-55 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                            aria-label="关闭任务提示"
                        >
                            <X className="size-3.5" />
                        </button>
                    ) : null}
                </div>
            </div>
            {job.status === "running" && typeof job.progress === "number" ? (
                <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                    <div
                        className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                        style={{ width: `${Math.max(4, Math.min(100, job.progress))}%` }}
                    />
                </div>
            ) : null}
        </div>
    );
}
