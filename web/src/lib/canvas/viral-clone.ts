/**
 * 爆款视频「一键拆镜仿拍」核心引擎：
 * 1. 分析参考爆款视频的节奏、镜数、景别轮换与钩子结构；
 * 2. 构造发给视觉/导演 AI 的拆镜复刻提示词，并解析为可直接送入导演分镜看板的 StoryboardCard 数组；
 * 3. 支持「商品仿拍」与「剧情/角色仿拍」双模式，离线兜底也能按爆款 3 秒钩子节奏拆出完整分镜。
 */

export type ViralCloneTargetType = "product" | "story" | "character";
export type ViralCloneRatio = "16:9" | "9:16" | "1:1";

export type RoleReplacementStyle = "faithful" | "cinematic" | "commercial" | "story";
export type RoleReplacementVariation = "locked" | "balanced" | "performance";
export type RoleReplacementFacePolicy = "follow-original" | "reference-face" | "keep-covered";

/**
 * 生成“视频换角色”时使用的硬约束提示词。
 * 参考视频负责动作和摄影，角色图只负责身份与外观，避免模型把任务误解成重新编故事。
 */
export function buildRoleReplacementPrompt(options?: { subjectName?: string; subjectDetails?: string; style?: RoleReplacementStyle; variation?: RoleReplacementVariation; facePolicy?: RoleReplacementFacePolicy }) {
    const subject = options?.subjectName?.trim() || "参考角色";
    const details = options?.subjectDetails?.trim() || "以角色参考图为准";
    // 角色替换是视频编辑任务。即使调用方还传入旧版的电影质感、广告升级或
    // 表演增强选项，也不能让这些选项覆盖原片的场景、动作和摄影机。
    const facePolicy = options?.facePolicy || "follow-original";
    const faceBrief: Record<RoleReplacementFacePolicy, string> = {
        "follow-original": "脸部处理跟随原片：原片露脸就使用角色参考图身份，原片遮挡、背面、打码或头套状态保持不变",
        "reference-face": "允许使用角色参考图的脸部身份，但仍必须尊重原片的头套、面罩、背面和打码遮挡，不强行揭示被遮挡区域",
        "keep-covered": "全片保持原片的头套、面罩、背面或打码等遮挡状态，不主动展示清晰人脸",
    };
    return [
        `【视频编辑：只替换人物】这是对原视频的逐帧编辑，不是重新创作，也不是参考图生视频。只把[视频1]中的目标人物替换为「${subject}」。${details}。除了目标人物身份和外观，原片内容必须原样保留。`,
        "【底片锁定】[视频1]是唯一的原视频底片和唯一时间线。先逐帧复制[视频1]，再只修改目标人物所在区域。原片的镜头数量、每个镜头的起止时间、剪辑点、动作轨迹、人物走位、表演时序、镜头机位、景别、构图、焦段感、运镜、背景、道具、光线、色彩、声音、时长和画幅全部锁定。",
        "【素材分工】[图1]是唯一的角色参考图和唯一的角色身份参考，只读取脸型、发型、肤色、体型、服装外观和配饰。它不是首帧、不是场景参考、不是动作参考、不是分镜参考。",
        "【忽略角色图内容】忽略[图1]的背景、场景、姿势、动作、视角、构图、光线、色调、地面、道具和空间关系。绝对不能用[图1]重做场景、镜头或动作，也不能把[图1]当成首帧或新的分镜。",
        "【只允许改变人物】只改变目标人物的身份、脸型、发型、肤色、体型、服装外观和配饰。原片有什么动作就执行什么动作，原片没有的动作不要添加。原视频中的其他人物、背景、物品、文字、声音和画面语义保持不变。",
        "【角色一致性】角色外观在全片保持统一。角色参考图若是三视图，按同一人物三视图理解，不把三视图当成多个角色，不改变原视频中的姿态和朝向。",
        "【原片遮挡】原视频人物如果戴头套、面罩、帽子、打码或处于背面，只保留原有遮挡状态，不主动展示被遮挡的人脸，不用新的脸替代遮挡区域。",
        `【脸部与遮挡】${faceBrief[facePolicy]}。`,
        "【画面文字锁定】原视频已有的直播角标、弹幕、贴纸、字幕、文字、水印和界面元素必须原样保留，位置、内容、透明度和出现时间都不变。只禁止新增、删除或修改这些原有元素。",
        "【禁止改动】禁止新场景、换背景、换地点、改时间、改天气、改光线方向、改色调、改镜头、改景别、改运镜、改剪辑、改速度、改动作、改表演、改道具、改构图、添加特写、添加转场或额外特效。",
        "【输出验收】只输出与[视频1]同长度、同画幅、同镜头数、同剪辑点、同动作和同声音的成片视频。最终画面只能体现人物被替换，不能出现新的剧情或新的场景。如果无法只换人物，请停止并返回失败，不要生成另一条视频。",
    ].join("\n");
}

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
    recommendedRatio: ViralCloneRatio;
    recommendedTransition: "none" | "fade" | "dissolve";
    shots: ViralCloneShot[];
};

