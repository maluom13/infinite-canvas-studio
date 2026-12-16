/**
 * 智能成片：院线电影级结构化提示词引擎（适配 Muse / Seedance 2.0 & 2.5 全能参考模式）。
 *
 * 融合 masonmosen/muse-video-prompt-skill (MIT)、theanh-28/muse-video (MIT)、
 * useapi/muse-api (MIT) 与 smixs/visual-skills 细节三铁律：
 *   1. 6 大电影题材分流：悬疑谍战 / 动作武侠 / 都市治愈 / 古风权谋 / 科幻太空 / 短剧反转。
 *   2. 首行显式锁画幅与段序（Muse 强依赖首行画幅声明）。
 *   3. 每段 10 秒拆 3 拍（0-3s / 3-6s / 6-10s），每拍含物理环境压迫 + 身体微动作 + 声音/视觉母题。
 *   4. 站位声明锁死左主右对，尾帧仅延续光影色调、强制切换新机位。
 */

export type FilmGenre = "suspense" | "action" | "drama" | "ancient" | "scifi" | "twist";
export type FilmGenreChoice = "auto" | FilmGenre;
export type FilmVisualStyle = "realistic" | "anime3d" | "anime2d" | "ink" | "pixar3d" | "cyberpunk" | "bwfilm";

export const FILM_VISUAL_STYLE_OPTIONS: Array<{ value: FilmVisualStyle; label: string; badge: string; prompt: string }> = [
    { value: "realistic", label: "真人院线实拍（默认）", badge: "真人院线实拍", prompt: "院线电影真人实拍质感，真实皮肤肌理、自然物理光影与35mm胶片层次" },
    { value: "anime3d", label: "国漫 3D 电影（精细渲染）", badge: "国漫3D电影", prompt: "高端国漫3D动画电影质感，电影级次表面散射、精细织物毛发与体积光效" },
    { value: "anime2d", label: "日漫二次元电影（细腻光影）", badge: "日漫2D电影", prompt: "剧场版日漫二次元手绘动画质感，通透丁达尔光影、精致赛璐璐线条与电影构图" },
    { value: "ink", label: "水墨国风动画（宣纸意境）", badge: "水墨国风动画", prompt: "东方新水墨国风动画电影质感，宣纸纤维肌理、浓淡晕染墨韵与工笔留白" },
    { value: "pixar3d", label: "皮克斯 3D 动画（柔和全局光）", badge: "皮克斯3D动画", prompt: "皮克斯电影级3D角色动画质感，温暖柔和全局光照、生动表情与微距材质细节" },
    { value: "cyberpunk", label: "赛博霓虹实拍（高反差冷暖）", badge: "赛博霓虹实拍", prompt: "赛博朋克院线实拍质感，高反差冷青与洋红霓虹湿润反光、潮湿空气体积雾" },
    { value: "bwfilm", label: "黑白胶片电影（高反差银盐）", badge: "黑白胶片电影", prompt: "经典黑白胶片院线质感，高反差明暗光影、细腻银盐颗粒与强戏剧轮廓光" },
];

export function visualStyleMeta(style: FilmVisualStyle = "realistic") {
    return FILM_VISUAL_STYLE_OPTIONS.find((item) => item.value === style) || FILM_VISUAL_STYLE_OPTIONS[0];
}

export const FILM_GENRE_OPTIONS: Array<{ value: FilmGenreChoice; label: string }> = [
    { value: "auto", label: "自动按主题识别" },
    { value: "suspense", label: "悬疑谍战（雨夜霓虹 · 过肩交接）" },
    { value: "ancient", label: "古风权谋（烛火深宫 · 棋局密旨）" },
    { value: "scifi", label: "科幻太空（舷窗星海 · 全息警报）" },
    { value: "twist", label: "短剧反转（强冲突 · 亮牌打脸）" },
    { value: "drama", label: "都市治愈（暖光重逢 · 细腻留白）" },
    { value: "action", label: "动作武侠（低机位交锋 · 实拍受力）" },
];

export const FILM_PREMISE_PRESETS: Array<{ label: string; genre: FilmGenre; premise: string }> = [
    { label: "雨夜接头", genre: "suspense", premise: "雨夜霓虹老街，白衣女侦探与黑衣线人在巷口秘密交接加密U盘" },
    { label: "雪夜权谋", genre: "ancient", premise: "雪夜紫禁城偏殿，红衣女谋士与玄袍权臣在烛火棋局前暗战密旨" },
    { label: "太空险情", genre: "scifi", premise: "近地轨道空间站突发失压警报，女舰长与首席工程师争分夺秒锁闭气闸舱" },
    { label: "高能反转", genre: "twist", premise: "顶层玻璃会议室竞标现场，被轻视的女设计师当众亮出原稿反杀对手" },
    { label: "暖光重逢", genre: "drama", premise: "黄昏海边旧咖啡馆，多年未见的两人隔着热气腾腾的拿铁重逢和解" },
    { label: "竹林对决", genre: "action", premise: "雾雨竹林古道，青衫剑客与黑甲刺客争夺半块玉佩展开凌厉交锋" },
];

/** 按题材推荐最合适的院线剪辑转场（动作/反转用干脆硬切，悬疑/古风/科幻/治愈用短淡化）。 */
export function defaultTransitionForGenre(genre: FilmGenre): { transition: number; transitionStyle: "fade" | "dissolve" } {
    if (genre === "action" || genre === "twist") {
        return { transition: 0.2, transitionStyle: "fade" };
    }
    if (genre === "drama" || genre === "ancient") {
        return { transition: 0.45, transitionStyle: "dissolve" };
    }
    return { transition: 0.35, transitionStyle: "fade" };
}

export type DirectorShot = {
    title: string;
    prompt: string;
    beatRole?: string;
    shotScale?: string;
    cameraAngle?: string;
    cameraMove?: string;
    stateTransition?: string;
};

export const SHOT_SCALE_OPTIONS = ["大远景", "全景", "中景", "中近景", "近景", "特写", "微距细节"] as const;
export const CAMERA_ANGLE_OPTIONS = ["侧45°", "过肩", "低机位仰拍", "高机位俯拍", "侧面逆光", "平视"] as const;
export const CAMERA_MOVE_OPTIONS = ["稳态缓推", "低机位跟拍", "缓慢横移", "弧形环绕", "手持呼吸感", "缓慢后拉", "固定定格"] as const;
export const BEAT_ROLE_OPTIONS = ["开场钩子", "铺陈推进", "暗涌试探", "冲突升级", "反转高潮", "余韵留白"] as const;
export type DirectorPlan = {
    title: string;
    style: string;
    hero: string;
    rival: string;
    narration?: string;
    shots: DirectorShot[];
};

const TURNAROUND_COMMON =
    "保持人物形象不变，从左到右分别生成：1. 人物头部特写图，面向镜头；2. 人物正面全景图，面向镜头；3. 人物背面全景图。人物身高身材比例为正常人身高比例，符合人类审美。三视图人物衣服外形结构统一无穿帮。人物动作统一，双手自然下垂，身体摆正，为立正站好姿态，无歪头无摆pose。统一纯灰色背景，无分割线，无文字水印。";

/** 按主题关键词自动识别电影题材；用户显式选定非 auto 时以用户选择为准。 */
export function detectFilmGenre(premise: string, choice: FilmGenreChoice = "auto"): FilmGenre {
    if (choice !== "auto") return choice;
    const text = String(premise || "");
    if (/反转|打脸|退婚|总裁|豪门|赘婿|摊牌|身份曝光|签字|离婚|遗产|竞标/.test(text)) return "twist";
    if (/太空|飞船|空间站|宇航|火星|月球|星际|机甲|赛博|黑客|AI|全息|未来|舱门/.test(text)) return "scifi";
    if (/古风|宫廷|权谋|皇帝|王爷|大臣|朝堂|密旨|竹亭|长袍|锦衣卫|书房|棋局|长安|江南|宋朝|唐朝|明朝|清朝|汉朝|汴京|古代|市集|戏台|看戏/.test(text)) return "ancient";
    if (/打斗|对决|武侠|刺客|格斗|战斗|追杀|决战|刀|剑|枪战|搏击|功夫|复仇/.test(text)) return "action";
    if (/侦探|线人|接头|悬疑|密室|秘密|潜伏|调查|警匪|谍战|阴谋|追踪|失踪|证物|暗巷/.test(text)) return "suspense";
    return "drama";
}

/** 题材与视觉画风对应的电影摄影美学短语（写物理光比、色调与焦段）。 */
export function cinemaStyleLine(genre: FilmGenre, ratio = "16:9", visualStyle: FilmVisualStyle = "realistic"): string {
    const meta = visualStyleMeta(visualStyle);
    const prefix = `${ratio} ${meta.badge}`;
    const styleTail = visualStyle === "realistic" ? "" : ` · ${meta.prompt}`;
    switch (genre) {
        case "suspense":
            return `${prefix} · 冷青暗影配暖红霓虹点缀 · 光比1:6单侧实景光 · 35~85mm浅景深 · 真实雨湿反光与自然肌理${styleTail}`;
        case "ancient":
            return `${prefix} · 暖橙烛火配冷青窗月 · 光比1:5单侧硬暖光 · 35~85mm浅景深 · 丝绸刺绣纹理与微尘光柱${styleTail}`;
        case "scifi":
            return `${prefix} · 冷钢蓝舱内光配琥珀警报点光 · 光比1:6金属反光 · 24~85mm广角与特写切换 · 真实面罩反光${styleTail}`;
        case "twist":
            return `${prefix} · 高明度都市质感配锐利轮廓光 · 光比1:4精准人像光 · 50~85mm浅景深 · 利落剪辑节奏与细腻微表情${styleTail}`;
        case "action":
            return `${prefix} · 高反差冷暖对冲色调 · 光比1:5轮廓逆光 · 24~70mm高速快门 · 真实物理受力与尘雾粒子${styleTail}`;
        default:
            return `${prefix} · 柔和胶片低饱和暖冷过渡 · 光比1:3自然窗光/环境光 · 35~85mm浅景深 · 细腻微表情与自然肤质${styleTail}`;
    }
}

