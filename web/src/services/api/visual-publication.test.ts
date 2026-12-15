import assert from "node:assert/strict";
import test from "node:test";
import { copyPlatforms, parseVisualCopies, supportsSubmission } from "./visual-publication";

test("五平台文案按平台回填，话题去重，浏览器投稿不进自动提交", () => {
    const ids = copyPlatforms.map(p=>p.id);
    const copies = ids.map(platform=>({platform,title:platform,description:"样片",tags:["#色彩","色彩","天空，河流"]})).reverse();
    const result = parseVisualCopies(JSON.stringify({copies}),ids);
    assert.deepEqual(result.map(c=>c.title),ids);
    assert.deepEqual(result[0].tags,["色彩","天空","河流"]);
    assert.deepEqual(ids.filter(supportsSubmission),["tencent","kuaishou","douyin"]);
    assert.throws(()=>parseVisualCopies(JSON.stringify({copies:copies.slice(1)}),ids));
});