/**
 * 把本地抽帧和导演蓝图压缩成可长期保存的参考学习卡。
 * 这段文字只描述可观察的节奏、镜头职责和边界，不把模型的形容词当成事实。
 */
export function buildReferenceVideoAnalysis(options: {
    sourceDurationSec: number;
    sourceRatio: ViralCloneRatio;
    outputRatio: ViralCloneRatio;
    blueprint: ViralCloneBlueprint;
}): string {
    const { sourceDurationSec, sourceRatio, outputRatio, blueprint } = options;
    const shots = blueprint.shots
        .map((shot) => `镜${shot.index} ${shot.durationSec}秒：${shot.beatRole}，${shot.shotScale}，${shot.cameraAngle}，${shot.cameraMove}，参考节奏=${shot.referenceBeat}`)
        .join("；");
    return [
        `本地抽帧参考拆解：原片约${Math.max(1, Math.round(sourceDurationSec))}秒，原片比例${sourceRatio}，本次输出比例${outputRatio}，共${blueprint.shots.length}镜。`,
        `整体节奏：${blueprint.pacingSummary}`,
        `开头钩子：${blueprint.hookFormula}`,
        `镜头职责：${shots}`,
        "复刻边界：只学习原片已出现的动作顺序、镜头节奏、构图、机位、运镜和光线方向。新商品或新角色的外观以新参考素材为准，不新增人物、道具、字幕、文字、水印、品牌、价格、功效或场景。",
    ].join("\n");
}