const ROLE_TONE_HINTS: Record<FilmGenre, string> = {
    suspense: "冷峻都市悬疑电影服饰质感（风衣/夹克/自然做旧面料）",
    ancient: "考究东方古装历史剧服饰质感（汉服长袍/织锦绣纹/束发发冠）",
    scifi: "硬核写实科幻电影宇航服/战术制服质感（哑光复合面料与金属卡扣）",
    twist: "现代都市高端商战影视造型（利落西装/风衣/高级质感配饰）",
    action: "硬派动作电影实拍服装质感（利落剪裁、便于大幅度动作）",
    drama: "文艺剧情电影自然日常服饰质感（棉麻/羊绒/风衣）",
};

const ROLE_PALETTES = [
    "服装主色调偏向浅灰/米白/月白冷浅色，便于在画面中形成清晰主体",
    "服装主色调偏向深黑/玄青/炭灰/深红，与主角形成强烈明暗对比",
    "服装主色调偏向驼色/暖灰/军绿中性质感，造型独立易于区分",
    "服装主色调偏向靛蓝/酒红/琥珀点缀，带有一处醒目随身配饰",
    "服装剪裁沉稳厚重，气质老练，与其余角色视觉区分明显",
    "服装利落神秘，轮廓鲜明，便于多人群戏快速辨认",
];

/** 为任意第 index 位角色生成三视图定妆提示词（支持单主角或 2~6 位多主角群像 + 指定视觉画风）。 */
export function buildCharacterTurnaroundPrompt(
    premise: string,
    roleName: string,
    roleIndex: number,
    genreChoice: FilmGenreChoice = "auto",
    descriptionOverride?: string,
    visualStyle: FilmVisualStyle = "realistic",
): string {
    const scene = premise.trim() || "雨夜霓虹老街的秘密接头";
    const genre = detectFilmGenre(scene, genreChoice);
    const styleMeta = visualStyleMeta(visualStyle);
    const sharedWorld = `【同片统一画风：${styleMeta.badge}】${styleMeta.prompt}；主题场景：${scene.slice(0, 120)}，${ROLE_TONE_HINTS[genre]}。`;
    const desc = descriptionOverride?.trim()
        ? `人物设定：${descriptionOverride.trim()}`
        : ROLE_PALETTES[roleIndex % ROLE_PALETTES.length];
    return `${sharedWorld}请创作「${roleName || `角色${roleIndex + 1}`}」的三视图（${desc}）。${TURNAROUND_COMMON}`;
}

/** 生成主场景空镜概念设定图提示词（不含人物，用于锁死多段视频的建筑布局与主光色调）。 */
export function buildSceneConceptPrompt(
    premise: string,
    genreChoice: FilmGenreChoice = "auto",
    visualStyle: FilmVisualStyle = "realistic",
    ratio = "16:9",
): string {
    const scene = premise.trim() || "雨夜霓虹老街的秘密接头";
    const genre = detectFilmGenre(scene, genreChoice);
    const styleLine = cinemaStyleLine(genre, ratio, visualStyle);
    return `【主场景概念设定图 · 无人物空镜】${styleLine}。根据主题「${scene.slice(0, 160)}」绘制高辨识度主场景广角全景空镜：明确建筑结构、地面材质、核心实景光源位置与环境氛围，画面中不要出现任何人物、不要文字水印，用于后续多段分镜统一空间与色调。`;
}

/** 生成两位主要角色的三视图提示词。 */
export function buildTurnaroundPrompts(premise: string, genreChoice: FilmGenreChoice = "auto"): [string, string] {
    return [
        buildCharacterTurnaroundPrompt(premise, "主角", 0, genreChoice),
        buildCharacterTurnaroundPrompt(premise, "对手/第二角色", 1, genreChoice),
    ];
}

/** 电影导演分镜规划提示词：让文本大模型按 Muse 六段式时间轴格式输出电影分镜 JSON（支持 5s / 10s + 画风 + 长剧本）。 */
export function buildDirectorPlanPrompt(
    premise: string,
    segments = 6,
    genreChoice: FilmGenreChoice = "auto",
    shotSeconds = 10,
    visualStyle: FilmVisualStyle = "realistic",
    characters?: Array<{ name: string; desc?: string }>,
): string {
    const topic = premise.trim() || "雨夜霓虹老街的秘密接头";
    const genre = detectFilmGenre(topic, genreChoice);
    const genreLabel = FILM_GENRE_OPTIONS.find((item) => item.value === genre)?.label || genre;
    const styleMeta = visualStyleMeta(visualStyle);
    const charLine = characters?.length
        ? `出场角色设定（必须严格沿用这些角色名与外貌服装，不要擅自改名或替换角色）：\n${characters.map((c, i) => `- ${c.name || `角色${i + 1}`}${c.desc?.trim() ? `：${c.desc.trim()}` : ""}`).join("\n")}`
        : "";
    const isShort = shotSeconds <= 6;
    const isLongShot = shotSeconds >= 15;
    const beatSpec = shotSeconds <= 5
        ? "0-2秒：...\\n2-5秒：..."
        : shotSeconds === 6
            ? "0-3秒：...\\n3-6秒：..."
            : shotSeconds === 8
                ? "0-2秒：...\\n2-5秒：...\\n5-8秒：..."
                : isLongShot
                    ? "起势：...\\n推进：...\\n收束：..."
                    : "0-3秒：...\\n3-6秒：...\\n6-10秒：...";
    const beatRule = isShort
        ? `1. shots 数量严格等于 ${segments}，每段时长 ${shotSeconds} 秒，内部拆成 2 个紧凑节拍（${shotSeconds <= 5 ? "0-2秒 / 2-5秒" : "0-3秒 / 3-6秒"}），单镜只做一件明确动作，干净利落不臃肿。`
        : isLongShot
            ? `1. shots 数量严格等于 ${segments}，每段时长 ${shotSeconds} 秒，一镜到底、全程不切镜：严禁写「0-3秒」这类秒级时间点（写了视频模型会退回 10 秒），改用「起势 / 推进 / 收束」三拍写成一镜连贯的长镜头（景别与运镜在一镜内连续推移），做到「一镜有起势、有动作/微表情外化、有收束定格」，严禁原地站桩。`
            : `1. shots 数量严格等于 ${segments}，每段时长 ${shotSeconds} 秒，内部拆成 3 个秒级节拍（${shotSeconds === 8 ? "0-2秒 / 2-5秒 / 5-8秒" : "0-3秒 / 3-6秒 / 6-10秒"}），做到「一镜有起势、有动作/微表情外化、有收束定格」，严禁原地站桩。`;
    const styleBaseRule =
        visualStyle === "anime3d" || visualStyle === "pixar3d"
            ? "9. 影像基底铁律（3D/仿真人）：人物脸部特写一律采用侧45°/侧面/微俯仰，严禁「特写×平视正面」组合，彻底杜绝塑料感与恐怖谷。"
            : "9. 激进机位配比：以侧45°、过肩、低机位仰拍、微距细节与手持呼吸感为常态，常规平视正面压缩至 30% 以内，且相邻两镜的景别与角度必须拉开反差。";
    return [
        `你是一位院线电影导演兼摄影指导（融合短剧工业导演视感体系）。请根据以下主题或剧本（题材：${genreLabel}；视觉画风：${styleMeta.badge}）创作共 ${segments} 段连续电影镜头（每段 ${shotSeconds} 秒），要求每一段的分镜提示词都达到可直接投喂视频模型的院线实拍级细致度。`,
        `主题/剧本：\n${topic.slice(0, 2500)}`,
        ...(charLine ? [charLine] : []),
        "只输出合法 JSON，不要输出任何解释，格式如下：",
        `{"title":"片名","style":"≤40字摄影美学（贴合${styleMeta.badge}，写明色温/光比/焦段/实景主光源与空气质感）","hero":"主角具体年龄段、性别、发型、服装面料颜色与随身道具","rival":"第二角色具体年龄段、性别、发型、服装面料颜色与随身道具","narration":"恰好 ${segments} 句电影旁白或对白，与本片 ${segments} 个镜头一一对应（第 N 句配第 N 镜），每句 12~22 字、以中文句号收尾，每行严格写成「旁白（语气）：...」或「角色名（语气）：...」，语气用两字词（低沉/温柔/沉缓/克制/平静/坚定/轻笑/低语等），不要写「用XX语气说」这类指令","shots":[{"title":"镜1·简名","beatRole":"开场钩子/铺陈推进/冲突升级/反转高潮/余韵留白","shotScale":"大远景/全景/中景/中近景/近景/特写/微距细节","cameraAngle":"侧45°/过肩/低机位仰拍/高机位俯拍/侧面逆光/平视","cameraMove":"稳态缓推/低机位跟拍/缓慢横移/弧形环绕/手持呼吸感/缓慢后拉","stateTransition":"进镜姿态与持物 → 出镜姿态与持物","prompt":"【站位声明】...\\n【场景与光影】...\\n【时间轴分镜】\\n${beatSpec}\\n【尾帧衔接】...\\n【声音设计】..."}]}`,
        "硬性院线级分镜细致度要求（每段缺一不可）：",
        beatRule,
        "2. 3 秒开场强钩子与四幕结构：第 1 镜严禁空镜慢摇或平铺介绍，必须直接切入「动作/冲突/异常正在发生」的进行时瞬间；中段递进升级，高潮段给出视觉或情感反转重锤，尾镜留白余韵。",
        "3. 【站位声明】：必须锁死每位角色的画面左右位置（左/中/右）、前景/中景纵深、朝向角度、以及「手里正在拿着什么道具或做什么手头事务」，严禁空手站桩、严禁越轴；相邻两镜通过 stateTransition 保持进/出镜物理姿态与道具连续。",
        "4. 【场景与光影】：必须写明三层空间构图（前景虚化元素 + 中景主体动作区 + 后景环境纵深与群演/建筑细节）以及具体实景光源（如晨光斜射/街市灯笼暖光/檐下阴影冷暖对比），严禁泛泛写「电影光影」。",
        "5. 【时间轴分镜】每一拍必须齐备「短剧/电影三要素（叙事推进 + 可见身体动作 + 具体微表情）」与 4 项硬参数：",
        "   - 机位参数：明确景别（远景/中景/过肩/中近景/特写/微距）+ 焦段（24mm/35mm/50mm/85mm）+ 角度（侧45°/过肩/微俯/微仰/低机位）+ 具体运镜（缓推/跟拍/横移/环绕/手持）；",
        "   - 动作动力：写清起势→过程→结果的具体肢体动作（指节发白攥紧字条、抬手挑拣、猛按桌沿前倾、侧身牵引、转身迈步等），严禁笼统写「聊天」「逛街」「互动」；",
        "   - 具象神态：用可见微表情外化情绪（瞳孔骤缩、下颌绷紧、眼尾微弯、眉梢轻挑、嘴角抿笑、喉结滚动等），严禁使用「开心」「紧张」「温馨」「悲伤」等抽象情绪词；",
        "   - 物理细节：写出织物衣袂摆动、道具碰撞、光影掠过脸侧、空气微尘或雨滴水雾等真实物理反馈。",
        "6. 对白自然贴合身份：关键节拍可写入 1 句极短带语气的双引号口语对白（如 `女儿（雀跃轻声）：\"爹，前头戏台开锣啦！\"`），严格符合时代与人物关系。",
        "7. 【尾帧衔接】：明确末 0.5 秒稳帧定格时的画面构图、人物朝向与视线引导，无缝衔接下一段的开场空间与光线。",
        "8. 【声音设计】：分三层写清「远景环境底噪 + 近景道具/脚步动效 + 现场人声质感」。",
        styleBaseRule,
        "10. 严禁血腥、无源光、万能雾、塑料肌、现代穿帮物与任何字幕水印。",
    ].join("\n");
}

