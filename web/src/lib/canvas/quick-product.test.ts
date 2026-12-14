import assert from "node:assert/strict";
import test from "node:test";
import { quickProductPlan } from "./quick-product";
import { buildProductKeyframePrompt, buildProductMotionPrompt } from "./product-tvc";

const facts = {clear:true, name:"红苹果", appearance:"红色圆形果身", details:["短果柄","浅色斑点"], lines:["桌上摆着一颗红苹果。","仔细看，果皮上还有浅色斑点。","短果柄微微向一边弯着。"]};
test("快捷成片仅按识别结果构建三镜和对应旁白", () => {
    const plan = quickProductPlan(JSON.stringify(facts));
    assert.equal(plan.shots.length,3);
    assert.equal(plan.narration?.split("\n").length,3);
    for (const [index,shot] of plan.shots.entries()) {
        const frame = buildProductKeyframePrompt({shot,index,total:3,productName:plan.title,sellingPoints:plan.appearance,tone:"fresh",visualStyle:"realistic",ratio:"9:16"});
        const motion = buildProductMotionPrompt(shot,plan.title,plan.appearance,plan.style,6,"9:16");
        assert.match(frame,/红苹果/);
        assert.doesNotMatch(frame,/马克杯|胡桃木|0-5秒/);
        assert.match(motion,/5-6秒/);
        assert.match(motion,/浅色斑点/);
    }
});
test("无依据的卖点、无关文案和不清晰图片不会回退随机商品",()=>{
    for (const result of [{clear:false},{...facts,details:["保温","浅色斑点"]},{...facts,lines:["红苹果非常好看","买一送一今天特价","换成其它产品"]},{...facts,lines:[]}]) {
        assert.throws(()=>quickProductPlan(JSON.stringify(result)),/未提交/);
    }
    assert.throws(()=>quickProductPlan("not json"),/未提交/);
});