export function buildViralClonePrompt(options: { targetType: ViralCloneTargetType; subjectName: string; subjectDetails: string; durationSec: number; segmentCount: number; ratio: ViralCloneRatio }): string {
    const { targetType, subjectName, subjectDetails, durationSec, segmentCount, ratio } = options;
    const perShot = Math.max(4, Math.min(30, Math.round(durationSec / Math.max(1, segmentCount))));
    const roleDesc =
        targetType === "product"
            ? `你要把参考爆款视频的镜头语言、剪辑节奏、景别反差与情绪起伏，1:1 复刻迁移到新商品「${subjectName || "精选商品"}」（卖点/外观：${subjectDetails || "高级质感"}）上，且每镜必须强锁参考商品外观不变形。`
            : `你要把参考爆款视频的镜头语言、剪辑节奏、景别反差与戏剧张力，1:1 复刻迁移到新主角/新题材「${subjectName || "原创短剧"}」（设定：${subjectDetails || "电影级情绪张力"}）上，保持原班主角外貌一致。`;

    return [
        `你是一位顶级短视频爆款拆镜导演（精通抖音/小红书百万赞广告与短剧视听语法）。`,
        `这张横向拼接图是参考爆款视频按时间顺序抽取的 ${segmentCount} 个关键帧（全片约 ${Math.round(durationSec)} 秒）。`,
        roleDesc,
        `严禁照抄原视频里的旧商品或旧人物，只复刻它的【构图景别、机位角度、运镜节奏、光影氛围与 3 秒钩子结构】！`,
        `每镜都要给出一个可观察的动作证据或人物反应，并写清该镜在参考视频中的节奏职责。不要使用“高级、大片、电影感、氛围感”作为主要内容，不要凭空添加未出现在参考素材或目标素材中的人物、道具、品牌、价格、功效和场景。`,
        `相邻分镜必须有明确差异：至少改变景别、机位或信息职责中的一项，同时保持人物外观、空间方向、光线方向和动作结果连续。`,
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
        const recRatio = data.recommendedRatio === "9:16" || data.recommendedRatio === "16:9" || data.recommendedRatio === "1:1" ? data.recommendedRatio : fallback.recommendedRatio;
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

export function buildViralCloneFallback(options: { targetType: ViralCloneTargetType; subjectName: string; subjectDetails: string; segmentCount: number; ratio: ViralCloneRatio }): ViralCloneBlueprint {
    const { targetType, subjectName, subjectDetails, ratio } = options;
    const count = Math.max(2, Math.min(8, Math.round(options.segmentCount || 4)));
    const subject = (subjectName || (targetType === "product" ? "精选单品" : "原创主角")).trim();
    const detail = (subjectDetails || "参考素材中可见的材质、结构和动作细节").trim();
    const templates: Array<Omit<ViralCloneShot, "index" | "prompt"> & { action: string }> = [
        {
            title: "镜1·3秒强钩子开场",
            beatRole: "开场钩子",
            durationSec: 6,
            shotScale: "特写",
            cameraAngle: "侧面逆光",
            cameraMove: "稳态缓推",
            referenceBeat: "复刻参考视频前3秒已经出现的动作或结果",
            action: targetType === "product" ? `让「${subject}」在动作中直接入画，沿用参考视频已有的光线方向和空间关系，先展示一个可核实的外观或使用结果` : `让「${subject}」在动作中直接入画，沿用参考视频已有的机位、光线和空间关系，用一个可理解的表情或手势建立悬念`,
        },
        {
            title: "镜2·核心细节微距",
            beatRole: "铺陈推进",
            durationSec: 6,
            shotScale: "微距细节",
            cameraAngle: "侧45°",
            cameraMove: "缓慢横移",
            referenceBeat: "复刻中段贴近主体、给出可见证据的节奏",
            action: targetType === "product" ? `近距离展示「${subject}」的材质纹理、结构细节或真实接触点（${detail}），只做一次克制的横移或轻推` : `近距离捕捉「${subject}」的手部关键动作与微表情变化，紧扣「${detail}」推进情绪`,
        },
        {
            title: "镜3·动态高潮反转",
            beatRole: "反转高潮",
            durationSec: 6,
            shotScale: "中景",
            cameraAngle: "低机位仰拍",
            cameraMove: "弧形环绕",
            referenceBeat: "复刻参考视频中段的核心互动和真实反馈",
            action: targetType === "product" ? `在参考视频同一空间中让「${subject}」完成一个真实使用动作，保留手部接触、受力、声音或环境反馈，不添加未提供的道具` : `让「${subject}」在原有空间和动作方向中完成一个关键表演转折，保留可见的身体反馈，不改写成另一段剧情`,
        },
        {
            title: "镜4·英雄定格收尾",
            beatRole: "余韵留白",
            durationSec: 6,
            shotScale: "中近景",
            cameraAngle: "平视",
            cameraMove: "缓慢后拉",
            referenceBeat: "复刻参考视频结尾的反应、结论和稳定停留",
            action: targetType === "product" ? `回到参考视频的稳定构图，让「${subject}」完成收束动作并停稳约0.5秒，给出清楚的外观或使用结果，不添加广告口号` : `让「${subject}」完成原片节奏中的收束动作并停稳约0.5秒，保留人物反应和空间关系，不添加新的剧情`,
        },
    ];

    const shots: ViralCloneShot[] = Array.from({ length: count }, (_, idx) => {
        const t = templates[idx % templates.length];
        const lock = targetType === "product" ? `【商品外观锁】严格锁定参考图中「${subject}」的几何造型、主色、材质与比例 100% 不变。` : `【角色外观锁】严格保持「${subject}」的五官、发型、服装与整体画风一致。`;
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
        pacingSummary: `复刻参考视频「开头动作钩子 → 细节证据 → 核心互动 → 稳定收束」四段节奏`,
        hookFormula: `开头直接出现动作或结果，随后给出可见证据，不用空镜头拖时间`,
        recommendedRatio: ratio,
        recommendedTransition: targetType === "product" ? "dissolve" : "none",
        shots,
    };
}
