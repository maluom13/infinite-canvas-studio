import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorkbuddyLogin } from "./codebuddy-login.js";
import { AUTH_FAILED_MESSAGE, PROBE_FAILED_MESSAGE, isLoginReply, parseLoginProbe, resultLoginFailed } from "./codebuddy-result.js";

test("WorkBuddy 退出码为 0 时也检查错误数组和状态码", () => {
    const result = { type: "result", subtype: "error_during_execution", is_error: true };
    for (const diagnostic of [
        { errors: ["401 Unauthorized"] },
        { errors_info: [{ statusCode: 401 }] },
        { error: { message: "Authentication required" } },
        { result: "Please use /login" },
    ]) {
        assert.equal(resultLoginFailed({ ...result, ...diagnostic }), true);
        assert.equal(parseLoginProbe(JSON.stringify({ ...result, ...diagnostic }), ""), AUTH_FAILED_MESSAGE);
    }
    assert.equal(isLoginReply("401 Unauthorized"), true);
    assert.equal(parseLoginProbe("401 Unauthorized", ""), AUTH_FAILED_MESSAGE);
});

test("不把 429、空输出、网络失败和历史里的 401 当成登录成功或当前鉴权失败", () => {
    assert.equal(parseLoginProbe("", ""), PROBE_FAILED_MESSAGE);
    assert.equal(parseLoginProbe("", "network failed"), PROBE_FAILED_MESSAGE);
    assert.equal(parseLoginProbe('{"type":"result","is_error":true,"error":"429 Too Many Requests"}', ""), PROBE_FAILED_MESSAGE);
    const success = { type: "result", subtype: "success", result: "ok", is_error: false };
    assert.equal(parseLoginProbe('{"type":"user","text":"401 Unauthorized"}\n' + JSON.stringify(success), ""), "");
    assert.equal(resultLoginFailed({ ...success, result: "你可以这样处理 401 Unauthorized" }), false);
    assert.equal(isLoginReply("401 Unauthorized 是什么意思？"), false);
});

test("验证结果在同一会话内共享，扫码或更换会话后作废", async () => {
    let stamp = "first";
    const login = createWorkbuddyLogin(() => stamp);
    assert.equal(login.status().verified, false);
    await login.verify(async () => AUTH_FAILED_MESSAGE);
    assert.equal(login.status().loggedIn, false);
    login.startLogin();
    stamp = "second";
    assert.equal(login.status().loggedIn, false);
    const success = await login.verify(async () => "");
    assert.deepEqual(success, { loggedIn: true, verified: true, error: "" });
    assert.deepEqual(login.status(), success);
    stamp = "";
    assert.equal(login.status().verified, false);
    assert.equal(login.status().loggedIn, false);
});

test("相同会话的并发验证只调一次模型，网络异常不报 401", async () => {
    const login = createWorkbuddyLogin(() => "same");
    let calls = 0;
    const check = async () => { calls++; return PROBE_FAILED_MESSAGE; };
    const results = await Promise.all([login.verify(check), login.verify(check)]);
    assert.equal(calls, 1);
    assert.deepEqual(results[0], results[1]);
    assert.equal(results[0].error, PROBE_FAILED_MESSAGE);
    assert.equal(results[0].verified, false);
    assert.equal(results[0].loggedIn, true);
});

test("旧会话的 401 不覆盖新登录，旧验证成功也不能解除新的 401", async () => {
    const login = createWorkbuddyLogin(() => "session");
    let resolve!: (result: string) => void;
    const late = login.verify(() => new Promise<string>((done) => { resolve = done; }));
    login.startLogin();
    await login.verify(async () => "");
    resolve(AUTH_FAILED_MESSAGE);
    await late;
    assert.equal(login.status().verified, true);
    const slow = login.verify(async () => "");
    login.beginRequest()(false);
    await slow;
    assert.equal(login.status().loggedIn, false);
    assert.equal(login.status().error, AUTH_FAILED_MESSAGE);
});

