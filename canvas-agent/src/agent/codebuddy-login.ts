import { AUTH_FAILED_MESSAGE } from "./codebuddy-result.js";

const WAITING = "请在 WorkBuddy 登录页完成扫码，再点「验证登录」。";

// 只有第 0 项是画布独立目录里的 CLI 登录记录。CLI 请求期间会原子重写它。
// 只允许这一项的时间戳变化，记录增删、长度变化和其他文件变化仍使请求失效。
function sameRequestSession(before: string, after: string) {
    const clock = /^0:[\d.]+:/;
    return before === after || (clock.test(before) && clock.test(after) && before.replace(clock, "") === after.replace(clock, ""));
}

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

    function status(completing = false) {
        const next = readStamp();
        if (stamp !== next) {
            if ((pending || completing) && sameRequestSession(stamp, next)) stamp = next;
            else reset(waiting);
        }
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
            status(revision === started);
            if (revision === started) record(success);
        };
    }

    return { status: () => status(), verify, beginRequest, startLogin: () => reset(true) };
}
