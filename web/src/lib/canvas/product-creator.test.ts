import test from "node:test";
import assert from "node:assert/strict";
import { creatorBrief, parseReview } from "./product-creator";

test("真人带货和已确认的跨项目偏好可独立启用", () => {
    assert.equal(creatorBrief(false,"  "), "");
    const ugc = creatorBrief(true,"少用形容词");
    assert.match(ugc, /真人带货[\s\S]+少用形容词/);
    assert.match(ugc, /前1至2秒/);
    assert.match(ugc, /固定中近景/);
    assert.match(ugc, /白字黑描边/);
    assert.match(ugc, /不凭空增加人物/);
    const live = creatorBrief(true, "", true);
    assert.match(live, /直播切片/);
    assert.match(live, /1:1方形近景/);
    assert.match(live, /不生成礼物数、评论、平台标志/);
    assert.doesNotMatch(creatorBrief(false,"窗边光"), /真人带货/);
    assert.match(creatorBrief(false,"窗边光"), /窗边光/);
});
test("抽帧审片必须有明确的结论和说明", () => {
    for (const text of ["", "通过", "{}", '{"status":"通过","note":" "}']) assert.equal(parseReview(text).status,"未完成");
    for (const status of ["通过","需复核"]) {
        assert.deepEqual(parseReview(JSON.stringify({status,note:"尾帧"})), {status,note:"尾帧"});
    }
});
