import { App, Button, Image, Modal, Select, Spin } from "antd";
import { useCallback, useEffect, useState } from "react";
import type { RemakeJob } from "../../../local/remake-types";

type FrameSet = { duration: number; frames: string[] };
type FramesResponse = {
    index: number; start: number; end: number; state: string; ratio: string;
    labels: string[]; reference: FrameSet | null; output: FrameSet | null;
};

const stateText: Record<string, string> = {
    pending: "未生成", submitting: "提交中", polling: "生成中", completed: "已完成", failed: "失败",
};

/**
 * 抽帧验片：参考原片 vs 生成结果，同一位置并排看。
 * 只抽开头、中间、结尾三处，动作连贯、口型、声音这三样抽帧看不出来，必须看完整视频。
 */
export function RemakeFramesModal({ job, onClose }: { job: RemakeJob; onClose: () => void }) {
    const { message } = App.useApp();
    const firstDone = job.segments.findIndex((segment) => segment.state === "completed");
    const [segment, setSegment] = useState(firstDone >= 0 ? firstDone : 0);
    const [data, setData] = useState<FramesResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    const load = useCallback(async (index: number) => {
        setLoading(true); setError("");
        try {
            const response = await fetch(`/local-remake/jobs/${job.id}/frames?seg=${index}`, { cache: "no-store" });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error || "抽帧失败");
            setData(body);
        } catch (reason) {
            setData(null);
            setError(reason instanceof Error ? reason.message : "抽帧失败，请检查本机 FFmpeg。");
        } finally { setLoading(false); }
    }, [job.id]);

    useEffect(() => { void load(segment); }, [load, segment]);

    const current = job.segments[segment];
    const drift = data?.reference && data.output ? Math.abs(data.reference.duration - data.output.duration) : 0;
    const row = (title: string, set: FrameSet | null, empty: string) => (
        <div>
            <div className="mb-2 flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">{title}</span>
                <span className="text-xs opacity-60">{set ? `${set.duration.toFixed(1)} 秒` : empty}</span>
            </div>
            {set ? (
                <div className="grid grid-cols-3 gap-2">
                    {set.frames.map((source, index) => (
                        <div key={index}>
                            <div className="flex h-[200px] items-center justify-center rounded-lg border border-stone-200 bg-stone-100 p-1 dark:border-stone-800 dark:bg-stone-900">
                                <Image src={source} alt={`${title}第 ${index + 1} 帧`} className="max-h-full w-auto object-contain" style={{ maxHeight: 192, maxWidth: "100%" }} preview />
                            </div>
                            <div className="mt-1 text-center text-xs opacity-60">{data?.labels[index] || `第 ${index + 1} 帧`}</div>
                        </div>
                    ))}
                </div>
            ) : <div className="rounded-lg border border-dashed border-stone-300 py-10 text-center text-sm opacity-60 dark:border-stone-700">{empty}</div>}
        </div>
    );

    return (
        <Modal open title="抽帧验片" width={980} onCancel={onClose} footer={<Button onClick={onClose}>关闭</Button>}>
            <div className="mb-3 flex flex-wrap items-center gap-3">
                <Select
                    style={{ width: 260 }}
                    value={segment}
                    onChange={setSegment}
                    options={job.segments.map((item, index) => ({ value: index, label: `第 ${index + 1} 段 · ${item.start.toFixed(1)}–${item.end.toFixed(1)} 秒 · ${stateText[item.state] || item.state}` }))}
                />
                <span className="text-xs opacity-60">抽帧按各自时长的 10% / 50% / 90% 取，只作对照，不代表全片。</span>
            </div>

            {loading ? <div className="py-16 text-center"><Spin /></div> : error ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600 dark:border-red-900 dark:bg-red-950 dark:text-red-400">{error}</div>
            ) : data ? (
                <div className="space-y-4">
                    <div className="rounded-lg bg-stone-100 px-3 py-2 text-xs opacity-80 dark:bg-stone-900">
                        原片 {data.start.toFixed(2)}–{data.end.toFixed(2)} 秒 · 输出比例 {data.ratio}
                        {drift > 0.4 ? <span className="ml-2 text-amber-600 dark:text-amber-500">时长差 {drift.toFixed(1)} 秒：模型对最小时长有限制，短段可能被拉长</span> : null}
                    </div>
                    {current?.state !== "completed" ? (
                        <div className="rounded-lg border border-dashed border-stone-300 px-3 py-2 text-sm opacity-70 dark:border-stone-700">这一段还没有生成完成（{stateText[current?.state || ""] || current?.state || "未知"}），目前只能看参考原片。</div>
                    ) : null}
                    {row("参考原片", data.reference, "参考段还没切出来")}
                    {row("生成结果", data.output, current?.state === "completed" ? "结果文件缺失，可能已被清理" : "还没生成")}
                    <p className="text-xs opacity-60">抽帧只能看构图、人物外观、光线是否偏；动作连贯、口型、台词和声音要完整播放才能判断。人物跨段是否一致，建议连着看两段的「结果」首帧。</p>
                </div>
            ) : null}

            <div className="mt-3 flex justify-between">
                <Button size="small" disabled={segment <= 0 || loading} onClick={() => setSegment((value) => Math.max(0, value - 1))}>上一段</Button>
                <Button size="small" disabled={segment >= job.segments.length - 1 || loading} onClick={() => setSegment((value) => Math.min(job.segments.length - 1, value + 1))}>下一段</Button>
            </div>
        </Modal>
    );
}
