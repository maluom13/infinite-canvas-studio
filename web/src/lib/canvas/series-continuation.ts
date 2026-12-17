/**
 * 漫剧/短剧「多集连载工作台」状态管理：
 * 自动记录每一集的角色三视图节点、主场景锁图、画风、画幅、配音音色与尾帧锚点，
 * 点「续拍下一集」时一键继承全套资产并生成带前情承接的下一集主题。
 */

import type { FilmGenreChoice, FilmVisualStyle } from "./auto-short-film";

export type SeriesCharacterRef = {
    name: string;
    desc: string;
    nodeId: string;
};

export type SeriesEpisodeSnapshot = {
    id: string;
    projectId: string;
    seriesTitle: string;
    episodeNumber: number;
    premise: string;
    genre: FilmGenreChoice;
    visualStyle: FilmVisualStyle;
    ratio: "16:9" | "9:16" | "1:1";
    shotSeconds: 5 | 6 | 8 | 10 | 15 | 20 | 30;
    segments: number;
    characters: SeriesCharacterRef[];
    sceneRefNodeId?: string;
    voiceMode: "none" | "ai" | "custom";
    voiceId?: string;
    roleVoices?: Record<string, string>;
    finalVideoNodeId?: string;
    tailFrameNodeId?: string;
    createdAt: number;
};

const STORAGE_KEY = "lingjing.series.episodes.v1";

export function loadSeriesSnapshots(projectId?: string): SeriesEpisodeSnapshot[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as SeriesEpisodeSnapshot[];
        if (!Array.isArray(parsed)) return [];
        const filtered = projectId ? parsed.filter((item) => item.projectId === projectId) : parsed;
        return filtered.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
        return [];
    }
}

export function saveSeriesSnapshot(snapshot: SeriesEpisodeSnapshot): SeriesEpisodeSnapshot[] {
    const all = loadSeriesSnapshots();
    const next = [snapshot, ...all.filter((item) => item.id !== snapshot.id)].slice(0, 40);
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
        // localStorage 满时静默降级
    }
    return next.filter((item) => item.projectId === snapshot.projectId);
}

/** 根据上一集信息构造下一集的连载承接主题。 */
export function buildNextEpisodePremise(prev: SeriesEpisodeSnapshot, userTwist = ""): {
    nextEpisodeNumber: number;
    introTitle: string;
    premise: string;
} {
    const nextEpisodeNumber = Math.max(1, prev.episodeNumber) + 1;
    const baseTitle = (prev.seriesTitle || prev.premise.slice(0, 8) || "连载短剧").replace(/[\s·\-]*第\d+集$/, "").trim();
    const introTitle = `${baseTitle}·第${nextEpisodeNumber}集`;
    const charNames = prev.characters.map((c) => c.name).filter(Boolean).join("、") || "原班主角";
    const cleanPrev = prev.premise.replace(/【第\d+集前情】[\s\S]*?【本集承接】/g, "").trim().slice(0, 90);
    const twist = userTwist.trim() || "紧接上集尾帧悬念，冲突突然升级并揭开新的关键线索与反转";
    const premise = `【第${prev.episodeNumber}集前情】${cleanPrev}\n【第${nextEpisodeNumber}集承接】原班角色（${charNames}）保持服装外貌与空间光影完全一致，${twist}。`;
    return { nextEpisodeNumber, introTitle, premise };
}

/** 成片配方（写入合成后视频节点的 metadata.filmRecipe，供「精剪/单镜重拍」随时回溯编辑）。 */
export type FilmRemixRecipe = {
    version: 1;
    mode: "story" | "music" | "product";
    title: string;
    segmentNodeIds: string[];
    segmentConfigIds: string[];
    segmentTitles: string[];
    bgmNodeId?: string;
    ratio: "keep" | "16:9" | "9:16" | "1:1";
    transition: "auto" | "none" | "fade" | "dissolve";
    burnSubtitles: boolean;
    subtitleStyle: "outline" | "bar" | "punch" | "yellow" | "minimal";
    introTitle: string;
    outroFade: boolean;
    letterbox: boolean;
    voiceMode?: "none" | "ai" | "custom";
    voiceNarration?: string;
    createdAt: number;
};
