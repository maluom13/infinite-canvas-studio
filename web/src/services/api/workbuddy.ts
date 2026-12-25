export type WorkbuddyStatus = {
    installed: boolean;
    loggedIn: boolean;
    verified?: boolean;
    cliPath?: string;
    version?: string;
    error: string;
    loginUrl?: string;
};

type LoginPage = { url?: string; openedLocally?: boolean; hint?: string };

export async function requestWorkbuddy(url: string, token: string, action: "login"): Promise<LoginPage>;
export async function requestWorkbuddy(url: string, token: string, action: "verify" | "refresh"): Promise<WorkbuddyStatus>;
export async function requestWorkbuddy(url: string, token: string, action: "login" | "verify" | "refresh") {
    const path = action === "login" ? "login" : action === "verify" ? "status?probe=1" : "status";
    const response = await fetch(`${url.trim().replace(/\/$/, "")}/agent/workbuddy/${path}`, {
        ...(action === "login" ? { method: "POST", body: "{}" } : {}),
        headers: { "content-type": "application/json", "x-canvas-agent-token": token },
        cache: "no-store",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || `WorkBuddy 请求失败（HTTP ${response.status}）`);
    return data;
}

/** 老 Agent 只报告文件是否存在。不能用它覆盖刚刚收到的 401。 */
export function workbuddyStatus(data: WorkbuddyStatus, previous: WorkbuddyStatus | null, probe: boolean): WorkbuddyStatus {
    const verified = data.loggedIn && data.verified === true;
    const loginUrl = data.loggedIn && data.verified !== undefined ? undefined : previous?.loginUrl;
    if (data.installed && data.verified === undefined) {
        const blocked = probe || previous?.loggedIn === false;
        return {
            ...data, verified: false, loggedIn: data.loggedIn && !blocked, loginUrl,
            error: "当前智能体版本不支持连接测试，请重启画布后再试。",
        };
    }
    return { ...data, verified, loginUrl };
}
