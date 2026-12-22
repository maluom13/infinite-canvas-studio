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

/**
 * 证据型投放使用同一份商品事实生成视频和发布文案。
 * 重点是把可核对的形态、材质、使用关系放进每个镜头，避免为了“爆款”补写无法确认的功效和参数。
 */
export function buildEvidenceProductVariants(
    input: Omit<Partial<ProductBrief>, "category" | "shotSeconds"> & {
        productName?: string;
        category?: ProductCategory;
        shotSeconds?: 5 | 6 | 8 | 10 | 15 | 20 | 30;
    },
): ProductMatrixVariant[] {
    const variants = buildProductMatrixVariants(input);
    const facts = (input.sellingPoints || "商品外观、材质与使用关系").trim();
    const evidenceRule = `证据型拍摄约束：只使用商品原图与已填写资料可确认的事实（${facts}），不新增功效、参数、销量、评价或品牌背书；每镜只展示一个可核对细节，商品外观、颜色、比例、配件和标识保持一致。`;
    const platformCopy: Record<MatrixVariantId, { title: string; caption: string }> = {
        "luxury-brand": {
            title: `${input.productName?.trim() || "精选单品"}｜先看轮廓，再看细节`,
            caption: `把镜头交给实物。先看${facts.split(/[、，,；;]+/).slice(0, 2).join("、")}，再看它在${input.scene?.trim() || "真实空间"}里的使用关系。发布前请按实物核对画面。`,
        },
        "vertical-lifestyle": {
            title: `${input.productName?.trim() || "精选单品"}实拍细节｜放回日常看质感`,
            caption: `不堆参数，只把商品放回日常。镜头依次展示${facts.split(/[、，,；;]+/).slice(0, 2).join("、")}和实际摆放关系，适合收藏后再慢慢对照。`,
        },
        "kinetic-conversion": {
            title: `${input.productName?.trim() || "精选单品"}值不值得看｜先给你看实物`,
            caption: `先看清楚再决定。开场给出整体轮廓，中段放大可见细节，结尾回到使用场景。所有信息以商品图和资料为准。`,
        },
    };
    return variants.map((variant) => {
        const copy = platformCopy[variant.id];
        const narration = variant.narration
            .split("\n")
            .map((line, index) => {
                const clean = line.replace(/^旁白（[^）]+）：/, "").trim();
                const prefix = index === 0 ? "先看整体轮廓" : index === 1 ? "再看可见细节" : index === 2 ? "放回实际场景" : "最后回到实物";
                return `旁白（克制清晰）：${prefix}，${clean.replace(/真正|大家|用过就回不去|幸福感直接拉满|这次真的选对了/g, "")}`;
            })
            .join("\n");
        return {
            ...variant,
            sellingPoints: `${facts}；${evidenceRule}`,
            socialTitle: copy.title,
            socialCaption: copy.caption,
            narration,
        };
    });
}

/** 生成证据型投放文案卡，明确五个平台的改写边界，避免跨平台改写成另一件商品。 */
export function formatEvidenceSocialDoc(productName: string, variants: ProductMatrixVariant[]): string {
    const platformRules = [
        "抖音：前3秒先给整体轮廓或一个可见细节，正文只保留一个行动引导。",
        "小红书：先写真实使用场景，再写材质与外观细节，标签控制在3至5个。",
        "视频号：标题说清商品和观看收益，正文补充使用关系，不使用夸张功效词。",
        "哔哩哔哩：保留拍摄过程和细节对照，标题与正文都不新增商品资料。",
        "快手：使用真实口吻讲清看到的细节和使用动作，发布前核对商品图。",
    ];
    return [
        `# 📌 ${productName} · 证据型投放卡`,
        "",
        "## 发布前核对",
        "- 只发布商品图和已确认资料能证明的内容。",
        "- 不补写功效、参数、销量、评价、折扣或品牌背书。",
        "- 画面先展示事实，再给购买或收藏引导。",
        "",
        "## 五平台改写边界",
        ...platformRules.map((rule) => `- ${rule}`),
        "",
        ...variants.flatMap((variant, index) => [
            `## ${index + 1}. ${variant.label}`,
            `- **建议标题**：${variant.socialTitle}`,
            `- **建议正文**：${variant.socialCaption}`,
            `- **推荐标签**：${variant.hashtags.slice(0, 5).join(" ")}`,
            "- **旁白与镜头对应**：",
            ...variant.narration.split("\n").map((line) => `  - ${line}`),
            "",
        ]),
    ].join("\n");
}
