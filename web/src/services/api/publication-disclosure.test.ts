import test from "node:test";
import assert from "node:assert/strict";
import {declaredDescription} from "./publication-disclosure";

test("AI 使用声明和作品来源合并到预览，不修改原简介",()=>{
    assert.equal(declaredDescription("原文",{ai:"none"}),"原文");
    assert.equal(declaredDescription("原文",{ai:"generated"}),"原文\n\n本作品由 AI 生成");
    assert.equal(declaredDescription("",{ai:"partial",source:"adapted",credit:"作者",commercial:true,staged:true,note:"配音"}),
        "本作品含 AI 生成内容 · 二次创作 · 商业合作 · 剧情演绎，仅供娱乐 · 来源：作者 · 配音");
});
