export const AUTH_FAILED_MESSAGE = "WorkBuddy 登录态已失效，请重新登录 WorkBuddy 并验证登录，再手动发送原消息。";
export const PROBE_FAILED_MESSAGE = "未能验证 WorkBuddy，请检查网络和模型可用性后再点「验证登录」。";

/** 只在 CLI 诊断及错误字段里查找状态码，避免误判正常回答中提到的 HTTP 401。 */
export function isLoginError(text: string) {
    return /Authentication required|Please use \/login|\b401\b[\s:,-]*Unauthorized\b|\bHTTP(?:\/\d(?:\.\d)?)?\s+401\b|["']?(?:status(?:_?code)?|http_?status|code)["']?\s*[:=]\s*["']?401\b/i.test(text);
}

export function isLoginReply(text: string) {
    return /^(?:API Error:\s*)?(?:401[\s:,-]+Unauthorized|Authentication required(?:[.,， ]*please use \/login)?|Please use \/login)[.。!！]?$/i.test(text.trim());
}

export function resultLoginFailed(event: Record<string, unknown>) {
    const failed = event.is_error || event.subtype !== "success";
    return isLoginReply(String(event.result || "")) || Boolean(failed && isLoginError(
        JSON.stringify([event.error, event.errors, event.errors_info, event.result]),
    ));
}

/** 新版 CLI 即使鉴权失败也会以退出码 0 结束，必须检查最终 result。 */
export function parseLoginProbe(stdout: string, stderr: string) {
    for (const line of stdout.trim().split(/\r?\n/).reverse()) {
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.type !== "result") continue;
        if (resultLoginFailed(event)) return AUTH_FAILED_MESSAGE;
        if (event.subtype === "success" && !event.is_error && typeof event.result === "string" && event.result.trim()) return "";
        break;
    }
    return isLoginError(stdout) || isLoginError(stderr) ? AUTH_FAILED_MESSAGE : PROBE_FAILED_MESSAGE;
}
