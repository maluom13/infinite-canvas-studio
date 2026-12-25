/** 仅供当前窗口预览，不把收件链接交给登录助手。 */
export function parseMuseLogin(input: string) {
    // 聊天软件可能将收件网址拆成相邻的网址链接和邮箱链接。仅还原显示内容与目标一致的链接。
    let mismatch = false;
    const plain = input.replace(/\[([^\[\]\r\n]+)\]\(([^\s()]+)(?:[ \t]+"[^"\r\n]*")?\)/g,
        (_, visible: string, target: string) => {
            if (target !== visible && target !== "mailto:" + visible) mismatch = true;
            return visible;
        });
    if (mismatch) return { error: "链接显示内容与实际地址不一致，请核对后粘贴纯文本。" };
    const parts = plain.trim().split(/\s*(?:----|\r?\n)\s*/);
    const email = parts[0].replace(/^(?:账号|邮箱)\s*[:：]\s*/, "").trim();
    const address = (parts[1] ?? "").replace(/^(?:验证码网址|收件网址)\s*[:：]\s*/, "").trim();
    if (parts.length > 2 || !/^[a-z\d._%+-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(email)) {
        return { error: "请一次填写一个邮箱，可在邮箱后用四个短横线分隔收件网址。" };
    }
    if (!address && parts.length === 1) return { email };
    try {
        const url = new URL(address);
        if (!/^https:\/\//i.test(address) || /[\s\\]/.test(address) || url.username || url.password ||
            url.port || !url.hostname.includes(".") || /(?:^|\.)(?:localhost|local|\d+)$/.test(url.hostname)) {
            return { error: "请使用可信的加密收件网址，不能包含登录密码或本机地址。" };
        }
        const last = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) || "");
        if (last.includes("@") && last.toLowerCase() !== email.toLowerCase()) {
            return { error: "收件网址末尾的邮箱与账号不一致，请核对。" };
        }
        return { email, url };
    } catch {
        return { error: "收件网址格式不正确，请检查后再试。" };
    }
}

/** 登录期间其他页面也可能添加账号，不能仅按账号总数判断。 */
export function addedMuseAccount<T extends { id?: string; label?: string }>(
    previous: Set<string | undefined>, accounts: T[], label: string,
) {
    const fresh = accounts.filter(a => a.id && !previous.has(a.id) && (!label || a.label === label));
    return fresh.length === 1 ? fresh[0] : undefined;
}
