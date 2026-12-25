import test from "node:test";
import assert from "node:assert/strict";
import { workbuddyStatus } from "./workbuddy";

const record = { installed: true, loggedIn: true, error: "" };

test("旧 Agent 只看到登录记录时不能覆盖 401 或声称验证通过", () => {
    const failed = { ...record, loggedIn: false, error: "401" };
    assert.equal(workbuddyStatus(record, failed, false).loggedIn, false);
    const probe = workbuddyStatus(record, null, true);
    assert.equal(probe.loggedIn, false);
    assert.equal(probe.verified, false);
    assert.match(probe.error, /重启画布/);
});

test("扫码完成即可直接发送，真实请求成功后才展示已验证", () => {
    const waiting = { ...record, loggedIn: false, loginUrl: "https://example.invalid/login" };
    const failed = workbuddyStatus({ ...record, loggedIn: false, verified: false }, waiting, true);
    assert.equal(failed.loginUrl, waiting.loginUrl);
    const scanned = workbuddyStatus({ ...record, verified: false }, waiting, false);
    assert.equal(scanned.loginUrl, undefined);
    assert.equal(scanned.loggedIn, true);
    assert.equal(scanned.verified, false);
    const success = workbuddyStatus({ ...record, verified: true }, failed, true);
    assert.equal(success.loginUrl, undefined);
    assert.equal(workbuddyStatus({ ...record, verified: true }, success, false).verified, true);
});
