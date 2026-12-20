/**
 * 商品「一图多爆款」矩阵裂变引擎：
 * 基于同一张商品原图与商品简报，一次性生成 3 套差异化商业脚本与投放规格：
 *   1. 高奢品牌大片（16:9 横屏 · 杂志光影 · 院线质感）
 *   2. 抖音/小红书竖屏种草（9:16 竖屏 · 晨光生活 · 强治愈种草）
 *   3. 痛点对比/爆款带货（9:16 竖屏 · 快节奏钩子 · 高转化口播）
 * 并附带五平台（抖音/小红书/视频号/B站/快手）通用爆款文案与话题标签。
 */

import {
    buildProductProductionParams,
    detectProductCategory,
    type ProductBrief,
    type ProductCategory,
    type ProductTvcTone,
} from "./product-tvc";
import type { FilmVisualStyle } from "./auto-short-film";

export type MatrixVariantId = "luxury-brand" | "vertical-lifestyle" | "kinetic-conversion";

export type ProductMatrixVariant = {
    id: MatrixVariantId;
    badge: string;
    label: string;
    platformHint: string;
    productName: string;
    category: Exclude<ProductCategory, "auto">;
    tone: ProductTvcTone;
    visualStyle: FilmVisualStyle;
    ratio: "16:9" | "9:16";
    segments: number;
    shotSeconds: 6 | 10 | 15 | 20 | 30;
    transition: "none" | "fade" | "dissolve";
    subtitleStyle: "outline" | "bar" | "punch" | "yellow" | "minimal";
    letterbox: boolean;
    sellingPoints: string;
    scene: string;
    audience: string;
    slogan: string;
    appearance: string;
    narration: string;
    introTitle: string;
    socialTitle: string;
    socialCaption: string;
    hashtags: string[];
};

const CATEGORY_TAGS: Record<Exclude<ProductCategory, "auto">, string[]> = {
    apparel: ["#高级感穿搭", "#秋冬大衣", "#质感服饰", "#显瘦穿搭", "#ootd"],
    bedding: ["#提升幸福感的好物", "#卧室改造", "#睡眠好物", "#五星级床品", "#家居美学"],
    drinkware: ["#高颜值水杯", "#桌面好物", "#咖啡日常", "#器物美学", "#生活仪式感"],
    toy: ["#潮玩手办", "#盲盒开箱", "#桌面摆件", "#收藏级潮玩", "#治愈好物"],
    beauty: ["#精简护肤", "#高奢美妆", "#质感好物", "#氛围感妆容", "#变美日常"],
    electronics: ["#数码好物", "#桌面搭配", "#科技美学", "#旗舰新品", "#效率神器"],
    food: ["#美食推荐", "#治愈下午茶", "#神仙美味", "#一口惊艳", "#吃货日常"],
    general: ["#宝藏好物", "#生活美学", "#提升幸福感", "#高颜值单品", "#好物分享"],
};

