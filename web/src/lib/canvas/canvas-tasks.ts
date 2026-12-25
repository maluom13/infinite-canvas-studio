import type { CanvasNodeData } from "@/types/canvas";
import type { RemakeJob } from "../../../local/remake-types";

export type CanvasTask = { node: CanvasNodeData } | { job: RemakeJob; source?: CanvasNodeData; segment?: CanvasNodeData };
export type CanvasTaskGroups = Record<"running" | "paused" | "failed" | "completed", CanvasTask[]>;

/** 自动截取的提示词经常以相同的引用标记开头，优先展示对应分镜的名称。 */
export function canvasTaskTitle(node: CanvasNodeData, inputs?: CanvasNodeData[]) {
    const title = node.title?.trim() || "";
    const content = title.replace(/^(?:【(?:文本|图片|参考图|参考视频|参考音频)\s*\d+】\s*)+/, "");
    if (title && content === title) return title;
    const config = inputs?.find((input) => input.type === "config")?.title?.trim();
    return config && !/^(生成配置|视频提示词)$/.test(config) ? config : content;
}

/** 工具栏和任务窗口共用同一份分组。任务号只用于查记录，不能用来判断是否还在生成。 */
export function groupCanvasTasks(nodes: CanvasNodeData[], jobs: RemakeJob[]): CanvasTaskGroups {
    const groups: CanvasTaskGroups = { running: [], paused: [], failed: [], completed: [] };
    const jobIds = new Set(jobs.map((job) => job.id));
    // 新建的结果节点追加在末尾。逆序读取，不改变画布本身的层级。
    for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        const meta = node.metadata;
        if (!meta) continue;
        // 后台任务同时给每个未完成片段放了占位节点，只计一次。后台记录未加载时仍保留节点。
        if (meta.backgroundRemakeId && jobIds.has(meta.backgroundRemakeId)) continue;
        if (meta.status === "loading") {
            const waiting = meta.videoTaskId && meta.videoResumeDay;
            (waiting ? groups.paused : groups.running).push({ node });
        } else if (meta.status === "error") {
            groups.failed.push({ node });
        } else if (meta.videoTaskId || meta.images?.some((image) => image.taskId)) {
            groups.completed.push({ node });
        }
    }
    if (jobs.length) {
        const byId = new Map(nodes.map((node) => [node.id, node]));
        for (const job of jobs) {
            const index = job.segments.findIndex((segment) => segment.state !== "completed");
            const segment = index < 0 ? undefined : byId.get(`remake-${job.id}-${index}-result`);
            const group = job.state === "completed" ? groups.completed : job.state === "paused" ? groups.paused : groups.running;
            group.push({ job, source: byId.get(job.sourceId), segment });
        }
    }
    return groups;
}
