import test from "node:test";
import assert from "node:assert/strict";
import { similarFrames, readFrameCheck } from "./frame-check";
import { parseReview } from "./product-creator";

const base={dhash:"0".repeat(64),tone:[1,0],aspect:1};
test("首帧跨镜比较会找出非相邻重复",()=>{
    const messages=similarFrames([base,{...base,dhash:"1".repeat(64)},base]);
    assert.equal(messages.length,1);
    assert.match(messages[0],/镜 1 与镜 3/);
});
test("色调或画幅明显不同不拦截",()=>{
    assert.deepEqual(similarFrames([base,{...base,tone:[0,1]},{...base,aspect:0.56}]),[]);
});
test("第二批首帧编号对应原始顺序",()=>{
    assert.deepEqual(readFrameCheck('{"frames":[{"status":"通过"},{"status":"复核","reason":"换款"}]}',2,4),["镜 6 · 换款"]);
});
test("未完成的审图结果不能自动放行",()=>{
    for(const x of ['{}','{"frames":[]}','{"frames":[{"status":"复核"}]}','{"frames":[{"status":"未知"}]}'])
        assert.throws(()=>readFrameCheck(x,1,0));
});
test("评分只接受范围内整数，保留复核状态",()=>{
    for(const score of [0,89,100,-1,101,2.5]){
        const result=parseReview(JSON.stringify({status:"需复核",score,note:"配件不一致"}));
        assert.equal(result.status,"需复核");
        assert.equal(result.score,[0,89,100].includes(score)?score:undefined);
    }
});

test("同色近似构图在提交视频前提示",()=>{
    assert.equal(similarFrames([base,{...base,dhash:"1".repeat(10)+"0".repeat(54)}]).length,1);
});
