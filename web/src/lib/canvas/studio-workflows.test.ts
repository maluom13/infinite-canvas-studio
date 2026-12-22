import assert from "node:assert/strict";
import test from "node:test";

import { buildEvidenceProductVariants, buildProductMatrixVariants, formatEvidenceSocialDoc, formatMatrixSocialDoc } from "./product-matrix";
import { buildNextEpisodePremise, type SeriesEpisodeSnapshot } from "./series-continuation";
import { buildRoleReplacementPrompt, buildViralCloneFallback, buildViralClonePrompt, parseViralCloneBlueprint } from "./viral-clone";

test("一图三爆款矩阵：生成 16:9 高奢 + 9:16 种草 + 9:16 转化三套差异化方案与五平台文案", () => {
    const variants = buildProductMatrixVariants({
        productName: "鼠尾草绿木纹柄陶瓷马克杯",
        sellingPoints: "哑光釉面质感、胡桃木防烫手柄",
        scene: "晨光原木咖啡桌",
        audience: "都市白领",
        slogan: "把清晨握在手里",
        category: "drinkware",
    });
    assert.equal(variants.length, 3);
    assert.equal(variants[0].ratio, "16:9");
    assert.equal(variants[0].tone, "luxury");
    assert.equal(variants[1].ratio, "9:16");
    assert.equal(variants[1].tone, "fresh");
    assert.equal(variants[2].ratio, "9:16");
    assert.equal(variants[2].tone, "kinetic");
    assert.ok(variants.every((v) => v.narration.split("\n").length === 4));
    const doc = formatMatrixSocialDoc("鼠尾草绿木纹柄陶瓷马克杯", variants);
    assert.match(doc, /一图三爆款矩阵投放文案/);
    assert.match(doc, /爆款标题/);
});

test("证据型投放：沿用三种画幅并把事实约束写入视频提示与五平台文案卡", () => {
    const variants = buildEvidenceProductVariants({
        productName: "青釉胡桃木马克杯",
        sellingPoints: "哑光釉面、胡桃木防烫手柄",
        scene: "晨光原木咖啡桌",
        audience: "都市白领",
        slogan: "把清晨握在手里",
        category: "drinkware",
        shotSeconds: 10,
    });
    assert.equal(variants.length, 3);
    assert.ok(variants.every((v) => v.sellingPoints.includes("证据型拍摄约束")));
    assert.ok(variants.every((v) => !/用过就回不去|幸福感直接拉满|大家都换成/.test(v.narration + v.socialCaption)));
    const doc = formatEvidenceSocialDoc("青釉胡桃木马克杯", variants);
    assert.match(doc, /证据型投放卡/);
    assert.match(doc, /抖音/);
    assert.match(doc, /小红书/);
    assert.match(doc, /不补写功效、参数、销量/);
});

test("多集连载工作台：自动递增集数、继承角色名并生成前情承接主题", () => {
    const prev: SeriesEpisodeSnapshot = {
        id: "ep-1",
        projectId: "proj-1",
        seriesTitle: "雨夜密旨",
        episodeNumber: 1,
        premise: "雨夜古街，锦衣卫首领沈砚拦截密使夺回半枚虎符",
        genre: "ancient",
        visualStyle: "realistic",
        ratio: "16:9",
        shotSeconds: 6,
        segments: 6,
        characters: [
            { name: "沈砚", desc: "玄衣锦衣卫", nodeId: "node-1" },
            { name: "苏梨", desc: "红衣密探", nodeId: "node-2" },
        ],
        sceneRefNodeId: "scene-1",
        voiceMode: "ai",
        createdAt: Date.now(),
    };
    const next = buildNextEpisodePremise(prev, "暗巷中突然杀出东厂死士，虎符背后暗藏密文");
    assert.equal(next.nextEpisodeNumber, 2);
    assert.equal(next.introTitle, "雨夜密旨·第2集");
    assert.match(next.premise, /第1集前情/);
    assert.match(next.premise, /沈砚、苏梨/);
    assert.match(next.premise, /东厂死士/);
});

