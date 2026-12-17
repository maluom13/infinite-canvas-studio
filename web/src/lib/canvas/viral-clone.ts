/**
 * 爆款视频「一键拆镜仿拍」核心引擎：
 * 1. 分析参考爆款视频的节奏、镜数、景别轮换与钩子结构；
 * 2. 构造发给视觉/导演 AI 的拆镜复刻提示词，并解析为可直接送入导演分镜看板的 StoryboardCard 数组；
 * 3. 支持「商品仿拍」与「剧情/角色仿拍」双模式，离线兜底也能按爆款 3 秒钩子节奏拆出完整分镜。
 */

export type ViralCloneTargetType = "product" | "story";

export type ViralCloneShot = {
    index: number;
    title: string;
    beatRole: string;
    durationSec: number;
    shotScale: string;
    cameraAngle: string;
    cameraMove: string;
    referenceBeat: string;
    prompt: string;
};

export type ViralCloneBlueprint = {
    title: string;
    pacingSummary: string;
    hookFormula: string;
    recommendedRatio: "16:9" | "9:16";
    recommendedTransition: "none" | "fade" | "dissolve";
    shots: ViralCloneShot[];
};

export function buildViralClonePrompt(options: {
    targetType: ViralCloneTargetType;
    subjectName: string;
    subjectDetails: string;
    durationSec: number;
    segmentCount: number;
    ratio: "16:9" | "9:16";
}): string {
    const { targetType, subjectName, subjectDetails, durationSec, segmentCount, ratio } = options;
    const perShot = Math.max(4, Math.min(10, Math.round(durationSec / Math.max(1, segmentCount))));
    const roleDesc =
        targetType === "product"
            ? `你要把参考爆款视频的镜头语言、剪辑节奏、景别反差与情绪起伏，1:1 复刻迁移到新商品「${subjectName || "精选商品"}」（卖点/外观：${subjectDetails || "高级质感"}）上，且每镜必须强锁参考商品外观不变形。`
            : `你要把参考爆款视频的镜头语言、剪辑节奏、景别反差与戏剧张力，1:1 复刻迁移到新主角/新题材「${subjectName || "原创短剧"}」（设定：${subjectDetails || "电影级情绪张力"}）上，保持原班主角外貌一致。`;

    return [
        `你是一位顶级短视频爆款拆镜导演（精通抖音/小红书百万赞广告与短剧视听语法）。`,
        `这张横向拼接图是参考爆款视频按时间顺序抽取的 ${segmentCount} 个关键帧（全片约 ${Math.round(durationSec)} 秒）。`,
        roleDesc,
        `严禁照抄原视频里的旧商品或旧人物，只复刻它的【构图景别、机位角度、运镜节奏、光影氛围与 3 秒钩子结构】！`,
        `只输出合法 JSON，不要多余解释：`,
        JSON.stringify({
            title: "4~10字仿拍成片标题",
            pacingSummary: "≤35字总结原视频的剪辑节奏与吸睛法则",
            hookFormula: "≤30字总结前 3 秒黄金钩子套路",
            recommendedRatio: ratio,
            recommendedTransition: "none|fade|dissolve 之一",
            shots: [
                {
                    index: 1,
                    title: "镜1·黄金钩子开场",
                    beatRole: "开场钩子",
                    durationSec: perShot,
                    shotScale: "特写/近景/中近景/中景/全景/微距细节",
                    cameraAngle: "侧45°/侧面逆光/低机位仰拍/高机位俯拍/过肩",
                    cameraMove: "稳态缓推/缓慢横移/弧形环绕/低机位跟拍/缓慢后拉",
                    referenceBeat: "≤25字说明这一镜对应参考爆款的什么视觉节奏",
                    prompt: "可直接送给视频模型执行的详细中文分镜提示词（含主体外观锁、布光、单镜连贯动作与声音设计，严禁出现任何文字水印）",
                },
            ],
        }),
        `要求 shots 数组严格包含 ${segmentCount} 条分镜，每镜景别与运镜必须拉开反差。`,
    ].join("\n");
}

export function parseViralCloneBlueprint(raw: string, fallback: ViralCloneBlueprint): ViralCloneBlueprint {
    if (!raw) return fallback;
    const match = /\{[\s\S]*\}/.exec(raw);
    if (!match) return fallback;
    try {
        const data = JSON.parse(match[0]) as Record<string, unknown>;
        const rawShots = Array.isArray(data.shots) ? data.shots : [];
        if (!rawShots.length) return fallback;
        const shots: ViralCloneShot[] = rawShots.map((item, idx) => {
            const rec = (item || {}) as Record<string, unknown>;
            const fb = fallback.shots[idx % fallback.shots.length];
            const prompt = typeof rec.prompt === "string" && rec.prompt.trim().length > 10 ? rec.prompt.trim() : fb.prompt;
            return {
                index: idx + 1,
                title: typeof rec.title === "string" && rec.title.trim() ? rec.title.trim() : fb.title,
                beatRole: typeof rec.beatRole === "string" && rec.beatRole.trim() ? rec.beatRole.trim() : fb.beatRole,
                durationSec: typeof rec.durationSec === "number" && rec.durationSec >= 3 ? Math.round(rec.durationSec) : fb.durationSec,
                shotScale: typeof rec.shotScale === "string" && rec.shotScale.trim() ? rec.shotScale.trim() : fb.shotScale,
                cameraAngle: typeof rec.cameraAngle === "string" && rec.cameraAngle.trim() ? rec.cameraAngle.trim() : fb.cameraAngle,
                cameraMove: typeof rec.cameraMove === "string" && rec.cameraMove.trim() ? rec.cameraMove.trim() : fb.cameraMove,
                referenceBeat: typeof rec.referenceBeat === "string" && rec.referenceBeat.trim() ? rec.referenceBeat.trim() : fb.referenceBeat,
                prompt,
            };
        });
        const recTrans = typeof data.recommendedTransition === "string" ? data.recommendedTransition : "";
        const recommendedTransition = (["none", "fade", "dissolve"].includes(recTrans) ? recTrans : fallback.recommendedTransition) as "none" | "fade" | "dissolve";
        const recRatio = data.recommendedRatio === "9:16" || data.recommendedRatio === "16:9" ? data.recommendedRatio : fallback.recommendedRatio;
        return {
            title: typeof data.title === "string" && data.title.trim() ? data.title.trim() : fallback.title,
            pacingSummary: typeof data.pacingSummary === "string" && data.pacingSummary.trim() ? data.pacingSummary.trim() : fallback.pacingSummary,
            hookFormula: typeof data.hookFormula === "string" && data.hookFormula.trim() ? data.hookFormula.trim() : fallback.hookFormula,
            recommendedRatio: recRatio,
            recommendedTransition,
            shots,
        };
    } catch {
        return fallback;
    }
}

