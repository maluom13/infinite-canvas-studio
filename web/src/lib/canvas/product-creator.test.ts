import test from "node:test";
import assert from "node:assert/strict";
import { creatorBrief, parseReview } from "./product-creator";

test("真人带货和已确认的跨项目偏好可独立启用", () => {
    assert.equal(creatorBrief(false,"  "), "");
    assert.match(creatorBrief(true,"少用形容词"), /真人带货[\s\S]+少用形容词/);
    assert.doesNotMatch(creatorBrief(false,"窗边光"), /真人带货/);
    assert.match(creatorBrief(false,"窗边光"), /窗边光/);
});
test("抽帧审片必须有明确的结论和说明", () => {
    for (const text of ["", "通过", "{}", '{"status":"通过","note":" "}']) assert.equal(parseReview(text).status,"未完成");
    for (const status of ["通过","需复核"]) {
        assert.deepEqual(parseReview(JSON.stringify({status,note:"尾帧"})), {status,note:"尾帧"});
    }
});
