import test from "node:test";
import assert from "node:assert/strict";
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