export function buildViralCloneFallback(options: {
    targetType: ViralCloneTargetType;
    subjectName: string;
    subjectDetails: string;
    segmentCount: number;
    ratio: "16:9" | "9:16";
}): ViralCloneBlueprint {
    const { targetType, subjectName, subjectDetails, ratio } = options;
    const count = Math.max(2, Math.min(8, Math.round(options.segmentCount || 4)));
    const subject = (subjectName || (targetType === "product" ? "精选单品" : "原创主角")).trim();
    const detail = (subjectDetails || "电影级光影质感与强视觉反差").trim();
    const templates: Array<Omit<ViralCloneShot, "index" | "prompt"> & { action: string }> = [
        {
            title: "镜1·3秒强钩子开场",
            beatRole: "开场钩子",
            durationSec: 6,
            shotScale: "特写",
            cameraAngle: "侧面逆光",
            cameraMove: "稳态缓推",
            referenceBeat: "复刻爆款前3秒视觉冲击与光线唤醒",
            action: targetType === "product"
                ? `一道锐利电影光束划过「${subject}」主体轮廓，材质高光瞬间点亮，背景深邃留白`
                : `「${subject}」在强反差光影中骤然抬头回眸，眼神锁定前景引发悬念`,
        },
        {
            title: "镜2·核心细节微距",
            beatRole: "铺陈推进",
            durationSec: 6,
            shotScale: "微距细节",
            cameraAngle: "侧45°",
            cameraMove: "缓慢横移",
            referenceBeat: "复刻中段贴近微距建立信任感与高级感",
            action: targetType === "product"
                ? `85mm f/1.8 浅景深贴近「${subject}」的材质纹理与工艺细节（${detail}），丝滑滑轨横移`
                : `近距离捕捉「${subject}」的手部关键动作与微表情变化，紧扣「${detail}」推进情绪`,
        },
        {
            title: "镜3·动态高潮反转",
            beatRole: "反转高潮",
            durationSec: 6,
            shotScale: "中景",
            cameraAngle: "低机位仰拍",
            cameraMove: "弧形环绕",
            referenceBeat: "复刻高潮段景别拉开与环绕运镜张力",
            action: targetType === "product"
                ? `高颜值真实使用场景中展现「${subject}」动态交互瞬间，光影流动与动作节奏精准卡点`
                : `「${subject}」在完整空间中完成关键情绪爆发与动作转折，镜头低机位平滑环绕`,
        },
        {
            title: "镜4·英雄定格收尾",
            beatRole: "余韵留白",
            durationSec: 6,
            shotScale: "中近景",
            cameraAngle: "平视",
            cameraMove: "缓慢后拉",
            referenceBeat: "复刻爆款结尾稳帧定格与情绪留白",
            action: targetType === "product"
                ? `「${subject}」稳居黄金视觉中心，柔光虚化前景缓缓后拉定格，呈现一线商业广告海报级收尾`
                : `镜头缓缓后拉展现「${subject}」定格剪影与氛围余韵，留出强记忆点结尾`,
        },
    ];

    const shots: ViralCloneShot[] = Array.from({ length: count }, (_, idx) => {
        const t = templates[idx % templates.length];
        const lock =
            targetType === "product"
                ? `【商品外观锁】严格锁定参考图中「${subject}」的几何造型、主色、材质与比例 100% 不变。`
                : `【角色外观锁】严格保持「${subject}」的五官、发型、服装与整体画风一致。`;
        return {
            index: idx + 1,
            title: t.title.replace(/^镜\d+/, `镜${idx + 1}`),
            beatRole: t.beatRole,
            durationSec: t.durationSec,
            shotScale: t.shotScale,
            cameraAngle: t.cameraAngle,
            cameraMove: t.cameraMove,
            referenceBeat: t.referenceBeat,
            prompt: `${lock}\n【单镜连贯动作】${t.shotScale} · ${t.cameraAngle} · ${t.cameraMove}，${t.action}，单镜头连贯推进，画面纯净无文字水印。`,
        };
    });

    return {
        title: `${subject.slice(0, 8)}·爆款仿拍`,
        pacingSummary: `复刻参考爆款「3秒钩子 → 细节微距 → 动态高潮 → 英雄定格」四段节奏`,
        hookFormula: `前 3 秒高反差特写 + 推镜瞬间抓人眼球`,
        recommendedRatio: ratio,
        recommendedTransition: targetType === "product" ? "dissolve" : "none",
        shots,
    };
}
