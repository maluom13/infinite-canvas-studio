import assert from "node:assert/strict";
import test from "node:test";

import {
    buildProductTvcNarrationPrompt,
    buildProductBriefExtras,
    buildProductKeyframePrompt,
    buildProductMotionPrompt,
    buildProductProductionParams,
    buildProductRecognizePrompt,
    buildProductTvcDirectorPrompt,
    buildProductTvcFallbackPlan,
    detectProductCategory,
    parseProductRecognition,
    pickRandomTvcPreset,
    RANDOM_TVC_POOL,
    randomizeProductBrief,
} from "./product-tvc";
import { pickRandomMvPreset, RANDOM_MV_POOL } from "./music-video";

test("商品大片：自动识别衣服/被子/杯子/玩具/数码等商品品类", () => {
    assert.equal(detectProductCategory("羊绒风衣外套"), "apparel");
    assert.equal(detectProductCategory("云朵鹅绒被四件套"), "bedding");
    assert.equal(detectProductCategory("极简陶瓷马克杯"), "drinkware");
    assert.equal(detectProductCategory("限量潮玩盲盒手办"), "toy");
    assert.equal(detectProductCategory("任意神秘单品", "electronics"), "electronics");
});

test("商品大片：商业导演提示词、四幕兜底分镜与绝对锁品首帧提示词", () => {
    const prompt = buildProductTvcDirectorPrompt({
        productName: "云朵白鹅绒被",
        sellingPoints: "轻盈蓬松如云，晨光亲肤",
        category: "auto",
        tone: "fresh",
        visualStyle: "realistic",
        ratio: "16:9",
        segments: 4,
        shotSeconds: 8,
    });
    const shot = JSON.parse(prompt.trim().split("\n").pop()!).shots[0];
    assert.match(prompt, /云朵白鹅绒被/);
    assert.match(shot.prompt, /^【起始画面】/);
    assert.match(shot.prompt, /0-4秒[\s\S]*4-8秒/);
    assert.doesNotMatch(shot.prompt, /10秒/);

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
    for (const item of plan.shots) assert.doesNotMatch(item.prompt, /冰美式|热茶|冰珠|蒸汽/);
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
    assert.match(kf, /冰爽锁温/);
    assert.doesNotMatch(kf, /声音设计|秒稳帧定格/);
    const motion = buildProductMotionPrompt(plan.shots[0], "星光保温杯", "灰绿釉面", "原木桌面", 6, "16:9");
    assert.match(motion, /灰绿釉面/);
    assert.match(motion, /原木桌面/);
    assert.doesNotMatch(motion, /不得换脸|换装|无任何文字\/Logo/);
});

test("随机全套：商品大片与听歌成片均能避开当前项返回完整随机方案", () => {
    assert.ok(RANDOM_TVC_POOL.length >= 6);
    const firstTvc = RANDOM_TVC_POOL[0];
    const nextTvc = pickRandomTvcPreset(firstTvc.productName);
    assert.notEqual(nextTvc.productName, firstTvc.productName);
    assert.ok(nextTvc.studioImagePrompt.length > 20);

    assert.ok(RANDOM_MV_POOL.length >= 5);
    const firstMv = RANDOM_MV_POOL[0];
    const nextMv = pickRandomMvPreset(firstMv.premise);
    assert.notEqual(nextMv.premise, firstMv.premise);
    assert.ok(nextMv.bgmQuery.length > 2);
});

test("商品大片：AI 商品识别提示词/解析、随机卖点场景与补充信息拼接", () => {
    const prompt = buildProductRecognizePrompt("mug.jpg");
    assert.match(prompt, /productName/);
    assert.match(prompt, /sellingPoints/);

    const parsed = parseProductRecognition('```json\n{"productName":"青釉胡桃木马克杯","category":"drinkware","appearance":"磨砂青釉陶瓷配胡桃木手柄","sellingPoints":"防烫手柄、温润釉面","scene":"晨光窗边咖啡台","audience":"咖啡生活爱好者","slogan":"器物有光","tone":"luxury","visualStyle":"realistic","ratio":"16:9","transition":"dissolve","subtitleStyle":"minimal","letterbox":true,"segments":4,"narration":"旁白（低沉温柔）：晨光落进窗台，掌心握住一抹温润青釉。\\n旁白（克制细腻）：天然胡桃木弧形杯柄与哑光釉面相映成趣。\\n旁白（舒缓沉浸）：热气缓缓升腾，留住此刻从容。\\n旁白（笃定收束）：青釉胡桃木马克杯，器物有光。"}\n```');
    assert.ok(parsed);
    assert.equal(parsed.productName, "青釉胡桃木马克杯");
    assert.equal(parsed.category, "drinkware");
    assert.equal(parsed.scene, "晨光窗边咖啡台");
    assert.equal(parsed.tone, "luxury");
    assert.equal(parsed.ratio, "16:9");
    assert.equal(parsed.transition, "dissolve");
    assert.equal(parsed.subtitleStyle, "minimal");
    assert.equal(parsed.letterbox, true);
    assert.match(parsed.narration || "", /温润青釉/);

    const randCopy = randomizeProductBrief({ category: "drinkware", keepName: "青釉胡桃木马克杯", previous: parsed });
    assert.equal(randCopy.productName, "青釉胡桃木马克杯");
    assert.equal(randCopy.category, "drinkware");
    assert.ok(randCopy.scene.length > 2);
    assert.ok(randCopy.audience.length > 2);

    const extras = buildProductBriefExtras({ scene: parsed.scene, audience: parsed.audience, slogan: parsed.slogan, appearance: parsed.appearance });
    assert.match(extras, /主拍摄场景：晨光窗边咖啡台/);
    assert.match(extras, /目标人群：咖啡生活爱好者/);
    assert.match(extras, /外观要点：磨砂青釉陶瓷配胡桃木手柄/);

    const prodParams = buildProductProductionParams({
        productName: parsed.productName,
        sellingPoints: parsed.sellingPoints,
        scene: parsed.scene,
        slogan: parsed.slogan,
        category: parsed.category,
        tone: parsed.tone,
    });
    assert.equal(prodParams.segments, 4);
    assert.equal(prodParams.voiceMode, "ai");
    assert.equal(prodParams.matchBgm, true);
    assert.equal(prodParams.burnSubtitles, true);
    assert.match(prodParams.narration, /青釉胡桃木马克杯/);
    assert.equal(prodParams.narration.split("\n").length, 4);
    assert.ok(prodParams.narration.length >= 90);
    assert.equal(prodParams.introTitle, "器物有光");
});