/** 容错解析大模型返回的电影分镜 JSON。 */
export function parseDirectorPlan(raw: string, segments: number): DirectorPlan | null {
    const text = String(raw || "").trim();
    if (!text) return null;
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1] || text;
    const start = fenced.indexOf("{");
    const end = fenced.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
        const parsed = JSON.parse(fenced.slice(start, end + 1)) as Partial<DirectorPlan>;
        const rawShots = Array.isArray(parsed.shots) ? parsed.shots : [];
        const shots = rawShots
            .map((item, index) => ({
                title: String(item?.title || `镜${index + 1}`).trim().slice(0, 18),
                prompt: String(item?.prompt || "").trim(),
                beatRole: item?.beatRole ? String(item.beatRole).trim().slice(0, 12) : undefined,
                shotScale: item?.shotScale ? String(item.shotScale).trim().slice(0, 10) : undefined,
                cameraAngle: item?.cameraAngle ? String(item.cameraAngle).trim().slice(0, 10) : undefined,
                cameraMove: item?.cameraMove ? String(item.cameraMove).trim().slice(0, 12) : undefined,
                stateTransition: item?.stateTransition ? String(item.stateTransition).trim().slice(0, 60) : undefined,
            }))
            .filter((item) => item.prompt.length >= 20)
            .slice(0, segments);
        if (shots.length < Math.min(2, segments)) return null;
        return {
            title: String(parsed.title || "").trim().slice(0, 24),
            style: String(parsed.style || "").trim(),
            hero: String(parsed.hero || "").trim(),
            rival: String(parsed.rival || "").trim(),
            narration: String(parsed.narration || "").trim() || undefined,
            shots,
        };
    } catch {
        return null;
    }
}

/** 根据导演规划生成两张三视图提示词。 */
export function buildTurnaroundPromptsFromPlan(premise: string, plan: DirectorPlan): [string, string] {
    const scene = premise.trim() || plan.title || "电影短片";
    const sharedWorld = `【电影定妆】${scene}。摄影风格：${plan.style || "院线实拍写实摄影"}。两位角色属于同一部电影。`;
    const heroDesc = plan.hero ? `角色设定：${plan.hero}。` : "角色设定：主角（浅冷色主调）。";
    const rivalDesc = plan.rival ? `角色设定：${plan.rival}。` : "角色设定：第二角色（深暗色主调，与主角形成明暗反差）。";
    return [
        `${sharedWorld}${heroDesc}请创作「主角」的三视图。${TURNAROUND_COMMON}`,
        `${sharedWorld}${rivalDesc}请创作「对手/第二角色」的三视图。${TURNAROUND_COMMON}`,
    ];
}

const SUSPENSE_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·雨夜入场建立",
        prompt: [
            "【站位声明】：主角（画面左·撑黑伞沿湿润墙根前行·侧身朝右·手头事务：左手压低伞柄遮住半张脸）、对手（画面右后景·隐在霓虹招牌暗影廊柱旁·侧身朝左·手头事务：双手插兜静候）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[远景·35mm低机位贴近积水缓推] 前景虚化雨丝掠过镜头，湿润路面拉出冷青与暗红霓虹长倒影，主角从画面左侧稳步走入中景，鞋跟踩碎水洼反光。",
            "3-6秒：[切侧45°中近景·50mm稳定跟拍] 主角收起雨伞甩落水珠，下颌微收、眼珠向右斜睨扫过空巷尽头，呼吸在冷空气中呼出一缕极淡白雾。",
            "6-10秒：[缓摇移至画面右侧暗影] 镜头越过主角肩头将焦点拉向右侧廊柱，对手从阴影中缓步踏出半步，单侧红光勾勒出冷峻侧脸轮廓，末0.5秒稳帧定格。",
            "【声音设计】：密集细雨敲打伞面与铁皮棚声、皮鞋踩过浅水洼的清脆声、远处街口低沉模糊的过车声。",
        ].join("\n"),
    },
    {
        title: "镜2·过肩秘密交接",
        prompt: [
            "【站位声明】：主角（画面左·背靠潮湿砖墙·侧身45°朝右·手头事务：右手垂于风衣口袋边缘）、对手（画面右·贴近廊檐阴影·侧身45°朝左·手头事务：左手轻按怀中内袋）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[过肩中近景·50mm极缓侧移] 镜头从主角左肩后方微侧切入，对手压低帽檐靠近半步，眉心微蹙、余光迅速瞥向街角方向，低声开口。",
            "3-6秒：[切侧45°近景反打·85mm浅景深] 主角神色克制不动声色，喉结轻微滚动后压低声线回应，台词：主角（压低声音）：\"东西带来了吗？\"",
            "6-10秒：[微俯切手部与衣襟特写·85mm] 对手从内袋悄然抽出一个边缘微皱的牛皮纸密封装入主角掌心，两人指尖仅触碰半秒便迅速收回，一道冷白车灯猛然横扫过背后湿墙。",
            "【声音设计】：压低克制的呼吸与人声对白、牛皮纸袋摩擦衣料的细碎声、远处驶近的车轮压水声。",
        ].join("\n"),
    },
    {
        title: "镜3·车灯掠影与分道",
        prompt: [
            "【站位声明】：主角（画面左·紧贴墙面暗影·侧身朝右·手头事务：迅速将纸袋收入风衣内袋）、对手（画面右·拉高衣领转身背离·朝右前迈步·手头事务：右手扣紧领口）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[侧45°特写·85mm浅景深] 刺眼车灯白光自左向右横掠过主角侧脸，主角瞳孔微缩、唇线抿紧，迅速将纸袋按进内袋扣上风衣扣，背景红蓝霓虹虚化成散景光斑。",
            "3-6秒：[切中景平视微仰·35mm稳镜] 对手不作停留，极轻地点了下头便转身迈入右侧雨雾暗巷，台词：对手（压低声音）：\"看完就烧掉，别回头。\"",
            "6-10秒：[大远景背影缓慢拉远·35mm] 主角撑开雨伞反方向走入左侧长街，两人背影一左一右消失在霓虹雾气与雨幕尽头，空巷灯火在积水中微微晃动定格。",
            "【声音设计】：疾驰而过的车灯风噪由强渐弱、风衣拉链与撑伞脆响、雨声重新填满安静夜色。",
        ].join("\n"),
    },
];

const ANCIENT_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·烛影深殿建立",
        prompt: [
            "【站位声明】：主角（画面左·立于雕花木案侧·侧身45°朝右·手头事务：指尖轻摩一枚黑玉棋子）、对手（画面右·坐在红漆屏风前·侧身朝左·手头事务：慢条斯理轻吹青瓷茶盏热气）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[大远景·35mm透过纱帘缓慢前推] 窗外冷青月色映出竹影摇曳，殿内案上铜灯烛火跳动拉出修长暖影，尘埃在光柱中缓缓漂浮。",
            "3-6秒：[切中景微俯·50mm稳镜] 主角将棋子稳稳落在棋盘要冲发出清脆一响，袍袖轻垂纹丝不动，目光沉静地望向右侧。",
            "6-10秒：[切侧45°近景·85mm浅景深] 对手唇角噙着一丝深不可测的笑意，端茶的指节微微一顿，烛光在眼底跳动，末0.5秒静谧定格。",
            "【声音设计】：落子叩击棋盘的脆响、灯芯轻微噼啪声、窗外夜风拂过竹叶沙沙声。",
        ].join("\n"),
    },
    {
        title: "镜2·密旨交锋试探",
        prompt: [
            "【站位声明】：主角（画面左·微微前倾身姿如松·朝右·手头事务：左手按在袖中折好的密信上）、对手（画面右·搁下茶盏双手交叠·朝左·手头事务：右手食指轻叩紫檀桌面）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[过肩中近景·50mm极缓侧移] 越过主角月白肩袖拍向右侧对手，对手抬眼审视，烛火在脸侧割出明暗分明的光影。",
            "3-6秒：[切侧45°近景反打·85mm] 主角神色波澜不惊，眉峰极轻一挑，台词：主角（沉声克制）：\"这盘棋，大人真以为自己赢定了？\"",
            "6-10秒：[微俯手部特写·85mm] 主角袖口一拂，一卷盖着朱红火漆印的密折稳稳滑过案面停在对手茶盏前半寸，烛焰随衣风剧烈一晃。",
            "【声音设计】：茶盏落桌的清脆瓷音、宣纸滑过木案的摩擦声、压抑克制的呼吸声。",
        ].join("\n"),
    },
    {
        title: "镜3·风起灯明定局",
        prompt: [
            "【站位声明】：主角（画面左·起身理袖转身欲行·侧身朝左前·手头事务：背手负立）、对手（画面右·盯住案上火漆密折·侧身朝左·手头事务：指节微白捏紧桌沿）；轴线不越轴。",
            "【时间轴分镜】：",
            "0-3秒：[侧45°特写·85mm浅景深] 对手瞳孔骤然收紧，下颌绷直，原本从容的笑意瞬间从嘴角褪尽，烛光映红半边侧脸。",
            "3-6秒：[切中景平视·35mm缓摇] 主角缓缓拂袖起身立于月光与烛火交界处，台词：主角（平静淡漠）：\"天亮之前，城门会替我给出答案。\"",
            "6-10秒：[远景缓慢后拉·35mm] 殿门被夜风吹开一线，冷月光涌入青砖地面，主角月白背影步入长廊夜色，案上孤灯摇曳定格。",
            "【声音设计】：木门吱呀微响、衣袍拂风声、远处更鼓沉闷悠长的一声回响。",
        ].join("\n"),
    },
];