test("CLI 验证中改写登录记录后仍保留成功和 401，空闲时变化重新验证", async () => {
    let stamp = "0:100.1:6870|1:10:32";
    const login = createWorkbuddyLogin(() => stamp);
    const result = await login.verify(async () => {
        stamp = "0:120.2:6870|1:10:32";
        return "";
    });
    assert.equal(result.verified, true);
    assert.equal(login.status().verified, true);
    const failed = await login.verify(async () => {
        stamp = "0:130:6870|1:10:32";
        return AUTH_FAILED_MESSAGE;
    });
    assert.equal(failed.error, AUTH_FAILED_MESSAGE);
    const finish = login.beginRequest();
    stamp = "0:140:6870|1:10:32";
    finish(true);
    assert.equal(login.status().verified, true);
    stamp = "0:150:6870|1:10:32";
    assert.equal(login.status().verified, false);
});

test("验证期间移除记录、长度变化或其他账号文件变更不接受旧成功", async () => {
    for (const next of ["", "0:120:12|1:10:32", "0:120:6870|1:11:32"]) {
        let stamp = "0:100:6870|1:10:32";
        const login = createWorkbuddyLogin(() => stamp);
        assert.equal((await login.verify(async () => { stamp = next; return ""; })).verified, false);
    }
});

test("换账号前发出的对话或文案请求不能改变新账号状态", async () => {
    const login = createWorkbuddyLogin(() => "same");
    const finish = login.beginRequest();
    login.startLogin();
    await login.verify(async () => "");
    finish(false);
    assert.equal(login.status().verified, true);
});

test("对话运行中刷新状态不因 CLI 重写时间而丢掉验证，也不能漏掉本轮真实的鉴权失败", () => {
    let stamp = "0:100:6870|1:10:32";
    const login = createWorkbuddyLogin(() => stamp);
    login.beginRequest()(true);
    const finish = login.beginRequest();
    stamp = "0:110:6870|1:10:32";
    assert.equal(login.status().verified, true);
    finish(false);
    assert.equal(login.status().loggedIn, false);
    stamp = "0:120:6870|1:12:32";
    assert.equal(login.status().verified, false);
});

test("请求改写时间后遇到网络错误保留已验证，结束后不再忽略时间变化", () => {
    let stamp = "0:100:60";
    const login = createWorkbuddyLogin(() => stamp);
    login.beginRequest()(true);
    const finish = login.beginRequest();
    stamp = "0:110:60";
    finish();
    assert.equal(login.status().verified, true);
    stamp = "0:120:60";
    assert.equal(login.status().verified, false);
});

test("扫码写入新的 CLI 记录即可发送，首次对话成功才标记已验证", () => {
    let stamp = "0:100:6870|1:10:32";
    const login = createWorkbuddyLogin(() => stamp);
    const old = login.beginRequest();
    login.startLogin();
    stamp = "0:100:6870|1:11:32";
    assert.equal(login.status().loggedIn, false);
    stamp = "0:110:6869|1:11:32";
    assert.deepEqual(login.status(), { loggedIn: true, verified: false, error: "" });
    old(false);
    assert.equal(login.status().loggedIn, true);
    login.beginRequest()(true);
    assert.equal(login.status().verified, true);
});

test("重启只恢复同一条登录记录，网络故障保留验证，鉴权失败后不能复用成功结果", async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wb-login-"));
    const file = path.join(dir, "status.json");
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    let stamp = "0:100:6870";
    const restart = () => createWorkbuddyLogin(() => stamp, file);
    restart().beginRequest()(true);
    const restored = restart();
    assert.equal(restored.status().verified, true);
    const probe = await restored.verify(async () => PROBE_FAILED_MESSAGE);
    assert.equal(probe.error, PROBE_FAILED_MESSAGE);
    assert.equal(restored.status().verified, true);
    restored.beginRequest()(false);
    assert.deepEqual(restart().status(), { loggedIn: false, verified: false, error: AUTH_FAILED_MESSAGE });
    stamp = "0:105:6870";
    assert.deepEqual(restart().status(), { loggedIn: true, verified: false, error: "" });
    restart().beginRequest()(true);
    restart().startLogin();
    assert.equal(restart().status().loggedIn, false);
    stamp = "";
    assert.equal(restart().status().loggedIn, false);
});
