import { create } from "zustand";

export type CanvasJobStatus = "running" | "done" | "error";

export type CanvasJobItem = {
    id: string;
    title: string;
    detail: string;
    status: CanvasJobStatus;
    /** 0–100；未知进度时为 undefined（显示流动进度条） */
    progress?: number;
    startedAt: number;
    finishedAt?: number;
    /** 任务产出节点 id，供「定位节点」按钮一键聚焦 */
    resultNodeId?: string;
    /** 运行中允许用户手动跳过卡住的等待、用已完成素材直接进入下一步 */
    onContinue?: () => void;
    continueLabel?: string;
};

type CanvasJobsStore = {
    jobs: CanvasJobItem[];
    startJob: (id: string, title: string, detail: string, progress?: number) => void;
    updateJob: (id: string, patch: Partial<Pick<CanvasJobItem, "title" | "detail" | "progress" | "onContinue" | "continueLabel">>) => void;
    finishJob: (id: string, detail: string, resultNodeId?: string) => void;
    failJob: (id: string, detail: string) => void;
    dismissJob: (id: string) => void;
    clearFinished: () => void;
};

const MAX_KEEP = 8;

export const useCanvasJobsStore = create<CanvasJobsStore>((set) => ({
    jobs: [],
    startJob: (id, title, detail, progress) =>
        set((state) => ({
            jobs: [
                { id, title, detail, status: "running" as const, progress, startedAt: Date.now() },
                ...state.jobs.filter((item) => item.id !== id),
            ].slice(0, MAX_KEEP),
        })),
    updateJob: (id, patch) =>
        set((state) => ({
            jobs: state.jobs.map((item) => (item.id === id ? { ...item, ...patch } : item)),
        })),
    finishJob: (id, detail, resultNodeId) =>
        set((state) => ({
            jobs: state.jobs.map((item) =>
                item.id === id ? { ...item, status: "done", detail, progress: 100, finishedAt: Date.now(), resultNodeId, onContinue: undefined, continueLabel: undefined } : item,
            ),
        })),
    failJob: (id, detail) =>
        set((state) => ({
            jobs: state.jobs.map((item) => (item.id === id ? { ...item, status: "error", detail, finishedAt: Date.now(), onContinue: undefined, continueLabel: undefined } : item)),
        })),
    dismissJob: (id) => set((state) => ({ jobs: state.jobs.filter((item) => item.id !== id) })),
    clearFinished: () => set((state) => ({ jobs: state.jobs.filter((item) => item.status === "running") })),
}));