export function buildProductMatrixVariants(
    input: Omit<Partial<ProductBrief>, "category" | "shotSeconds"> & {
        productName?: string;
        category?: ProductCategory;
        shotSeconds?: 5 | 6 | 8 | 10 | 15 | 20 | 30;
    },
): ProductMatrixVariant[] {
    const productName = (input.productName || "精选单品").trim();
    const baseSelling = (input.sellingPoints || "细腻材质质感、实用与颜值兼备").trim();
    const baseScene = (input.scene || "极简高级生活空间").trim();
    const baseAudience = (input.audience || "讲究生活品质的都市人群").trim();
    const baseSlogan = (input.slogan || productName).trim();
    const appearance = (input.appearance || "").trim();
    const category = detectProductCategory(`${productName} ${baseSelling}`, input.category || "auto");
    const tags = CATEGORY_TAGS[category];
    const resolvedShotSeconds: 6 | 10 | 15 | 20 | 30 =
        input.shotSeconds === 30 || input.shotSeconds === 20 || input.shotSeconds === 15 || input.shotSeconds === 10
            ? input.shotSeconds
            : 6;
    const resolvedSegments = resolvedShotSeconds >= 30 ? 1 : resolvedShotSeconds >= 15 ? 2 : 4;

    const luxuryParams = buildProductProductionParams({
        productName,
        sellingPoints: baseSelling,
        scene: baseScene,
        audience: baseAudience,
        slogan: baseSlogan,
        category,
        tone: "luxury",
    });

    const freshScene = `${baseScene}，清晨柔和窗光与生活细节氛围`;
    const freshParams = buildProductProductionParams({
        productName,
        sellingPoints: baseSelling,
        scene: freshScene,
        audience: baseAudience,
        slogan: baseSlogan,
        category,
        tone: "fresh",
    });

    const kineticNarration = [
        `旁白（干脆利落）：别再将就那些千篇一律的普通款了，真正好用的${productName}长这样。`,
        `旁白（节奏有力）：细节放大看——${baseSelling.split(/[、，,;；]+/).slice(0, 2).join("加上")}，上手一秒就能感受到差距。`,
        `旁白（热烈生动）：放在${baseScene}里随手一拍都是大片，${baseAudience}用过就回不去。`,
        `旁白（铿锵收尾）：${productName}——${baseSlogan}，这次真的选对了。`,
    ].join("\n");

    return [
        {
            id: "luxury-brand",
            badge: "版本 1 · 品牌大片",
            label: "高奢横屏品牌片 (16:9)",
            platformHint: "适合 B站 / 品牌官网 / 详情页头图 / 投影大屏",
            productName,
            category,
            tone: "luxury",
            visualStyle: luxuryParams.visualStyle,
            ratio: "16:9",
            segments: resolvedSegments,
            shotSeconds: resolvedShotSeconds,
            transition: "dissolve",
            subtitleStyle: "minimal",
            letterbox: true,
            sellingPoints: baseSelling,
            scene: baseScene,
            audience: baseAudience,
            slogan: baseSlogan,
            appearance,
            narration: luxuryParams.narration,
            introTitle: baseSlogan.slice(0, 12),
            socialTitle: `质感封神！这支${productName}品牌大片太高级了`,
            socialCaption: `${baseSlogan}。从光影轮廓到材质微距，每一帧都在诠释「${productName}」的克制与质感。${tags.slice(0, 4).join(" ")}`,
            hashtags: tags,
        },
        {
            id: "vertical-lifestyle",
            badge: "版本 2 · 竖屏种草",
            label: "抖音/小红书治愈种草 (9:16)",
            platformHint: "适合 小红书 / 视频号 / 抖音自然流种草",
            productName,
            category,
            tone: "fresh",
            visualStyle: "realistic",
            ratio: "9:16",
            segments: resolvedSegments,
            shotSeconds: resolvedShotSeconds,
            transition: "fade",
            subtitleStyle: "outline",
            letterbox: false,
            sellingPoints: `${baseSelling}、真实日常治愈体验`,
            scene: freshScene,
            audience: baseAudience,
            slogan: baseSlogan,
            appearance,
            narration: freshParams.narration,
            introTitle: baseSlogan.slice(0, 10),
            socialTitle: `被问爆的${productName}！放在家里幸福感直接拉满`,
            socialCaption: `最近入手最满意的一件好物就是${productName}～${baseSelling}，每天用都觉得很治愈！${tags.slice(0, 4).join(" ")}`,
            hashtags: tags,
        },
        {
            id: "kinetic-conversion",
            badge: "版本 3 · 爆款带货",
            label: "高燃痛点转化带货 (9:16)",
            platformHint: "适合 抖音带货 / 快手 / 信息流投流测款",
            productName,
            category,
            tone: "kinetic",
            visualStyle: "realistic",
            ratio: "9:16",
            segments: resolvedSegments,
            shotSeconds: resolvedShotSeconds,
            transition: "none",
            subtitleStyle: "punch",
            letterbox: false,
            sellingPoints: `直击痛点升级、${baseSelling}`,
            scene: `高反差光影特写与${baseScene}快速切换`,
            audience: baseAudience,
            slogan: baseSlogan,
            appearance,
            narration: kineticNarration,
            introTitle: `${productName.slice(0, 8)}实测`,
            socialTitle: `别再乱买踩坑了！${productName}到底值不值得入？`,
            socialCaption: `3 秒看懂为什么大家都换成了${productName}：${baseSelling}！${baseSlogan} ${tags.slice(0, 4).join(" ")}`,
            hashtags: tags,
        },
    ];
}

/** 生成放在画布上的矩阵投放文案卡（方便一键复制到五平台发布）。 */
export function formatMatrixSocialDoc(productName: string, variants: ProductMatrixVariant[]): string {
    return [
        `# 🛍️ ${productName} · 一图三爆款矩阵投放文案`,
        "",
        ...variants.flatMap((v, idx) => [
            `## ${idx + 1}. ${v.label}（${v.platformHint}）`,
            `- **爆款标题**：${v.socialTitle}`,
            `- **发布正文**：${v.socialCaption}`,
            `- **推荐标签**：${v.hashtags.join(" ")}`,
            `- **四幕口播稿**：`,
            ...v.narration.split("\n").map((line) => `  - ${line}`),
            "",
        ]),
    ].join("\n");
}
