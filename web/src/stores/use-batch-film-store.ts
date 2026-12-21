import { create } from "zustand";
import { nanoid } from "nanoid";

import type { FilmGenreChoice, FilmVisualStyle } from "@/lib/canvas/auto-short-film";
import type { ProductCategory, ProductTvcTone } from "@/lib/canvas/product-tvc";

import { videoLimitedToday, videoQuotaEmpty, type MuseAccountInfo } from "@/lib/muse-account-health";

export function allMuseVideoLimited(accounts: MuseAccountInfo[] = [], today = new Date().toLocaleDateString("sv-SE")) {
    const ready = accounts.filter(a => a.enabled !== false && a.ready);
    return ready.length > 0 && ready.every(a => videoLimitedToday(a, today) || videoQuotaEmpty(a));
}

export type BatchFilmItemStatus = "queued" | "running" | "waiting_quota" | "picking" | "done" | "failed";

export type BatchFilmQueueItem = {
    id: string;
    mode: "story" | "product";
    title: string;
    status: BatchFilmItemStatus;
    detail?: string;
    createdAt: number;
    finishedAt?: number;
    /** 剧情模式参数 */
    premise?: string;
    characters?: Array<{id:string; name:string; desc:string; nodeId:string; localFile?:never}>;
    genre?: FilmGenreChoice;
    /** 商品模式参数 */
    productName?: string;
    sellingPoints?: string;
    scene?: string;
    audience?: string;
    slogan?: string;
    appearance?: string;
    category?: ProductCategory;
    tone?: ProductTvcTone;
    productNodeId?: string;
    /** 通用出片参数 */
    visualStyle: FilmVisualStyle;
    ratio: "16:9" | "9:16" | "1:1";
    segments: number;
    shotSeconds: 5 | 6 | 8 | 10 | 15 | 20 | 30;
    transition?: "auto" | "none" | "fade" | "dissolve";
    subtitleStyle?: "outline" | "bar" | "punch" | "yellow" | "minimal";
    letterbox?: boolean;
    introTitle?: string;
    narration?: string;
    /** 矩阵附加文案（可选：完成后顺手在画布落一张文案卡） */
    socialDoc?: string;
};

const STORAGE_KEY = "lingjing.batch.film.queue.v1";

export function loadPersistedQueue(key = STORAGE_KEY): BatchFilmQueueItem[] {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as BatchFilmQueueItem[];
        if (!Array.isArray(parsed)) return [];
        // 重启后把中断的 running/waiting_quota 恢复为 queued，方便一键继续无人值守出片
        return parsed.map((item) =>
            item.status === "picking" ? { ...item, status: "failed" as const, detail:"挑片中断，请检查画布上保留的候选" } : item.status === "running" || item.status === "waiting_quota"
                ? { ...item, status: "queued" as const, detail: "上次中断，已自动重新排队" }
                : item,
        );
    } catch {
        return [];
    }
}

function persistQueue(key: string, items: BatchFilmQueueItem[]) {
    try {
        localStorage.setItem(key, JSON.stringify(items.slice(0, 60)));
    } catch {
        // 忽略存储配额异常
    }
}

type BatchFilmStore = {
    items: BatchFilmQueueItem[];
    running: boolean;
    paused: boolean;
    standbyReason: string;
    enqueue: (entries: Array<Omit<BatchFilmQueueItem, "id" | "status" | "createdAt">>) => BatchFilmQueueItem[];
    remove: (id: string) => void;
    clearFinished: () => void;
    clearAll: () => void;
    retryFailed: () => void;
    updateItem: (id: string, patch: Partial<BatchFilmQueueItem>) => void;
    setRunning: (running: boolean) => void;
    setPaused: (paused: boolean) => void;
    setStandbyReason: (reason: string) => void;
};

export function createBatchFilmStore(projectId: string) {
    const key = STORAGE_KEY + "." + projectId;
    return create<BatchFilmStore>((set) => ({
    items: loadPersistedQueue(key),
    running: false,
    paused: false,
    standbyReason: "",
    enqueue: (entries) => {
        const now = Date.now();
        const created: BatchFilmQueueItem[] = entries.map((entry, idx) => ({
            ...entry,
            id: nanoid(),
            status: "queued",
            createdAt: now + idx,
        }));
        set((state) => {
            const next = [...state.items, ...created];
            persistQueue(key, next);
            return { items: next };
        });
        return created;
    },
    remove: (id) =>
        set((state) => {
            const next = state.items.filter((item) => item.id !== id);
            persistQueue(key, next);
            return { items: next };
        }),
    clearFinished: () =>
        set((state) => {
            const next = state.items.filter((item) => item.status !== "done");
            persistQueue(key, next);
            return { items: next };
        }),
    clearAll: () => {
        persistQueue(key, []);
        set({ items: [], running: false, paused: false, standbyReason: "" });
    },
    retryFailed: () =>
        set((state) => {
            const next = state.items.map((item) =>
                item.status === "failed" ? { ...item, status: "queued" as const, detail: "已重新排队" } : item,
            );
            persistQueue(key, next);
            return { items: next };
        }),
    updateItem: (id, patch) =>
        set((state) => {
            const next = state.items.map((item) => (item.id === id ? { ...item, ...patch } : item));
            persistQueue(key, next);
            return { items: next };
        }),
    setRunning: (running) => set({ running }),
    setPaused: (paused) => set({ paused }),
    setStandbyReason: (standbyReason) => set({ standbyReason }),
}));
}
