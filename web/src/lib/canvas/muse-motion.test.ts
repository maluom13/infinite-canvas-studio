import test from "node:test";
import assert from "node:assert/strict";
import {museMotion,frameAnchor} from "./muse-motion";
import {productTrio,buildProductMotionPrompt,buildProductTvcDirectorPrompt,buildProductTvcFallbackPlan} from "./product-tvc";
import {readFrameCheck} from "./frame-check";

test("Muse 三镜保留真实附件与商品，四条候选节奏不同，手动稿不改",()=>{
    productTrio("企鹅钥匙扣",6).forEach((shot,index)=>{
        const prompt="首帧：@[node:k1]\n"+buildProductMotionPrompt(shot,"企鹅钥匙扣","黑白纹理","无关场景",6,"9:16");
        const args={prompt,index,total:3,seconds:6,automatic:true};
        const takes=[1,2,3,4].map(take=>museMotion({...args,take}));
        assert.equal(new Set(takes).size,4);
        assert.equal(museMotion({...args,take:1,automatic:false}),prompt);
        for(const text of takes){
            assert.ok(text.includes("@[node:k1]") && text.includes("企鹅钥匙扣"));
            assert.ok(!text.includes("无关场景"));
            assert.ok(text.includes(["开场让","集中展示","收尾让"][index]));
        }
    });
});
test("审图跨批次按镜赋值，拒绝额外节点，固定机位保持",()=>{
    const anchors:string[]=[];
    readFrameCheck(JSON.stringify({frames:[{status:"通过",anchor:"黑色轮廓"}]}),1,4,anchors);
    assert.equal(anchors[4],"黑色轮廓");
    assert.equal(frameAnchor({status:"通过",anchor:"@[node:x]"}),"");
    const text=museMotion({prompt:"以输入首帧直接起拍\n运镜：固定",index:0,total:1,take:2,seconds:6,automatic:true,anchor:anchors[4]});
    assert.match(text,/固定构图/);
    assert.match(text,/黑色轮廓/);
});

test("活体三镜展示不同动作，15 秒保持单镜，动物造型商品保持静物",()=>{
    const opts={productName:"小太阳鹦鹉",sellingPoints:"粉色弯喙",category:"auto",tone:"fresh",visualStyle:"realistic",ratio:"9:16",segments:3,shotSeconds:15} as const;
    const director=buildProductTvcDirectorPrompt(opts);
    assert.match(director,/物种特有行为/);
    assert.doesNotMatch(director,/商品静置|工艺/);
    const shots=buildProductTvcFallbackPlan(opts).shots;
    shots.forEach((shot,index)=>{
        const prompt=buildProductMotionPrompt(shot,opts.productName,"粉色弯喙","室内",15,"9:16");
        const text=museMotion({prompt,index,total:3,seconds:15,take:1,automatic:true});
        assert.match(text,[/歪头/,/梳一下/,/后拉/][index]);
        assert.match(text,/恰好 15 秒/);
        assert.doesNotMatch(text,/商品|部件|\d+-\d+秒|沿首帧视角平顺运动/);
    });
    assert.match(buildProductTvcDirectorPrompt({...opts,productName:"鹦鹉钥匙扣"}),/商品广告摄影师/);
});
