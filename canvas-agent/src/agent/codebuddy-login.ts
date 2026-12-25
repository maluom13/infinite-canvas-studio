import fs from "node:fs";
import path from "node:path";
import { AUTH_FAILED_MESSAGE } from "./codebuddy-result.js";

const WAITING = "请在 WorkBuddy 登录页完成扫码，返回画布后会自动检查登录记录。";

// 只有第 0 项是画布独立目录里的 CLI 登录记录。CLI 请求期间会原子重写它。
// 只允许这一项的时间戳变化，记录增删、长度变化和其他文件变化仍使请求失效。
function sameRequestSession(before: string, after: string) {
    const clock = /^0:[\d.]+:/;
    return before === after || (clock.test(before) && clock.test(after) && before.replace(clock, "") === after.replace(clock, ""));
}

/** 一次登录流程只共享同一份验证。切换账号或会话更新后，忽略旧请求的结果。 */
export function createWorkbuddyLogin(readStamp: () => string, stateFile?: string) {
    let stamp = readStamp();
    let verified = false;
    let failedAt = 0;
    let waiting = false;
    const requests = new Set<symbol>();
    let pending: Promise<ReturnType<typeof status>> | undefined;

    // 只保留文件时间、大小和上次检查结果。验证提示不参与 CLI 的真实鉴权。
    if (stateFile && stamp) {
        try {
            const saved = JSON.parse(fs.readFileSync(stateFile, "utf8"));
            if (saved.stamp === stamp) {
                waiting = saved.waiting === true;
                failedAt = Number.isFinite(saved.failedAt) ? saved.failedAt : 0;
                verified = !waiting && !failedAt && saved.verified === true;
            }
        } catch { /* 首次运行或文件损坏时，以本机记录为准。 */ }
    }

    function save() {
        if (!stateFile) return;
        try {
            fs.mkdirSync(path.dirname(stateFile), { recursive: true });
            fs.writeFileSync(stateFile, JSON.stringify({ stamp, verified, failedAt, waiting }), "utf8");
        } catch { /* 状态缓存不可写时仍可正常登录、发送。 */ }
    }

    function reset(login = false) {
        requests.clear();
        stamp = readStamp();
        verified = false;
        failedAt = 0;
        waiting = login;
        pending = undefined;
    }

    function status() {
        const next = readStamp();
        if (stamp !== next) {
            if ((pending || (requests.size > 0 && !waiting)) && sameRequestSession(stamp, next)) {
                stamp = next;
                save();
            } else {
                // 扫码后 CLI 写入新的独立登录记录即可发送，验证仍由真实请求完成。
                const updated = next.startsWith("0:") && next.split("|")[0] !== stamp.split("|")[0];
                reset(waiting && !updated);
                save();
            }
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
        save();
    }

    function verify(probe: () => Promise<string>) {
        status();
        if (pending) return pending;
        const check = probe().then((error) => {
            const current = status();
            if (pending !== check) return current;
            if (error && error !== AUTH_FAILED_MESSAGE) {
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
        const request = Symbol();
        requests.add(request);
        return (success?: boolean) => {
            // 网络异常、限流和取消时也同步本轮文件时间，保留原有鉴权结果。
            if (!requests.has(request)) return;
            status();
            if (requests.delete(request) && success !== undefined) record(success);
        };
    }

    function startLogin() {
        reset(true);
        save();
    }

    return { status, verify, beginRequest, startLogin };
}