const SCIFI_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·星海舷窗建立",
        prompt: [
            "【站位声明】：主角（画面左·立于巨型弧形舷窗前·侧身45°朝右·手头事务：右手轻触悬浮全息控制台）、对手（画面右·倚在气闸金属门框旁·侧身朝左·手头事务：双臂抱胸盯着主屏幕）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[超广角远景·24mm缓慢横移] 巨型弧形舷窗外是深邃静止的弧形星球蓝光，舰桥冷金属舱壁反射出微弱星辉与闪烁的琥珀色指示灯。",
            "3-6秒：[切侧45°中近景·50mm稳镜] 仪表盘突然闪过一抹暗红警告光斑映在主角脸颊，主角眉头微锁，指尖在全息屏上迅速划过调出星图波形。",
            "6-10秒：[缓摇移向右侧气闸门] 对手直起身向前踏出一步，头盔/领口金属扣折射冷光，眼神死死锁定主控台数据，末0.5秒稳帧定格。",
            "【声音设计】：太空舱低频引擎嗡鸣底噪、全息界面清脆的电子提示音、金属靴底踏在格栅地板上的闷响。",
        ].join("\n"),
    },
    {
        title: "镜2·舱内警报对峙",
        prompt: [
            "【站位声明】：主角（画面左·背靠控制台挡住启动键·侧身45°朝右·手头事务：左手反手护住红光覆盖的发射盖板）、对手（画面右·逼近控制台半步·侧身45°朝左·手头事务：右手按在腰间加密密钥上）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[过肩中近景·50mm微推] 警报灯每隔两秒扫过暗红光影，对手停在半步外压低声线质问，面颊在冷蓝与暗红光间交替明灭。",
            "3-6秒：[切侧45°近景反打·85mm浅景深] 主角呼吸克制却眼神灼灼，喉结滚动，台词：主角（冷静坚决）：\"跃迁坐标已经改了，你拦不住。\"",
            "6-10秒：[极近特写·85mm] 主角左手稳稳掀开透明保护盖，拇指悬在亮着冷蓝微光的确认键上方一毫米，全息倒计时光纹倒映在瞳孔中。",
            "【声音设计】：有节奏的脉冲警报滴声、保护盖清脆弹开的机械声、密闭舱内清晰的呼吸声。",
        ].join("\n"),
    },
    {
        title: "镜3·跃迁白光余韵",
        prompt: [
            "【站位声明】：主角（画面左·手指按下确认键后缓缓抬头望向舷窗·朝右前）、对手（画面右·神色骤变下意识抬手遮光·朝左前）；轴线不变。",
            "【时间轴分镜】：",
            "0-3秒：[侧45°特写·85mm] 主角指尖干脆按下蓝色按键，台词：对手（低声震撼）：\"你疯了……\"舱内红光瞬间熄灭转作纯净冷白。",
            "3-6秒：[中景微仰·35mm轻微震颤] 弧形舷窗外无数星点猛然拉成长长的光束流光，纯净白蓝光浪倾泻进舰桥照亮两人轮廓与发丝。",
            "6-10秒：[大远景缓慢拉远·24mm] 两人并立在浩瀚流光星海之前显得渺小而震撼，飞船驶入静谧深空，光斑缓缓沉淀定格。",
            "【声音设计】：引擎蓄能低频震动拔高后骤然归于真空般的深沉静谧、微弱气流循环声。",
        ].join("\n"),
    },
];

const TWIST_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·轻视压迫开场",
        prompt: [
            "【站位声明】：主角（画面左·静坐长桌一端·侧身45°朝右·手头事务：右手平静摩挲一只合上的黑色文件夹）、对手（画面右·居高临下站在桌侧·侧身45°朝左·手头事务：单手将一份文件轻蔑推到桌中央）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[低机位微仰中景·35mm缓推] 落地窗外城市高楼冷光斜切入会议室/大厅，对手居高临下将文件甩落在光洁大理石桌面，纸页滑出半尺。",
            "3-6秒：[切侧45°近景·85mm浅景深] 对手嘴角挂着漫不经心的冷笑，微微俯身，台词：对手（轻蔑）：\"签了字，体面点离开。\"",
            "6-10秒：[切主角侧45°特写·85mm] 主角连眼皮都没抬，指尖极稳地叩了一下黑色文件夹封面，眼底闪过一丝冷冽锋芒，末0.5秒定格。",
            "【声音设计】：文件拍落大理石桌面的脆响、空调低沉静谧底噪、指尖轻敲封面的清脆一声。",
        ].join("\n"),
    },
    {
        title: "镜2·反手亮牌反转",
        prompt: [
            "【站位声明】：主角（画面左·缓缓起身气场瞬间反压·侧身45°朝右·手头事务：推开黑色文件夹亮出印章页）、对手（画面右·笑容僵在脸上微退半步·朝左·手头事务：双手不自觉撑住桌沿）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[过肩中近景·50mm干脆推进] 主角缓缓翻开黑色文件夹反手推回桌中央，页面上醒目的公章与签名在顶光下格外锐利。",
            "3-6秒：[切侧45°微仰近景·85mm] 主角气定神闲站起身，目光平视却极具压迫感，台词：主角（平静带刃）：\"你看清楚，该离开的人是谁。\"",
            "6-10秒：[切对手侧45°特写·85mm浅景深] 对手低头扫过文件的刹那瞳孔骤缩、喉结剧烈滚动，撑在桌面的指节瞬间泛白，脸色彻底僵住。",
            "【声音设计】：纸张翻开的利落脆响、椅子轻移擦过地板声、全场骤然安静的窒息感。",
        ].join("\n"),
    },
    {
        title: "镜3·掌控全场收束",
        prompt: [
            "【站位声明】：主角（画面左→从容迈向落地窗光影处·侧身朝右·手头事务：扣上西装/风衣纽扣）、对手（画面右·失神僵立原地·朝左）；轴线不变。",
            "【时间轴分镜】：",
            "0-3秒：[侧面中景稳镜·50mm] 主角顺手合上对手推来的那份旧合同，利落扣上外套纽扣，整个人沐浴在明亮落地窗轮廓光里。",
            "3-6秒：[极近特写·85mm] 主角经过对手身旁时略微停顿半秒，侧脸神情淡然克制，台词：主角（淡然）：\"明天上午九点，别迟到。\"",
            "6-10秒：[大远景背影缓慢拉远·35mm] 主角从容推开玻璃门走出明亮大厅，只留对手在长桌阴影中孤立僵住，高质感电影画面定格。",
            "【声音设计】：稳健清晰的皮鞋脚步声渐行渐远、厚重玻璃门轻合的一声轻响。",
        ].join("\n"),
    },
];

const ACTION_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·宽幕对峙起势",
        prompt: [
            "【站位声明】：主角（画面左·双脚微错重心下沉·侧身45°朝右·手头事务：右手虚握蓄势）、对手（画面右·身姿舒展带压迫感·侧身45°朝左·手头事务：缓缓抬手起架）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[大远景·24mm低机位缓慢前推] 宽阔实景中风沙/雨幕横斜，主角与对手分立画面左右两端形成强烈对称张力，衣摆猎猎作响。",
            "3-6秒：[切侧45°近景·85mm浅景深] 主角眼神骤然锁定右侧，呼吸一沉、脚掌碾过地面碎石发出闷响，身体前倾蓄满爆发力。",
            "6-10秒：[低机位高速横移·35mm] 两人几乎同时蹬地冲向画面中央，第一次迅猛交错擦身，气浪掀翻地面水花与尘土，末0.5秒动作张力定格。",
            "【声音设计】：低沉风声骤停、靴底蹬地碎石摩擦声、高速破风呼啸与衣袂爆响。",
        ].join("\n"),
    },
    {
        title: "镜2·低机位贴身交锋",
        prompt: [
            "【站位声明】：主角（画面左·滑步后撤格挡·朝右·手头事务：双臂交叉架挡）、对手（画面右·连续上步压制·朝左·手头事务：迅猛连击压进）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[贴地低机位仰拍·28mm手持轻晃跟拍] 对手借势腾空下压突进，凌厉攻势带起大片水花与衣袂飞掠过镜头前景。",
            "3-6秒：[切侧面中近景·50mm高速快门] 主角拧腰沉肩精准架住来势，鞋底在湿滑地面犁出两道清晰水痕向后滑退半步，下颌紧绷眼神毫不退让。",
            "6-10秒：[反打侧45°近景·70mm] 主角借力卸开对手力道顺势拧身反扣，两人衣料剧烈摩擦拉扯，力量瞬间绷紧至临界点。",
            "【声音设计】：沉实闷响的肢体格挡撞击声、鞋底摩擦地面的急刹声、急促克制的吐气发力声。",
        ].join("\n"),
    },
    {
        title: "镜3·终极反击与余韵",
        prompt: [
            "【站位声明】：主角（画面左→推进至画面中央·朝右·手头事务：全力挥出决胜一击）、对手（画面右·受力后仰滑退至右侧边缘·朝左）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[极近特写·85mm微慢动作] 主角侧脸发丝扬起、眼神如刃，台词：主角（低沉坚定）：\"到此为止了。\"",
            "3-6秒：[侧面中景高速横移跟拍·35mm] 主角蹬地拧腰全力挥出一击，强劲气浪将前方雨幕与尘雾劈成扇面掀飞，对手受力后仰连续滑退数步才勉强稳住重心。",
            "6-10秒：[远景缓慢后拉·35mm] 尘埃与水雾缓缓沉降，主角收势侧立于光影边缘，对手低头喘息退入右侧暗影，宽广画面定格余韵。",
            "【声音设计】：气浪破空的低频爆鸣、鞋跟拖地滑行声、归于寂静后的绵长风声与雨滴声。",
        ].join("\n"),
    },
];

