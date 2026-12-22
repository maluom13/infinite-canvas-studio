export type RelayAccount = { accessToken: string; chatgptAccountId: string };

export function readRelayAccount(text: string): RelayAccount {
    let file;
    try { file = JSON.parse(text.replace(/^\uFEFF/, "")); }
    catch { throw new Error("无法解析 JSON，请选择账号导出文件。"); }
    const records = Array.isArray(file) ? file : Array.isArray(file?.accounts) ? file.accounts : [file];
    if (records.length !== 1) throw new Error("请选择只包含一个账号的文件。");
    const account = records[0];
    const data = account?.credentials ?? account?.tokens ?? account;
    if (account?.disabled === true || account?.status === "disabled") throw new Error("该账号已停用。");
    if ((account?.platform && account.platform !== "openai") ||
        (account?.type && !["codex", "oauth", "openai"].includes(account.type))) {
        throw new Error("目前仅支持 CLIProxyAPI 或 Sub2API 导出的 Codex 账号。");
    }
    const token = data?.access_token;
    const id = data?.chatgpt_account_id || data?.account_id;
    if (typeof token !== "string" || !token.trim() || typeof id !== "string" || !id.trim()) {
        throw new Error("缺少 Codex 访问令牌或账号 ID，请重新导出完整账号。");
    }
    return { accessToken: token.trim(), chatgptAccountId: id.trim() };
}

export async function accountRequest(account: RelayAccount, signal: AbortSignal, chat?: { model: string; messages: { role: string; content: string }[] }) {
    if (!["127.0.0.1", "localhost"].includes(location.hostname)) throw new Error("账号文件仅限本机画布使用。");
    const res = await fetch("/local-relay/account", {
        method: "POST", signal, credentials: "omit", redirect: "error", cache: "no-store",
        headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
        body: JSON.stringify({ account, chat }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result) throw new Error(result?.error || "请更新并重启本地画布服务。");
    return result as { models: string[]; reply: string };
}
