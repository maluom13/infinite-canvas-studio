export type DoubaoJobStats = {
    total: number;
    image: number;
    video: number;
    audio: number;
    done: number;
    failed: number;
    running: number;
    lastAt: number;
    lastKind: string;
    lastStatus: string;
    lastMessage: string;
};
export type DoubaoLoginStatus = {
    loggedIn: boolean;
    state: string;
    message: string;
    loginAt: number;
    home: string;
    browserOpen?: boolean;
    cookieCount?: number;
    jobs?: DoubaoJobStats;
};

async function doubaoRequest<T>(path: string, options?: RequestInit): Promise<T> {
    const response = await fetch(`/doubao/${path}`, { ...options, headers: { "Content-Type": "application/json" }, cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "豆包请求失败");
    return payload;
}

export const getDoubaoLogin = () => doubaoRequest<DoubaoLoginStatus>("status");
export const startDoubaoLogin = () => doubaoRequest<{ message: string }>("login", { method: "POST", body: "{}" });
export const logoutDoubao = () => doubaoRequest<{ message: string }>("logout", { method: "POST", body: "{}" });

export async function requestDoubaoVoice(input: string, voice: string, instructions: string, speed: number, signal?: AbortSignal) {
    const response = await fetch("/doubao/v1/audio/speech", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({ model: "doubao-voice", input, voice, instructions, speed }),
    });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/")) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message || "未收到豆包配音，请检查画布服务和豆包登录。");
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("豆包返回的音频为空。");
    return blob;
}