const DRAMA_TEMPLATES: DirectorShot[] = [
    {
        title: "镜1·静谧等待建立",
        prompt: [
            "【站位声明】：主角（画面左·靠窗或静立光影边缘·侧身45°朝右·手头事务：指尖轻触杯壁或衣袖）、对手（画面右后景·从景深处推门或缓步走近·朝左）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[大远景·35mm缓慢前推] 温暖自然侧光穿过玻璃与微尘洒满空间，前景柔和虚化，主角独自停留在画面左侧，安静得能看见光影流动。",
            "3-6秒：[切侧45°中近景·50mm稳镜] 主角目光落在窗外远处，轻轻呼出一口气，眉眼间带着克制的等待与些许怀念。",
            "6-10秒：[焦深切换·50mm] 门口或画面右侧景深处响起轻微动静，第二角色带着室外光线缓缓步入画面，主角闻声微微侧头，目光与来人遥遥相对。",
            "【声音设计】：安静空间里的时钟轻响或微风声、推门风铃轻脆一响、放轻的脚步声。",
        ].join("\n"),
    },
    {
        title: "镜2·过肩重逢瞬间",
        prompt: [
            "【站位声明】：主角（画面左·微微起身或抬眸·侧身45°朝右·手头事务：手指微微收拢）、对手（画面右·停步在桌旁或半步之外·侧身45°朝左·手头事务：轻放手中雨伞或外套）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[过肩中近景·50mm极缓前推] 越过主角左肩拍向右侧走近的第二角色，对方在半步外停住，眼中闪过短暂错愕后化为温和笑意。",
            "3-6秒：[切侧45°近景反打·85mm浅景深] 主角眼眶微润却克制微笑，嘴角轻轻弯起，台词：主角（轻声）：\"好久不见。\"",
            "6-10秒：[双人侧面中景·50mm] 第二角色轻声回应并在对面落座/并肩站定，顺手将一杯温热茶水或物件轻轻推近半寸，暖光在两人肩头柔和交汇。",
            "【声音设计】：轻柔自然的人声对白、陶瓷杯轻触木桌的温润声响、柔和的环境底噪。",
        ].join("\n"),
    },
    {
        title: "镜3·细腻余韵收束",
        prompt: [
            "【站位声明】：主角（画面左·姿态彻底松弛·朝右·手头事务：双手捧起温热杯子）、对手（画面右·微笑凝望·朝左·手头事务：微微前倾倾听）；轴线锁定左主右对，禁越轴。",
            "【时间轴分镜】：",
            "0-3秒：[局部特写·85mm浅景深] 镜头掠过桌面上缓缓升腾的细白热气与两人放松舒展的指尖，背景光斑如电影胶片般温润柔和。",
            "3-6秒：[侧45°近景·85mm] 第二角色唇角带笑轻声开口，台词：对手（温柔）：\"我就知道，你会来。\"主角垂眸浅笑点头。",
            "6-10秒：[远景缓慢后拉·35mm] 镜头穿回门窗或前景遮挡物之外缓缓抽离，两人融进温暖安宁的电影构图里，留出大片呼吸留白定格。",
            "【声音设计】：温润轻声的对白、窗外渐弱的微风与远处城市温柔白噪音。",
        ].join("\n"),
    },
];

const GENRE_POOL: Record<FilmGenre, DirectorShot[]> = {
    suspense: SUSPENSE_TEMPLATES,
    ancient: ANCIENT_TEMPLATES,
    scifi: SCIFI_TEMPLATES,
    twist: TWIST_TEMPLATES,
    action: ACTION_TEMPLATES,
    drama: DRAMA_TEMPLATES,
};

/**
 * 组装最终可投喂给 Muse / Seedance 视频模型的「Muse 六段式电影提示词」。
 * 支持任意数量角色（1~6 位）与 5s / 10s 单段时长。
 */
export function assembleCinemaPrompt(options: {
    shotPrompt: string;
    scene: string;
    genre: FilmGenre;
    ratio: string;
    visualStyle?: FilmVisualStyle;
    segmentIndex?: number;
    totalSegments?: number;
    shotSeconds?: number;
    styleOverride?: string;
    heroNodeId?: string;
    rivalNodeId?: string;
    characterRefs?: Array<{ name: string; nodeId: string }>;
    sceneRefNodeId?: string;
    tailFrameNodeId?: string;
}): string {
    const ratioLabel = options.ratio === "9:16" ? "严格 9:16 竖屏画幅" : options.ratio === "1:1" ? "严格 1:1 方形画幅" : "严格 16:9 横屏画幅";
    const segIndex = (options.segmentIndex ?? 0) + 1;
    const total = Math.max(segIndex, options.totalSegments ?? 3);
    const shotSec = Math.max(3, Math.round(options.shotSeconds || 10));
    const totalSec = total * shotSec;
    const startSec = (segIndex - 1) * shotSec;
    const endSec = segIndex * shotSec;
    const styleMeta = visualStyleMeta(options.visualStyle || "realistic");
    const style = options.styleOverride?.trim()
        ? `${styleMeta.badge} · ${options.styleOverride.trim()}`
        : cinemaStyleLine(options.genre, options.ratio, options.visualStyle || "realistic");

    const refs: Array<{ name: string; nodeId: string }> =
        options.characterRefs && options.characterRefs.length > 0
            ? options.characterRefs.filter((item) => item.nodeId)
            : [
                  ...(options.heroNodeId ? [{ name: "主角", nodeId: options.heroNodeId }] : []),
                  ...(options.rivalNodeId ? [{ name: "对手", nodeId: options.rivalNodeId }] : []),
              ];

    const refParts = refs.map((ref) => `@[node:${ref.nodeId}] 严格锁定「${ref.name}」的面容、性别、发型与服装`);
    if (options.sceneRefNodeId) {
        refParts.push(`@[node:${options.sceneRefNodeId}] 锁定主场景建筑空间结构、材质与核心光源色调`);
    }
    if (options.tailFrameNodeId) {
        refParts.push(`@[node:${options.tailFrameNodeId}] 仅用于延续上一镜的真实场景色调、天气介质与光线方向，本段必须切换为全新机位与景别，严禁沿用上一镜构图`);
    }
    const refRule = `参考图分工：${refParts.join("；")}${refParts.length ? "，" : ""}全段不得换脸、改变性别或换装。`;
    if (shotSec >= 15) {
        // Muse 15 秒实测（2026-12-15）：必须明写「恰好 15 秒（15 seconds）…不要生成 10 秒版本」，
        // 且不能带「N 秒电影片段」「N 秒短片」「0-15秒」这类其它时长数字，否则模型退回 10 秒。
        return [
            `请生成一个恰好 ${shotSec} 秒（${shotSec} seconds）的一镜到底视频，不要生成 10 秒版本。`,
            `[${ratioLabel} · ${styleMeta.badge}] 延续同一人物、场景、光线与画面质感。`,
            `场景与画风：${options.scene.slice(0, 180)}；${style}。`,
            refRule,
            options.shotPrompt.trim(),
            "限制与禁止：不要血迹或血腥画面、不要任何字幕文字与水印、不要塑料感磨皮或无源霓虹光、不要多组冲突运镜、不要原地呆板站桩、不要穿模变形。",
        ].join("\n");
    }
    return [
        `[${ratioLabel} · ${styleMeta.badge} · ${shotSec}秒电影片段] 本段为 ${totalSec} 秒电影短片的第 ${segIndex} 段（${startSec}-${endSec}秒），延续同一人物、场景、光线与画面质感。`,
        `场景与画风：${options.scene.slice(0, 180)}；${style}。`,
        refRule,
        options.shotPrompt.trim(),
        "限制与禁止：不要血迹或血腥画面、不要任何字幕文字与水印、不要塑料感磨皮或无源霓虹光、不要多组冲突运镜、不要原地呆板站桩、不要穿模变形。",
    ].join("\n");
}