test("广告重写按时长分配字数并切换叙述视角", () => {
    const prompts = Array.from({length: 5}, (_, variation) => buildProductTvcNarrationPrompt({
        productName: "外套", variation, previous: "旧开场", segments: 3, shotSeconds: 8,
    }));
    assert.equal(new Set(prompts).size, 5);
    assert.match(prompts[0], /旧开场/);
    assert.match(prompts[0], /48 字/); // 24 秒，按每秒两字给镜头留白
});

test("商品识别回填声音、字幕和时长，缺失商品资料时禁止随机补写", () => {
    const facts = {
        productName: "红苹果", appearance: "红色果皮，黄色条纹", sellingPoints:"果皮有细密光点",
        scene:"窗边白桌", audience:"水果爱好者", slogan:"一颗刚刚好", segments:3, shotSeconds:10,
        matchBgm:false, burnSubtitles:false, voiceGender:"female", voiceSpeed:1.15,
        narration:["旁白（轻声）：红苹果摆在窗边。","旁白（平静）：看看这些自然的条纹。","旁白（轻快）：一颗刚刚好。"],
    };
    const result = parseProductRecognition(JSON.stringify(facts));
    assert.ok(result);
    assert.equal(result.matchBgm,false);
    assert.equal(result.burnSubtitles,false);
    assert.equal(result.voiceGender,"female");
    assert.equal(result.voiceSpeed,1.15);
    assert.equal(result.shotSeconds,10);
    assert.equal(result.segments,3);
    assert.equal(result.narration,facts.narration.join("\n"));
    for (const field of ["productName","appearance","sellingPoints","narration","slogan","audience","scene"]) {
        assert.equal(parseProductRecognition(JSON.stringify({...facts,[field]:""})),null);
    }
    assert.equal(parseProductRecognition(JSON.stringify({...facts,clear:false})),null);
});
test("挂件广告三镜按全貌、结构和实际挂用推进", async () => {
    const { productTrio } = await import("./product-tvc");
    const shots = productTrio("企鹅钥匙扣", 6);
    assert.deepEqual(shots.map(s=>s.shotScale), ["全景","微距细节","中景"]);
    assert.match(shots[0].prompt,/静置/);
    assert.match(shots[1].prompt,/连接处/);
    assert.match(shots[2].prompt,/拉链/);
    assert.ok(shots.every(s=>s.prompt.includes("0-5秒")));
});

test("六镜广告的本地方案使用独立构图，尾镜不重复开场",()=>{
    for (const productName of ["黑色连帽女孩钥匙扣","亚麻衬衫","白瓷杯"]) {
        const plan=buildProductTvcFallbackPlan({productName,sellingPoints:"",category:"auto",tone:"fresh",visualStyle:"realistic",ratio:"9:16",segments:6,shotSeconds:10});
        assert.equal(plan.shots.length,6);
        assert.equal(new Set(plan.shots.map(s=>s.prompt.split("\n")[0])).size,6);
        assert.equal(new Set(plan.shots.map(s=>s.beatRole)).size,6);
        if(productName.includes("钥匙扣")){
            assert.match(plan.shots[0].prompt,/连接处/);
            assert.match(plan.shots[4].prompt,/帆布包/);
            assert.match(plan.shots[5].prompt,/负空间/);
        }
    }
});

test("广告识别和旁白重写按商品细节与实际镜数规划",async()=>{
    const {buildProductRecognizePrompt,buildProductTvcNarrationPrompt,productVoiceDirection}=await import("./product-tvc");
    assert.match(buildProductRecognizePrompt(),/两处可见细节/);
    for(const segments of [3,4,6]){
        const prompt=buildProductTvcNarrationPrompt({segments,shotSeconds:6,appearance:"蓝色泪眼，黄色靴子"});
        assert.ok(prompt.includes("输出 "+segments+" 行"));
        assert.ok(prompt.includes("黄色靴子"));
    }
    assert.equal(productVoiceDirection("  "),"");
    assert.match(productVoiceDirection("旁白（轻声）：听见钥匙响了吗？"),/听见钥匙响了吗/);
});
