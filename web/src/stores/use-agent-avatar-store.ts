import { create } from "zustand";

/**
 * 智能体头像：用户从自己画布里挑一张图（通常是满意的那张角色图），
 * 拿它当 Agent 的小机器人脸。只存 storageKey，图片本体本来就在本地图库。
 */
type AgentAvatarState = {
    storageKey: string;
    label: string;
    setAvatar: (storageKey: string, label: string) => void;
    clearAvatar: () => void;
};

const STORAGE_KEY = "canvas-agent-avatar";

function readInitial(): { storageKey: string; label: string } {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { storageKey: "", label: "" };
        const parsed = JSON.parse(raw) as { storageKey?: string; label?: string };
        return { storageKey: parsed.storageKey || "", label: parsed.label || "" };
    } catch {
        return { storageKey: "", label: "" };
    }
}

function persist(state: { storageKey: string; label: string }) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
        // 存不进去不影响当前会话使用
    }
}

export const useAgentAvatarStore = create<AgentAvatarState>((set) => ({
    ...readInitial(),
    setAvatar: (storageKey, label) => {
        persist({ storageKey, label });
        set({ storageKey, label });
    },
    clearAvatar: () => {
        persist({ storageKey: "", label: "" });
        set({ storageKey: "", label: "" });
    },
}));