function adaptShotToDuration(prompt: string, shotSeconds: number): string {
    if (shotSeconds >= 15) {
        // Muse 15 秒只认「一镜到底 + 不带秒级时间点」的提示词：保留 0-3秒/3-6秒/6-10秒 这种分拍
        // 会退回 10 秒。把三拍合并成一段连贯长镜头描述，切镜标记也改柔。
        const lines = prompt.split("\n");
        const out: string[] = [];
        let beats: string[] = [];
        const flush = () => {
            if (!beats.length) return;
            out.push(`【一镜到底·${shotSeconds}秒连续长镜头（不切镜）】：${beats.join("；")}。`);
            beats = [];
        };
        for (const line of lines) {
            const beat = /^\d+-\d+秒：(.+)$/.exec(line);
            if (beat) {
                beats.push(beat[1].trim().replace(/^\[切/, "[").replace(/[。；;]\s*$/, ""));
                continue;
            }
            if (/^【时间轴分镜】[:：]?\s*$/.test(line.trim())) continue;
            flush();
            out.push(line);
        }
        flush();
        return out.join("\n");
    }
    if (shotSeconds >= 10) return prompt;
    const lines = prompt.split("\n");
    const out: string[] = [];
    for (const line of lines) {
        if (shotSeconds <= 5) {
            if (/^0-3秒：/.test(line)) out.push(line.replace(/^0-3秒：/, "0-2秒："));
            else if (/^3-6秒：/.test(line)) out.push(line.replace(/^3-6秒：/, "2-5秒："));
            else if (/^6-10秒：/.test(line)) continue;
            else out.push(line);
        } else if (shotSeconds === 6) {
            if (/^6-10秒：/.test(line)) continue;
            else out.push(line);
        } else if (shotSeconds === 8) {
            if (/^0-3秒：/.test(line)) out.push(line.replace(/^0-3秒：/, "0-2秒："));
            else if (/^3-6秒：/.test(line)) out.push(line.replace(/^3-6秒：/, "2-5秒："));
            else if (/^6-10秒：/.test(line)) out.push(line.replace(/^6-10秒：/, "5-8秒："));
            else out.push(line);
        } else {
            out.push(line);
        }
    }
    return out.join("\n");
}

const PRESET_SIGNATURE = /霓虹老街|秘密接头|紫禁城|棋局|密旨|空间站|跃迁钥匙|退婚|打脸|竹林.*剑客|咖啡馆.*重逢/;

function splitStoryBeats(premise: string, count: number): string[] {
    const clean = premise.replace(/\s+/g, " ").trim();
    // 尝试按标点、连接词（「顺便」「然后」「接着」「随后」「最后」）把一句主题拆成有推进感的剧情节拍
    const rawParts = clean
        .split(/[，,。；;！？\n]+|(?=顺便|然后|接着|随后|最后|突然|结果)/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2);
    if (rawParts.length >= count) {
        return Array.from({ length: count }, (_, i) => {
            if (i === count - 1) return rawParts.slice(i).join("，");
            return rawParts[i];
        });
    }
    if (rawParts.length === 0) return Array.from({ length: count }, () => clean);
    return Array.from({ length: count }, (_, i) => rawParts[Math.min(i, rawParts.length - 1)]);
}

function buildCustomStoryShots(
    scene: string,
    count: number,
    shotSeconds: number,
    characterNames?: string[],
): DirectorShot[] {
    const names = (characterNames || []).map((n) => n.trim()).filter(Boolean);
    const lead = names[0] || "主角";
    const second = names[1] || (scene.includes("女儿") ? "女儿" : scene.includes("儿子") ? "儿子" : "同伴");
    const extraRoles = names.slice(2);
    const beats = splitStoryBeats(scene, count);

    const stagePlans = [
        {
            suffix: "入场建立",
            space: "前景右侧虚化遮挡物带出景深，中景为主体活动动线，后景纵深铺开自然建筑、行人动态与真实生活气息；自然实景主光斜照勾勒人物侧脸与衣褶轮廓",
            cam1: "[远景转中景·35mm低机位自然跟拍]",
            cam2: "[切侧45°中近景·50mm稳定缓推]",
            cam3: "[顺势缓摇带出空间纵深·35mm]",
            tail: "末0.5秒稳帧定格在两人并行前望的侧影构图，视线自然引向下一段场景方向",
        },
        {
            suffix: "互动推进",
            space: "前景虚化人影或器物边缘形成窥视纵深，中景锁死两位角色手部道具与眼神交汇，后景环境光影自然散景化；单侧柔光突出服装面料纹理与微表情变化",
            cam1: "[过肩中近景·50mm平缓侧移]",
            cam2: "[切侧45°近景反打·85mm浅景深]",
            cam3: "[手部道具与神态特写·85mm]",
            tail: "末0.5秒稳帧定格在人物转头望向前方的动态余韵，光线色温保持一致衔接下段",
        },
        {
            suffix: "高光定格",
            space: "前景留出柔和空气透视与微尘光束，中景收束核心人物并肩呼应，后景完整呈现热闹场景与建筑层次；暖冷自然光比拉出电影收尾质感",
            cam1: "[中景微俯·35mm稳镜跟拍转身]",
            cam2: "[切侧45°近景特写·85mm浅景深]",
            cam3: "[远景缓缓后拉·35mm稳帧收束]",
            tail: "末0.5秒稳帧缓慢定格在画面黄金分割处，留出呼吸余韵完成全片收束",
        },
    ];

    return Array.from({ length: count }, (_, index) => {
        const beat = beats[index] || scene;
        const plan = index === 0 ? stagePlans[0] : index === count - 1 ? stagePlans[2] : stagePlans[1];
        const extraDecl = extraRoles.length ? `、${extraRoles.join("与")}（画面后景自然配合动线）` : "";
        const rawPrompt = [
            `【站位声明】：${lead}（画面左侧中景·侧身朝右前自然迈步或停驻·手头事务：自然持握/整理随身器物）、${second}（画面右侧中景·侧身朝向${lead}呼应·手头事务：抬手轻指或自然配合动作）${extraDecl}；轴线锁定左${lead}右${second}，严禁越轴。`,
            `【场景与光影】：紧扣「${scene}」当前阶段「${beat}」，${plan.space}。`,
            "【时间轴分镜】：",
            `0-3秒：${plan.cam1} 围绕「${beat}」展开起势动作，${lead}与${second}自然步入中景，衣袖随步幅轻摆、环境光影掠过眉眼，周围场景细节与真实道具清晰可见。`,
            `3-6秒：${plan.cam2} ${lead}微侧头看向${second}并做出贴合「${beat}」的具体手部动作与细节交互，${second}眼尾微弯、目光顺势追随并轻声回应，通过具象微表情与肢体动作外化情绪。`,
            `6-10秒：${plan.cam3} 镜头顺势带出动作结果与周围人群/环境的热闹层次，光影与布料纹理自然流动，平稳过渡到收尾画面。`,
            `【尾帧衔接】：${plan.tail}。`,
            `【声音设计】：远景贴合「${beat}」的真实环境底噪与人声喧闹；近景清晰脚步声、衣料摩擦与随身器物轻碰声；人物自然克制的现场呼吸与低语质感。`,
        ].join("\n");
        return {
            title: `镜${index + 1}·${beat.slice(0, 8) || plan.suffix}`,
            prompt: adaptShotToDuration(rawPrompt, shotSeconds),
        };
    });
}

/** 分镜提示词列表（字符串数组版）。 */
export function buildSegmentPrompts(premise: string, segments = 6, genreChoice: FilmGenreChoice = "auto", shotSeconds = 10, characterNames?: string[]): string[] {
    return buildSegmentShots(premise, segments, genreChoice, shotSeconds, characterNames).map((shot) => shot.prompt);
}

/** 返回带镜名的电影分镜列表，支持任意段数、5s/6s/8s/10s 节拍适配、15s 一镜到底与自定义主题动态分镜。 */
export function buildSegmentShots(
    premise: string,
    segments = 6,
    genreChoice: FilmGenreChoice = "auto",
    shotSeconds = 10,
    characterNames?: string[],
): DirectorShot[] {
    const scene = premise.trim() || "雨夜霓虹老街的秘密接头";
    const genre = detectFilmGenre(scene, genreChoice);
    const count = Math.max(1, Math.round(segments || 1));

    // 若用户写的是自定义主题（非内置 6 个预设示例），按用户真实剧情与角色名动态生成分镜，严禁硬套咖啡馆/深宫下棋
    if (!PRESET_SIGNATURE.test(scene)) {
        return buildCustomStoryShots(scene, count, shotSeconds, characterNames);
    }

    const pool = GENRE_POOL[genre];
    const picked: DirectorShot[] = [];
    for (let index = 0; index < count; index += 1) {
        const template = pool[index % pool.length];
        picked.push({
            title: template.title.replace(/^镜\d+/, `镜${index + 1}`),
            prompt: adaptShotToDuration(template.prompt, shotSeconds),
        });
    }
    return picked;
}

/** 每个电影题材对应的免费配乐库默认检索词。 */
export function genreBgmKeyword(genre: FilmGenre): string {
    switch (genre) {
        case "suspense":
            return "悬疑";
        case "ancient":
            return "古风";
        case "scifi":
            return "科幻";
        case "twist":
            return "反转";
        case "action":
            return "动作";
        default:
            return "治愈";
    }
}

export type BgmCandidate = {
    id: string;
    title: string;
    durationMs: number;
    proxyUrl: string;
    tags?: string[];
};

export type VideoBgmProfile = {
    label: string;
    queries: string[];
    prefer: string[];
    avoid: string[];
    targetDurationSec: number;
};

const INSTRUMENTAL_HINTS = ["instrumental", "cinematic", "soundtrack", "film", "score", "bgm", "underscore", "ambient", "orchestral", "piano", "theme", "atmosphere"];
const VOCAL_CLASH_HINTS = ["vocal", "vocals", "singing", "lyrics", "rap", "hiphop", "podcast", "speech", "spoken", "voiceover", "acapella", "karaoke"];

/**
 * 根据实际生成的视频主题、各段分镜内容、题材与视频总时长，推导最贴合的配乐画像（检索词 + 偏好词 + 排斥词）。
 * 解决以前只按 6 大题材固定拿第 1 首（比如深宫权谋误配欢快舞龙曲）的问题。
 */
export function buildVideoBgmProfile(options: {
    premise: string;
    shots?: Array<{ title?: string; prompt: string }>;
    genre?: FilmGenre;
    totalDurationSec?: number;
}): VideoBgmProfile {
    const genre = options.genre || detectFilmGenre(options.premise);
    const combined = `${options.premise || ""} ${(options.shots || []).map((s) => `${s.title || ""} ${s.prompt || ""}`).join(" ")}`;
    const targetDurationSec = Math.max(10, Math.round(options.totalDurationSec || 30));

    if (/恐怖|惊悚|鬼|诡异|丧尸|密室逃脱|血迹|尖叫/.test(combined)) {
        return {
            label: "暗黑惊悚氛围",
            queries: ["dark horror ambient", "dark suspense"],
            prefer: ["horror", "dark", "eerie", "creepy", "thriller", "suspense", "ambient", "tension"],
            avoid: ["happy", "dance", "party", "upbeat", "comedy", "wedding", "christmas", "lullaby"],
            targetDurationSec,
        };
    }
    if (/悲伤|催泪|离别|去世|哭泣|失恋|遗憾|告别|孤单/.test(combined)) {
        return {
            label: "伤感抒情钢琴",
            queries: ["sad emotional piano", "melancholic cinematic"],
            prefer: ["sad", "melancholic", "emotional", "piano", "cello", "strings", "slow", "cinematic"],
            avoid: ["happy", "dance", "party", "upbeat", "rock", "edm", "trap", "festival"],
            targetDurationSec,
        };
    }
    if (/搞笑|喜剧|沙雕|萌宠|小奶猫|可爱|美食|日常vlog|旅行/.test(combined)) {
        return {
            label: "轻快治愈原声",
            queries: ["happy acoustic guitar", "warm ukulele"],
            prefer: ["happy", "acoustic", "warm", "light", "playful", "cheerful", "guitar", "piano"],
            avoid: ["horror", "dark", "metal", "aggressive", "creepy", "battle", "death"],
            targetDurationSec,
        };
    }
    if (/咖啡馆|爵士|酒馆|微醺|午后|书店/.test(combined)) {
        return {
            label: "慵懒爵士氛围",
            queries: ["chill jazz piano", "lofi jazz"],
            prefer: ["jazz", "chill", "lofi", "piano", "saxophone", "cafe", "warm", "smooth"],
            avoid: ["horror", "metal", "epic", "battle", "aggressive", "edm", "dubstep"],
            targetDurationSec,
        };
    }
    if (genre === "ancient" || /紫禁城|宫廷|权谋|雪夜|朝堂|密旨|古风|古装|锦衣卫|长安/.test(combined)) {
        const isMartial = /竹林|剑客|刀剑|武侠|刺客|交锋|追杀|决战/.test(combined);
        return isMartial
            ? {
                  label: "古风武侠鼓点",
                  queries: ["chinese epic drum", "oriental cinematic"],
                  prefer: ["chinese", "oriental", "epic", "drum", "action", "cinematic", "guzheng", "martial"],
                  avoid: ["dance", "dragon", "festival", "happy", "party", "christmas", "edm", "disco", "pop"],
                  targetDurationSec,
              }
            : {
                  label: "古风权谋沉郁",
                  queries: ["chinese guzheng flute", "oriental ambient"],
                  prefer: ["guzheng", "flute", "chinese", "oriental", "ambient", "dramatic", "melancholic", "cinematic", "traditional"],
                  avoid: ["dance", "dragon", "festival", "happy", "party", "christmas", "edm", "disco", "upbeat"],
                  targetDurationSec,
              };
    }
    if (genre === "scifi") {
        return {
            label: "科幻太空合成器",
            queries: ["scifi synth cinematic", "space ambient"],
            prefer: ["scifi", "space", "synth", "cyber", "electronic", "cinematic", "ambient", "future", "dark"],
            avoid: ["acoustic", "folk", "country", "wedding", "christmas", "happy", "dance"],
            targetDurationSec,
        };
    }
    if (genre === "action") {
        return {
            label: "动作史诗打击乐",
            queries: ["epic action trailer", "intense cinematic percussion"],
            prefer: ["action", "epic", "trailer", "percussion", "drum", "intense", "chase", "cinematic", "tension"],
            avoid: ["lullaby", "wedding", "christmas", "comedy", "chill", "sleep", "meditation"],
            targetDurationSec,
        };
    }
    if (genre === "twist") {
        return {
            label: "强冲突悬念节奏",
            queries: ["dramatic tension cinematic", "dark pulse thriller"],
            prefer: ["tension", "dramatic", "thriller", "pulse", "modern", "cinematic", "suspense", "dark"],
            avoid: ["happy", "lullaby", "wedding", "christmas", "festival", "dance"],
            targetDurationSec,
        };
    }
    if (genre === "suspense") {
        return {
            label: "雨夜暗黑悬疑",
            queries: ["dark suspense thriller", "noir mystery ambient"],
            prefer: ["suspense", "dark", "thriller", "mystery", "noir", "rain", "ambient", "cinematic", "tension"],
            avoid: ["happy", "dance", "party", "upbeat", "comedy", "wedding", "christmas", "festival"],
            targetDurationSec,
        };
    }
    return {
        label: "都市温情钢琴",
        queries: ["emotional piano cinematic", "warm ambient piano"],
        prefer: ["piano", "emotional", "warm", "cinematic", "ambient", "gentle", "soft", "acoustic"],
        avoid: ["horror", "metal", "aggressive", "battle", "creepy", "dubstep"],
        targetDurationSec,
    };
}

/** 让视觉/文本模型看一眼实际生成的视频关键帧与分镜，返回精准英文配乐搜索词与偏好/排斥标签。 */
export function buildVideoBgmDirectorPrompt(
    premise: string,
    shots: Array<{ title?: string; prompt: string }>,
    totalDurationSec: number,
): string {
    const summary = shots
        .slice(0, 6)
        .map((shot, idx) => `${idx + 1}. ${shot.title || `镜${idx + 1}`}: ${shot.prompt.slice(0, 80)}`)
        .join("\n");
    return [
        `你是院线电影音乐总监。请结合附带的视频实际画面与以下分镜，为这条约 ${Math.round(totalDurationSec)} 秒的短片挑选最贴合的背景纯音乐检索词。`,
        `主题：${premise || "电影短片"}`,
        summary ? `分镜摘要：\n${summary}` : "",
        "只输出一个 JSON 对象，不要解释，不要 markdown 代码块：",
        '{"label":"4到8字中文曲风名","query":"2到3个英文检索词(适合Openverse/Jamendo纯音乐)","prefer":["3到6个英文正面情绪或乐器词"],"avoid":["3到6个明显不搭的英文排斥词如happy/dance/festival等"]}',
    ]
        .filter(Boolean)
        .join("\n");
}

/** 解析 AI 音乐总监返回的 JSON，容错代码块或前后缀文字。 */
export function parseVideoBgmDirectorPlan(
    raw: string,
): { label?: string; query: string; prefer?: string[]; avoid?: string[] } | null {
    const cleaned = String(raw || "").replace(/```json|```/gi, "").trim();
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
        const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
        const query = String(parsed.query || "").trim();
        if (!query || query.length > 60) return null;
        const toList = (val: unknown) =>
            Array.isArray(val) ? val.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean).slice(0, 8) : undefined;
        return {
            label: String(parsed.label || "").trim().slice(0, 16) || undefined,
            query,
            prefer: toList(parsed.prefer),
            avoid: toList(parsed.avoid),
        };
    } catch {
        return null;
    }
}

