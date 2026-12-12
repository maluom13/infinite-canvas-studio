import assert from "node:assert/strict";
import test from "node:test";

import {
    buildProductKeyframePrompt,
    buildProductTvcDirectorPrompt,
    buildProductTvcFallbackPlan,
    detectProductCategory,
} from "./product-tvc";

test("商品大片：自动识别衣服/被子/杯子/玩具/数码等商品品类", () => {
    assert.equal(detectProductCategory("羊绒风衣外套"), "apparel");
    assert.equal(detectProductCategory("云朵鹅绒被四件套"), "bedding");
    assert.equal(detectProductCategory("极简陶瓷马克杯"), "drinkware");
    assert.equal(detectProductCategory("限量潮玩盲盒手办"), "toy");
    assert.equal(detectProductCategory("任意神秘单品", "electronics"), "electronics");
});

test("商品大片：SLCT 商业导演提示词、四幕兜底分镜与绝对锁品首帧提示词", () => {
    const prompt = buildProductTvcDirectorPrompt({
        productName: "云朵白鹅绒被",
        sellingPoints: "轻盈蓬松如云，晨光亲肤",
        category: "auto",
        tone: "fresh",
        visualStyle: "realistic",
        ratio: "16:9",
        segments: 4,
        shotSeconds: 6,
    });
    assert.match(prompt, /SLCT/);
    assert.match(prompt, /云朵白鹅绒被/);
    assert.match(prompt, /严格保持参考图中商品的造型/);

    const plan = buildProductTvcFallbackPlan({
        productName: "星光保温杯",
        sellingPoints: "冰爽锁温，露营便携",
        category: "drinkware",
        tone: "kinetic",
        visualStyle: "realistic",
        ratio: "16:9",
        segments: 4,
        shotSeconds: 6,
    });
    assert.equal(plan.shots.length, 4);
    assert.match(plan.shots[0].prompt, /商品外观锁/);
    assert.equal(plan.shots[1].beatRole, "反转高潮");

    const kf = buildProductKeyframePrompt({
        shot: plan.shots[0],
        index: 0,
        total: 4,
        productName: "星光保温杯",
        sellingPoints: "冰爽锁温",
        tone: "kinetic",
        visualStyle: "realistic",
        ratio: "16:9",
    });
    assert.match(kf, /绝对锁品/);
    assert.match(kf, /星光保温杯/);
});
