import test from "node:test";
import assert from "node:assert/strict";
import { canSubmit, retryPlatforms } from "./publication";

test("重试只含原作品失败的平台，文案生成失败前未提交时保留原目标", () => {
    const ids = ["tencent", "kuaishou"] as const;
    assert.deepEqual(retryPlatforms([...ids], [{ platform: "kuaishou" }, { platform: "douyin" }]), ["kuaishou"]);
    assert.deepEqual(retryPlatforms([...ids], []), []);
    assert.deepEqual(retryPlatforms([...ids]), [...ids]);
});

test("登录过期、上传中和独立窗口核对中不能重复提交", () => {
    const ready = { platform: "kuaishou", connected: true, message: "", state: "connected" };
    assert.equal(canSubmit(ready), true);
    assert.equal(canSubmit(undefined), false);
    for (const state of ["expired", "waiting", "reviewing", "publishing"]) assert.equal(canSubmit({ ...ready, state }), false);
});