/** 按视频配乐画像对候选曲目综合打分，返回最契合画面情绪、纯音乐优先且时长匹配的最佳曲目。 */
export function pickBestBgmTrack(tracks: BgmCandidate[], profile: VideoBgmProfile): BgmCandidate | null {
    if (!tracks.length) return null;
    const prefer = profile.prefer.map((w) => w.toLowerCase());
    const avoid = profile.avoid.map((w) => w.toLowerCase());
    const targetSec = Math.max(10, profile.targetDurationSec || 30);

    let best: BgmCandidate = tracks[0];
    let bestScore = -Infinity;

    for (const track of tracks) {
        const haystack = `${track.title || ""} ${(track.tags || []).join(" ")}`.toLowerCase();
        let score = 0;

        for (const word of prefer) {
            if (word && haystack.includes(word)) score += 4;
        }
        for (const word of avoid) {
            if (word && haystack.includes(word)) score -= 8;
        }
        for (const word of INSTRUMENTAL_HINTS) {
            if (haystack.includes(word)) {
                score += 2;
                break;
            }
        }
        for (const word of VOCAL_CLASH_HINTS) {
            if (haystack.includes(word)) {
                score -= 4;
                break;
            }
        }

        const durSec = (track.durationMs || 0) / 1000;
        if (durSec >= targetSec && durSec <= Math.max(240, targetSec * 5)) {
            score += 6;
        } else if (durSec >= Math.max(20, targetSec * 0.5) && durSec < targetSec) {
            score += 2;
        } else if (durSec > 0 && durSec < 15) {
            score -= 6;
        } else if (durSec > 360) {
            score -= 2;
        }

        if (score > bestScore) {
            bestScore = score;
            best = track;
        }
    }
    return best;
}

/** 根据题材生成配套电影旁白/简短对白（可直接交给「配全本」/tts/script 合成多角色真人人声）。
 *  这是导演规划拿不到 LLM 结果时的兜底，只给三句；正常路径用的是 LLM 按分镜数生成的 narration。 */
export function buildFilmNarration(premise: string, genre: FilmGenre = detectFilmGenre(premise)): string {
    const topic = premise.trim();
    switch (genre) {
        case "suspense":
            return [
                "旁白（低沉）：夜色越深，真相越靠近阴影。",
                "主角（压低声音）：东西带来了吗？",
                "对手（冷静）：看完就烧掉，别回头。",
            ].join("\n");
        case "ancient":
            return [
                "旁白（沉缓）：深宫棋局，落子无悔。",
                "主角（克制）：这盘棋，大人真以为自己赢定了？",
                "主角（平静）：天亮之前，城门会替我给出答案。",
            ].join("\n");
        case "scifi":
            return [
                "旁白（冷静）：在无声的深空里，每一次抉择都没有回头路。",
                "主角（坚决）：跃迁坐标已经改了，你拦不住。",
                "对手（低声震撼）：你疯了……",
            ].join("\n");
        case "twist":
            return [
                "对手（轻蔑）：签了字，体面点离开。",
                "主角（平静带刃）：你看清楚，该离开的人是谁。",
                "主角（淡然）：明天上午九点，别迟到。",
            ].join("\n");
        case "action":
            return [
                "旁白（沉稳）：这一刻，退无可退。",
                "主角（坚定）：到此为止了。",
                "对手（冷笑）：那就看看，谁能站到最后。",
            ].join("\n");
        default:
            return [
                `旁白（温柔）：${topic ? `关于「${topic.slice(0, 18)}」，` : ""}有些重逢，从来不需要太多言语。`,
                "主角（轻声）：好久不见。",
                "对手（微笑）：我就知道，你会来。",
            ].join("\n");
    }
}

export type RandomFilmPreset = {
    title: string;
    premise: string;
    genre: FilmGenre;
    visualStyle: FilmVisualStyle;
    ratio: "16:9" | "9:16";
    subtitleStyle: string;
    letterbox: boolean;
    characters: Array<{ name: string; desc: string }>;
};