test("爆款视频拆镜仿拍：提示词构造、JSON 解析与离线兜底完整可用", () => {
    const prompt = buildViralClonePrompt({
        targetType: "product",
        subjectName: "云朵白鹅绒被",
        subjectDetails: "95%高蓬松白鹅绒",
        durationSec: 24,
        segmentCount: 4,
        ratio: "9:16",
    });
    assert.match(prompt, /云朵白鹅绒被/);
    assert.match(prompt, /3 秒钩子/);

    const fb = buildViralCloneFallback({
        targetType: "product",
        subjectName: "云朵白鹅绒被",
        subjectDetails: "95%高蓬松白鹅绒",
        segmentCount: 4,
        ratio: "9:16",
    });
    assert.equal(fb.shots.length, 4);
    assert.match(fb.shots[0].prompt, /商品外观锁/);
    assert.match(fb.pacingSummary, /开头动作钩子/);
    assert.doesNotMatch(fb.shots[1].prompt, /85mm f\/1\.8|海报级收尾/);

    const parsed = parseViralCloneBlueprint(
        '```json\n{"title":"云朵被爆款仿拍","pacingSummary":"快节奏3秒钩子","hookFormula":"慢镜落床","recommendedRatio":"9:16","recommendedTransition":"dissolve","shots":[{"index":1,"title":"镜1·云朵落床","beatRole":"开场钩子","durationSec":6,"shotScale":"中景","cameraAngle":"侧45°","cameraMove":"稳态缓推","referenceBeat":"开场吸睛","prompt":"【商品外观锁】锁死云朵白鹅绒被，慢动作落床呈现空气蓬松感。"}]}\n```',
        fb,
    );
    assert.equal(parsed.title, "云朵被爆款仿拍");
    assert.equal(parsed.shots[0].title, "镜1·云朵落床");
    assert.equal(parsed.recommendedTransition, "dissolve");
});

test("视频换角色：锁定原片动作镜头，并遵循头套打码等遮挡状态", () => {
    const prompt = buildRoleReplacementPrompt({ subjectName: "林默", subjectDetails: "黑色风衣、短发" });
    assert.match(prompt, /林默/);
    assert.match(prompt, /动作轨迹/);
    assert.match(prompt, /镜头机位/);
    assert.match(prompt, /\[视频1\]是唯一的原视频/);
    assert.match(prompt, /\[图1\]是唯一的角色参考图/);
    assert.match(prompt, /头套、面罩、帽子、打码/);
    assert.match(prompt, /忽略\[图1\]的背景、场景、姿势、动作/);
    assert.match(prompt, /只允许改变人物/);
    assert.match(prompt, /禁止新场景、换背景/);
    assert.match(prompt, /逐帧编辑/);
    assert.match(prompt, /同镜头数、同剪辑点/);
    assert.match(prompt, /无法只换人物，请停止并返回失败/);
});

test("Muse 30 秒长镜头：商品矩阵自动收敛为 1 段×30s，拆镜仿拍支持单镜 30s", () => {
    const variants30 = buildProductMatrixVariants({
        productName: "青釉胡桃木马克杯",
        sellingPoints: "哑光釉面、胡桃木手柄",
        shotSeconds: 30,
    });
    assert.equal(variants30.length, 3);
    assert.ok(variants30.every((v) => v.shotSeconds === 30 && v.segments === 1));

    const prompt30 = buildViralClonePrompt({
        targetType: "story",
        subjectName: "雨夜女侦探",
        subjectDetails: "霓虹街巷一镜到底",
        durationSec: 30,
        segmentCount: 1,
        ratio: "16:9",
    });
    assert.match(prompt30, /"durationSec":30/);
});

test("爆款拆镜仿拍：手动选择方形比例会写入提示词和蓝图", () => {
    const prompt = buildViralClonePrompt({
        targetType: "product",
        subjectName: "青釉马克杯",
        subjectDetails: "哑光釉面与木柄",
        durationSec: 12,
        segmentCount: 2,
        ratio: "1:1",
    });
    assert.match(prompt, /"recommendedRatio":"1:1"/);
    const blueprint = buildViralCloneFallback({ targetType: "product", subjectName: "青釉马克杯", subjectDetails: "哑光釉面与木柄", segmentCount: 2, ratio: "1:1" });
    assert.equal(blueprint.recommendedRatio, "1:1");
});
