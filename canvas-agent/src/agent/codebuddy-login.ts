import { AUTH_FAILED_MESSAGE } from "./codebuddy-result.js";

const WAITING = "请在 WorkBuddy 登录页完成扫码，再点「验证登录」。";

/** 一次登录流程只共享同一份验证。切换账号或会话更新后，忽略旧请求的结果。 */
export function createWorkbuddyLogin(readStamp: () => string) {
    let stamp = "";
    let revision = 0;
    let verified = false;
    let failedAt = 0;
    let waiting = false;
    let pending: Promise<ReturnType<typeof status>> | undefined;

    function reset(login = false) {
        revision++;
        stamp = readStamp();
        verified = false;
        failedAt = 0;
        waiting = login;
        pending = undefined;
    }

    function status() {
        if (stamp !== readStamp()) reset(waiting);
        const failed = failedAt > 0 && Date.now() - failedAt < 30 * 60 * 1000;
        return {
            loggedIn: verified || (Boolean(stamp) && !failed && !waiting),
            verified,
            error: failed ? AUTH_FAILED_MESSAGE : waiting ? WAITING : "",
        };
    }

    function record(success: boolean) {
        reset();
        if (success) verified = true;
        else failedAt = Date.now();
    }

    function verify(probe: () => Promise<string>) {
        status();
        if (pending) return pending;
        const check = probe().then((error) => {
            const current = status();
            if (pending !== check) return current;
            if (error && error !== AUTH_FAILED_MESSAGE) {
                verified = false;
                return { ...status(), error };
            }
            record(!error);
            return status();
        }).finally(() => {
            if (pending === check) pending = undefined;
        });
        pending = check;
        return check;
    }

    function beginRequest() {
        status();
        const started = revision;
        return (success: boolean) => {
            status();
            if (revision === started) record(success);
        };
    }

    return { status, verify, beginRequest, startLogin: () => reset(true) };
}