export const RANDOM_FILM_POOL: RandomFilmPreset[] = [
    {
        title: "汴京烟火",
        premise: "宋朝清晨汴京热闹早市，青衫儒雅书生与古灵精怪的少年女儿提着竹篮挑拣鲜蔬，顺便驻足街角木戏台前看一场热闹的皮影大戏",
        genre: "ancient",
        visualStyle: "anime3d",
        ratio: "16:9",
        subtitleStyle: "yellow",
        letterbox: true,
        characters: [
            { name: "书生父亲", desc: "三十余岁宋朝儒雅男子，头戴青布儒巾，穿洗白青衫系麻带，手提编织竹篮" },
            { name: "少女女儿", desc: "十五六岁宋朝活泼少女，梳双螺髻系浅粉丝带，穿藕荷色褙子与素白百褶裙" },
        ],
    },
    {
        title: "霓虹暗巷",
        premise: "赛博朋克雨夜九龙霓虹老街，白衣女侦探在积水倒影中追踪黑衣机械臂线人，在面摊蒸汽掩护下完成一枚加密芯片的交接",
        genre: "suspense",
        visualStyle: "cyberpunk",
        ratio: "16:9",
        subtitleStyle: "outline",
        letterbox: true,
        characters: [
            { name: "女侦探", desc: "二十八岁干练女性，齐肩黑短发，穿米白色防水长风衣，领口微立，眼神沉静" },
            { name: "黑衣线人", desc: "三十岁冷峻男性，穿深黑高领机能夹克，左腕露出一截哑光金属义肢护腕" },
        ],
    },
    {
        title: "松涛问剑",
        premise: "水墨云雾缭绕的绝壁古松竹林，白袍青年剑客与玄衣蒙面刀客在飘落竹叶间以慢镜过招，剑气划开山岚定格胜负",
        genre: "action",
        visualStyle: "ink",
        ratio: "16:9",
        subtitleStyle: "minimal",
        letterbox: true,
        characters: [
            { name: "白袍剑客", desc: "二十五岁清俊侠客，束高马尾，穿飘逸月白广袖剑袍，腰佩青铜古剑" },
            { name: "玄衣刀客", desc: "三十岁冷冽武者，戴斗笠披墨黑残破披风，反手持一柄厚背雁翎刀" },
        ],
    },
    {
        title: "星门跃迁",
        premise: "近地轨道空间站红色警报骤响，两名身穿白色宇航服的工程师在失重走廊争分夺秒重启跃迁核心，舷窗外蔚蓝星球缓缓旋转",
        genre: "scifi",
        visualStyle: "realistic",
        ratio: "16:9",
        subtitleStyle: "outline",
        letterbox: true,
        characters: [
            { name: "女指挥官", desc: "三十岁女性宇航员，束利落低发髻，穿带橙色肩章的白色轻型舱内宇航服" },
            { name: "机械师", desc: "三十二岁男性工程师，短发略带汗湿，穿深蓝防静电工装服，腰挂发光检修仪" },
        ],
    },
    {
        title: "海风旧信",
        premise: "冬日暖阳洒满海边木质咖啡馆，久别重逢的男女隔着冒热气的拿铁杯轻轻推过一封泛黄手写信，窗外海鸥掠过金色海面",
        genre: "drama",
        visualStyle: "anime2d",
        ratio: "16:9",
        subtitleStyle: "minimal",
        letterbox: false,
        characters: [
            { name: "林夕", desc: "二十四岁温柔女生，栗色微卷长发，穿焦糖色针织开衫配米白围巾" },
            { name: "陆沉", desc: "二十六岁清瘦男生，戴细框银边眼镜，穿深灰羊毛大衣内搭高领毛衣" },
        ],
    },
    {
        title: "长安夜灯",
        premise: "上元节长安朱雀大街花灯如昼，红衣女乐师提着鱼龙灯穿过人群，在石桥上与身着飞鱼服的青年巡城官擦肩递出一枚密信玉佩",
        genre: "ancient",
        visualStyle: "realistic",
        ratio: "16:9",
        subtitleStyle: "yellow",
        letterbox: true,
        characters: [
            { name: "红衣乐师", desc: "二十四岁唐风女子，梳高髻插金步摇，穿石榴红绣金齐胸襦裙，手提鱼龙花灯" },
            { name: "青年巡官", desc: "二十七岁英挺男子，束玉冠，穿玄青绣银暗纹圆领袍，腰佩雕花横刀" },
        ],
    },
    {
        title: "奇幻糖果工坊",
        premise: "蒸汽齿轮运转的童话机械糖果工坊里，戴护目镜的少年学徒和圆滚滚的发条铜偶联手拯救即将失控的焦糖喷泉",
        genre: "drama",
        visualStyle: "pixar3d",
        ratio: "16:9",
        subtitleStyle: "punch",
        letterbox: false,
        characters: [
            { name: "少年学徒", desc: "十六岁阳光少年，蓬松卷发额前架着黄铜护目镜，穿背带帆布工装裤与白衬衫" },
            { name: "发条铜偶", desc: "一米高圆润复古黄铜机器人，大眼睛泛暖黄微光，背后有一把缓缓转动的金色发条" },
        ],
    },
    {
        title: "黑白旧影",
        premise: "1940年代上海雨夜黄包车停在爵士乐声隐约传出的老码头，穿条纹西装的报社记者在煤气路灯下与撑油纸伞的神秘歌女秘密会面",
        genre: "suspense",
        visualStyle: "bwfilm",
        ratio: "16:9",
        subtitleStyle: "minimal",
        letterbox: true,
        characters: [
            { name: "报社记者", desc: "三十岁男性，戴黑色礼帽，穿深灰细条纹羊毛西装外搭长风衣，手持旧式折叠相机" },
            { name: "神秘歌女", desc: "二十七岁女性，复古波浪卷发，穿素雅提花旗袍外披深色毛呢披肩，撑素色油纸伞" },
        ],
    },
];

/** 随机抽取一套完整的电影成片灵感（避免连续抽到同一套）。 */
export function pickRandomFilmPreset(excludePremise?: string): RandomFilmPreset {
    const candidates = excludePremise
        ? RANDOM_FILM_POOL.filter((item) => item.premise !== excludePremise)
        : RANDOM_FILM_POOL;
    const list = candidates.length ? candidates : RANDOM_FILM_POOL;
    return list[Math.floor(Math.random() * list.length)];
}

/** 为缺少导演标签的分镜补齐高反差景别/机位/运镜与戏剧职能（确保相邻两镜不重复机位）。 */
export function enrichDirectorShots(shots: DirectorShot[]): DirectorShot[] {
    const total = shots.length;
    const scales = ["全景", "中近景", "微距细节", "低机位中景", "特写", "大远景"];
    const angles = ["侧45°", "过肩", "低机位仰拍", "侧面逆光", "高机位俯拍", "侧45°"];
    const moves = ["低机位跟拍", "稳态缓推", "缓慢横移", "手持呼吸感", "弧形环绕", "缓慢后拉"];
    return shots.map((shot, idx) => {
        const defaultRole =
            idx === 0
                ? "开场钩子"
                : idx === total - 1 && total >= 3
                  ? "余韵留白"
                  : idx === Math.max(1, total - 2) && total >= 3
                    ? "反转高潮"
                    : idx % 2 === 1
                      ? "冲突升级"
                      : "铺陈推进";
        return {
            ...shot,
            beatRole: shot.beatRole || defaultRole,
            shotScale: shot.shotScale || scales[idx % scales.length],
            cameraAngle: shot.cameraAngle || angles[idx % angles.length],
            cameraMove: shot.cameraMove || moves[idx % moves.length],
        };
    });
}

/** 根据单张导演分镜卡生成单帧电影首帧分镜图提示词（供分镜看板预览与图生视频复用）。 */
export function buildStoryKeyframePrompt(options: {
    shot: DirectorShot;
    index: number;
    total: number;
    premise: string;
    genreChoice: FilmGenreChoice;
    visualStyle: FilmVisualStyle;
    ratio: string;
    characterNames: string[];
}): string {
    const { shot, index, total, premise, genreChoice, visualStyle, ratio, characterNames } = options;
    const genre = detectFilmGenre(premise || shot.title, genreChoice);
    const styleLine = cinemaStyleLine(genre, ratio, visualStyle);
    const cameraLine = [shot.shotScale, shot.cameraAngle, shot.cameraMove].filter(Boolean).join(" · ") || "侧45°中近景";
    const antiPlastic =
        visualStyle === "anime3d" || visualStyle === "pixar3d"
            ? "人物脸部保持侧45°自然角度，严禁平视正面大特写，避免塑料质感。"
            : "";
    const charLock = characterNames.length
        ? `画面中人物严格保持参考图里「${characterNames.join("、")}」的相貌、发型与服装统一。`
        : "";
    const core = shot.prompt
        .replace(/【声音设计】[^\n]*/g, "")
        .replace(/【尾帧衔接】[^\n]*/g, "")
        .replace(/\n+/g, " ")
        .trim()
        .slice(0, 280);
    return [
        `${ratio} 单帧电影分镜剧照（第${index + 1}/${total}镜 · ${shot.beatRole || "剧情推进"}），严禁拼贴、分格、九宫格、任何文字字幕与水印。`,
        `【画风与镜头】${styleLine}；机位规格：${cameraLine}。${antiPlastic}`,
        charLock,
        `【开场定格画面】${core || premise}`,
    ]
        .filter(Boolean)
        .join("\n");
}

/** 根据已就绪的 Muse 账号数量决定安全并发度（最多 8 路，单账号或非 Muse 模型保底 1~2 路）。 */
export function resolvePoolConcurrency(readyMuseAccounts: number, modelName: string): number {
    if (/muse/i.test(modelName || "")) {
        return Math.max(1, Math.min(8, Math.floor(readyMuseAccounts || 1)));
    }
    return 2;
}

/** 固定并发上限的异步任务池（保持稳定槽位，单个任务异常不拖垮整批）。 */
export async function runWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>,
    staggerMs = 0,
): Promise<void> {
    if (!items.length) return;
    const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency || 1)));
    let cursor = 0;
    const runners = Array.from({ length: limit }, async (_, slot) => {
        if (staggerMs > 0 && slot > 0) {
            await new Promise((resolve) => setTimeout(resolve, slot * staggerMs));
        }
        while (true) {
            const index = cursor;
            cursor += 1;
            if (index >= items.length) break;
            await worker(items[index], index);
        }
    });
    await Promise.all(runners);
}
