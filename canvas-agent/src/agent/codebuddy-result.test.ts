import test from "node:test";
import assert from "node:assert/strict";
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

test("换账号前发出的对话或文案请求不能改变新账号状态", async () => {
    const login = createWorkbuddyLogin(() => "same");
    const finish = login.beginRequest();
    login.startLogin();
    await login.verify(async () => "");
    finish(false);
    assert.equal(login.status().verified, true);
});
