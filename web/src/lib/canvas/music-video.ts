import { directionBrief } from "./direction-brief";
/**
 * 听歌成片 / AI MV 分镜与节拍裁切规划引擎。
 *
 * 融合 GitHub 开源 MV Skill 核心法则：
 *   - huangserva/musical-mv-storyboard：主歌曲母版时间轴、导演总谱反差、高潮窗口爆点驱动
 *   - tjsdyy/MusVideoPrompt：9 类镜头职能轮换、写实光学契约、防重复构图
 *   - YijiaDuan/compose-cinematic-mv：强拍卡点短切、意象氛围视觉化
 */

import { cinemaStyleLine, detectFilmGenre, type DirectorPlan, type DirectorShot, type FilmGenre, type FilmGenreChoice, type FilmVisualStyle, visualStyleMeta } from "./auto-short-film";

export type MusicVideoMode = "story" | "montage";
export type MusicSectionKind = "intro" | "verse" | "build" | "chorus" | "outro";

export type MusicCue = {
    start: number;
    end: number;
    text: string;
};

export type MusicSegmentPlan = {
    index: number;
    startSec: number;
    endSec: number;
    durationSec: number;
    section: MusicSectionKind;
    sectionLabel: string;
    energy: number;
    beatCount: number;
    lyric: string;
};

export type MusicAnalysisData = {
    durationSec: number;
    bpm: number;
    beatInterval: number;
    beats: number[];
    energyBins: number[];
    highlightStartSec: number;
    hasLyrics: boolean;
    lyrics: MusicCue[];
    segments: MusicSegmentPlan[];
};

type ShotRoleKey =
    | "environment_cutaway"
    | "performance_wide"
    | "narrative_action"
    | "detail_insert"
    | "angled_performance"
    | "moving_performance"
    | "reaction_closeup"
    | "symbolic_cutaway"
    | "hero_performance";

const SHOT_ROLE_SPEC: Record<ShotRoleKey, { label: string; framing: string; camera: string; contrast: string }> = {
    environment_cutaway: {
        label: "环境氛围空镜",
        framing: "24mm 大远景建立空间与光影氛围，无正面人脸",
        camera: "极慢横移或缓缓推进，给音乐前奏/尾奏留足呼吸感",
        contrast: "以大空间留白与环境光影开场",
    },
    performance_wide: {
        label: "远景人物入画",
        framing: "35mm 全景/远景，人物置身宏大光影与建筑/自然场景中",
        camera: "稳态缓推，强调人物孤独感或与环境的尺度反差",
        contrast: "从空镜切入人物全身与空间关系",
    },
    narrative_action: {
        label: "叙事动作推进",
        framing: "50mm 中景侧面跟拍，呈现连贯肢体动作与场景交互",
        camera: "轻缓侧面平移跟随，带动故事节奏向前推进",
        contrast: "景别拉近并引入明确动作方向",
    },
    detail_insert: {
        label: "细节意象特写",
        framing: "85mm 浅景深微距/细节特写（手部动作、雨滴、光斑、衣角、器物反光）",
        camera: "极微推进或焦点前移，放大材质肌理与情绪暗示",
        contrast: "打破中景惯性，用局部微观细节承接乐句",
    },
    angled_performance: {
        label: "侧逆光情绪中近景",
        framing: "50mm 三分之二侧面或过肩逆光构图，勾勒发丝与轮廓光",
        camera: "缓慢弧形绕拍，展现人物呼吸、转头与情绪酝酿",
        contrast: "切换机位侧向与逆光光比，制造蓄力张力",
    },
    moving_performance: {
        label: "高潮动态跟拍",
        framing: "28~35mm 动态中全景，人物迎风奔跑/转身/跃动或光影剧烈掠过",
        camera: "贴身低机位推进或半环绕甩拍，动作峰值严格踩在强鼓点上",
        contrast: "由静转动，画面动势与光影能量瞬间释放",
    },
    reaction_closeup: {
        label: "情绪眼神大特写",
        framing: "85mm 极浅景深面部/眼部特写，真实瞳孔反光与微表情变化",
        camera: "轻微手持呼吸感缓推，直击副歌最高情绪点",
        contrast: "从大动态瞬间切入极致近距离情绪冲击",
    },
    symbolic_cutaway: {
        label: "歌词意象隐喻空镜",
        framing: "35~50mm 诗意构图（飞鸟、霓虹倒影、落雪、飘散花瓣、星轨、浪花）",
        camera: "升格慢动作质感，将歌词意象具象为视觉隐喻",
        contrast: "跳脱写实叙事，用诗意意象托举副歌余韵",
    },
    hero_performance: {
        label: "高光定格远近景",
        framing: "35mm 低机位仰拍中全景，主光源穿透薄雾形成电影级轮廓光",
        camera: "由低向上缓缓仰推，呈现情绪巅峰定格感",
        contrast: "低机位仰视形成视觉高潮锚点",
    },
};

/** 按音乐段落类型与序号分配互不重复的镜头职能（避免相邻镜头雷同）。 */
export function allocateMvShotRole(section: MusicSectionKind, index: number, mode: MusicVideoMode): ShotRoleKey {
    if (mode === "montage") {
        const montageBySection: Record<MusicSectionKind, ShotRoleKey[]> = {
            intro: ["environment_cutaway", "detail_insert"],
            verse: ["symbolic_cutaway", "detail_insert", "performance_wide"],
            build: ["angled_performance", "moving_performance", "detail_insert"],
            chorus: ["moving_performance", "hero_performance", "symbolic_cutaway"],
            outro: ["environment_cutaway", "symbolic_cutaway"],
        };
        const pool = montageBySection[section];
        return pool[index % pool.length];
    }
    const storyBySection: Record<MusicSectionKind, ShotRoleKey[]> = {
        intro: ["environment_cutaway", "performance_wide"],
        verse: ["narrative_action", "detail_insert", "angled_performance"],
        build: ["angled_performance", "detail_insert", "narrative_action"],
        chorus: ["moving_performance", "reaction_closeup", "hero_performance"],
        outro: ["performance_wide", "symbolic_cutaway"],
    };
    const pool = storyBySection[section];
    return pool[index % pool.length];
}

/** 解析用户手动粘贴的纯文本歌词（每行一句），按当前分段自动均匀分配到各段。 */
export function applyCustomLyricsToSegments(segments: MusicSegmentPlan[], rawLyrics: string): { segments: MusicSegmentPlan[]; cues: MusicCue[] } {
    const lines = String(rawLyrics || "")
        .split(/\r?\n/)
        .map((line) => line.replace(/^\[[\d:.]+\]\s*/, "").trim())
        .filter(Boolean);
    if (!lines.length || !segments.length) return { segments, cues: [] };

    const totalSegs = segments.length;
    const cues: MusicCue[] = [];
    const updated = segments.map((seg, idx) => {
        const startLine = Math.floor((idx * lines.length) / totalSegs);
        const endLine = Math.max(startLine + 1, Math.floor(((idx + 1) * lines.length) / totalSegs));
        const segLines = lines.slice(startLine, Math.min(lines.length, endLine));
        const segDuration = Math.max(0.5, seg.endSec - seg.startSec);
        const perLine = segDuration / Math.max(1, segLines.length);
        segLines.forEach((text, lIdx) => {
            const cStart = Number((seg.startSec + lIdx * perLine).toFixed(2));
            const cEnd = Number((seg.startSec + (lIdx + 1) * perLine - 0.08).toFixed(2));
            cues.push({ start: cStart, end: Math.max(cStart + 0.3, cEnd), text });
        });
        return {
            ...seg,
            lyric: segLines.join(" / "),
        };
    });
    return { segments: updated, cues };
}

/** 构造发给 AI 导演（WorkBuddy / Muse / Codex）的音乐驱动 MV 分镜规划提示词。 */
export function buildMusicDirectorPrompt(options: {
    premise: string;
    trackTitle: string;
    analysis: MusicAnalysisData;
    mode: MusicVideoMode;
    genreChoice: FilmGenreChoice;
    visualStyle: FilmVisualStyle;
    ratio: string;
    shotSeconds: number;
    characters: Array<{ name: string; desc?: string }>;
}): string {
    const { premise, trackTitle, analysis, mode, genreChoice, visualStyle, ratio, shotSeconds, characters } = options;
    const genre = detectFilmGenre(premise || trackTitle, genreChoice);
    const styleLine = cinemaStyleLine(genre, ratio, visualStyle);
    const styleMeta = visualStyleMeta(visualStyle);
    const segCount = analysis.segments.length;
    const roleNames = characters.map((c) => c.name.trim()).filter(Boolean);
    const hasLyrics = analysis.hasLyrics || analysis.segments.some((s) => s.lyric.trim().length > 0);

    const timelineTable = analysis.segments
        .map((seg, idx) => {
            const roleKey = allocateMvShotRole(seg.section, idx, mode);
            const roleSpec = SHOT_ROLE_SPEC[roleKey];
            const lyricNote = seg.lyric ? `｜歌词：「${seg.lyric}」` : "｜纯音乐卡点（无歌词）";
            return `第${idx + 1}段 [${seg.startSec.toFixed(1)}s-${seg.endSec.toFixed(1)}s，长${seg.durationSec.toFixed(1)}s]｜${seg.sectionLabel}（能量 ${Math.round(seg.energy * 100)}%，含 ${seg.beatCount} 拍）｜建议职能：${roleSpec.label}（${roleSpec.framing}）${lyricNote}`;
        })
        .join("\n");

    const modeDesc =
        mode === "story"
            ? `【MV 模式：剧情向 MV】主角：${roleNames.join("、") || "主角"}。整支 MV 必须围绕同一个连贯情感故事展开，人物服装造型前后严格统一，相邻镜头必须在景别、机位角度和动静上形成鲜明反差。`
            : `【MV 模式：氛围/卡点混剪】无需绑定固定主角剧情，每段聚焦极致电影质感空镜、光影剪影、自然/都市微观细节与强拍视觉冲击，确保同一美学世界观与色调统一。`;

    return [
        `你是一位院线级 MV 总导演，擅长「音乐优先（Music-First）」的节拍卡点与情绪视觉叙事（适配 Muse / Seedance 2.0 & 2.5 视频生成）。`,
        `请根据下方音乐分析总谱与画面主题，输出恰好 ${segCount} 段电影级 MV 分镜（每段底层生成素材约 ${shotSeconds} 秒，后期将严格按每段强拍时长裁切贴合原曲）。`,
        ``,
        `【曲目信息】曲名：${trackTitle || "未命名音乐"}｜速度：${analysis.bpm || 100} BPM｜分析模式：${hasLyrics ? "歌词叙事 + 节拍卡点" : "纯音乐节拍 + 能量情绪卡点"}`,
        `【视觉主题】${premise || `根据《${trackTitle || "这首音乐"}》的情绪与节奏打造的电影感视觉 MV`}`,
        `【统一画风】${styleMeta.badge}（${styleLine}）`,
        directionBrief("music", shotSeconds),
        modeDesc,
        ``,
        `【音乐时间轴与能量总谱（必须逐段严格对齐）】`,
        timelineTable,
        ``,
        `【MV 导演核心法则（严禁违背）】`,
        `1. 能量决定运镜与光影：前奏/尾奏克制慢推留白；主歌细腻铺垫；推进段加速蓄力；副歌用画面尺度或动作幅度的变化回应能量峰值，安静的歌曲可用静止留白。`,
        `2. 按时间轴安排视觉变化。若重复构图，用主体位置或动作结果显示时间推进；避免两镜连续重复同一动作。`,
        hasLyrics
            ? `3. 歌词意象转译：有歌词的段落必须把歌词中的核心情绪与意象转化为可见的物理动作、光影或隐喻画面（不要把歌词直接写成屏幕文字）。`
            : `3. 纯音乐卡点：动作加速、转身、光线明灭、尘雾飞散必须踩在音乐强拍上，节奏感鲜明。`,
        `4. 无声画冲突：最终成片使用原曲母版直出，因此视频分镜内绝对不要安排角色开口说长段台词（可保留情绪呼吸、微表情与纯视觉表演）。`,
        `5. 全程零血腥暴力，画面安全合规；不得出现任何文字、字幕、水印、UI。`,
        ``,
        `【输出格式】严格输出合法 JSON（不要 Markdown 代码块外多余文字）：`,
        `{`,
        `  "title": "4~10字MV片名",`,
        `  "style": "一句话视觉美学与色调契约",`,
        `  "hero": "主角外观/服装设定（混剪模式可填空字符串）",`,
        `  "rival": "对手/配角外观设定（无则填空字符串）",`,
        `  "shots": [`,
        `    {`,
        `      "title": "镜1·前奏入画（4~8字）",`,
        `      "prompt": "${ratio}电影感，第1段（${shotSeconds}秒）\\n【画风与光影】...\\n【时间轴分镜】0-2秒：... 2-4秒：... 4-${shotSeconds}秒：...\\n【卡点与运镜】...\\n【尾帧衔接】..."`,
        `    }`,
        `  ]`,
        `}`,
    ].join("\n");
}

/** 本地离线高质量 MV 分镜兜底（无需外部 API Key，直接基于音乐结构 + 节拍 + 歌词生成电影级分镜）。 */
export function buildMusicFallbackPlan(options: {
    premise: string;
    trackTitle: string;
    analysis: MusicAnalysisData;
    mode: MusicVideoMode;
    genreChoice: FilmGenreChoice;
    visualStyle: FilmVisualStyle;
    ratio: string;
    shotSeconds: number;
    characters: Array<{ name: string; desc?: string }>;
}): DirectorPlan {
    const { premise, trackTitle, analysis, mode, genreChoice, visualStyle, ratio, shotSeconds, characters } = options;
    const genre: FilmGenre = detectFilmGenre(premise || trackTitle, genreChoice);
    const styleLine = cinemaStyleLine(genre, ratio, visualStyle);
    const styleMeta = visualStyleMeta(visualStyle);
    const mainHero = characters[0]?.name?.trim() || "主角";
    const secondRole = characters[1]?.name?.trim() || "";
    const theme = (premise || trackTitle || "城市夜色与光影流动").trim();
    const t1 = Math.max(1, Math.round(shotSeconds * 0.34));
    const t2 = Math.max(t1 + 1, Math.round(shotSeconds * 0.68));

    const shots: DirectorShot[] = analysis.segments.map((seg, idx) => {
        const roleKey = allocateMvShotRole(seg.section, idx, mode);
        const spec = SHOT_ROLE_SPEC[roleKey];
        const energyPct = Math.round(seg.energy * 100);
        const bpmNote = analysis.bpm ? `${analysis.bpm} BPM` : "中速节拍";
        const lyricClause = seg.lyric ? `紧扣乐句意象「${seg.lyric}」，用可见动作与环境光影视觉化表达情绪；` : `纯音乐卡点段落（能量 ${energyPct}%，${seg.beatCount} 拍），以物理动作与光影明灭踩准强拍；`;

        const subjectAction =
            mode === "montage"
                ? seg.section === "chorus"
                    ? `围绕「${theme}」展开高能视觉爆点：光束穿透薄雾、粒子/雨滴/衣袂随重鼓点骤然加速掠过，画面张力瞬间拉满`
                    : seg.section === "intro" || seg.section === "outro"
                      ? `围绕「${theme}」展开诗意电影空镜：远景光影缓缓流动，微风拂过前景与水面反光，留出深邃情绪空间`
                      : `围绕「${theme}」切入精致细节与光影律动：前景虚化、材质反光与景深转换随节拍自然推进`
                : seg.section === "chorus"
                  ? `${mainHero}${secondRole ? `与${secondRole}` : ""}在「${theme}」中迎来情绪巅峰：迎光回眸/奔跑转身/衣袂扬起，逆光轮廓与空气微粒在重拍瞬间爆发`
                  : seg.section === "intro"
                    ? `在「${theme}」的宏大环境光影中，${mainHero}背影或侧影缓缓入画，情绪克制沉静，为整支 MV 建立视觉基调`
                    : seg.section === "outro"
                      ? `${mainHero}在「${theme}」余晖与渐暗光影中缓缓远去或静立回望，镜头轻缓拉远，留下绵长余韵`
                      : `${mainHero}${secondRole ? `与${secondRole}` : ""}在「${theme}」中推进剧情细节：手部微动作、眼神交错与步伐节奏紧密贴合乐句呼吸`;

        const prompt = [
            `${ratio} ${styleMeta.badge} MV，第${idx + 1}/${analysis.segments.length}段（${seg.sectionLabel} · ${seg.startSec.toFixed(1)}s~${seg.endSec.toFixed(1)}s · ${bpmNote}）`,
            `【画风与光影】${styleLine}；${spec.framing}。`,
            `【时间轴分镜】0-${t1}秒：${spec.contrast}，${subjectAction}。${t1}-${t2}秒：${lyricClause}${spec.camera}。${t2}-${shotSeconds}秒：动作与光影在段落尾拍自然落定，画面纯净无文字字幕水印。`,
            `【声音约束】纯视觉电影表演，不安排长段口语对白，留给主歌曲母版原音呈现。`,
            `【尾帧衔接】保持统一色调与光线方向，为下一段切镜预留干净动势出口。`,
        ].join("\n");

        return {
            title: `镜${idx + 1}·${seg.sectionLabel}`,
            prompt,
        };
    });

    return {
        title: (trackTitle || theme).slice(0, 12),
        style: styleLine,
        hero: mode === "story" ? characters[0]?.desc || `${mainHero}，符合「${theme}」氛围的电影级造型与服装` : "",
        rival: mode === "story" && secondRole ? characters[1]?.desc || `${secondRole}，与${mainHero}形成色调反差的电影级造型` : "",
        shots,
    };
}

/**
 * 计算 MV 成片拼接的节拍裁切参数：
 * - 每段视频严格按对应音乐分段的时长裁切（不超过素材本身时长），使切镜点精准落回音乐强拍
 * - 根据分段能量决定整体转场时长：高潮偏快切（0.18s fade），舒缓偏溶画（0.35s dissolve）
 * - 自动把歌词时间轴偏移到相对于 startOffsetSec（从 0 秒起算），用于烧录 MV 歌词字幕
 */
export function buildMusicStitchPlan(
    analysis: MusicAnalysisData,
    startOffsetSec: number,
    customCues?: MusicCue[],
): {
    segmentDurations: number[];
    transition: number;
    transitionStyle: "fade" | "dissolve";
    subtitleCues: MusicCue[];
} {
    const segmentDurations = analysis.segments.map((seg) => Number(Math.max(1.2, seg.durationSec).toFixed(2)));
    const avgEnergy = analysis.segments.reduce((s, seg) => s + seg.energy, 0) / Math.max(1, analysis.segments.length);
    const fastTempo = (analysis.bpm || 0) >= 112 || avgEnergy >= 0.62;
    const transition = fastTempo ? 0.18 : 0.32;
    const transitionStyle: "fade" | "dissolve" = fastTempo ? "fade" : "dissolve";

    const totalLen = segmentDurations.reduce((a, b) => a + b, 0);
    const sourceCues = customCues && customCues.length ? customCues : analysis.lyrics || [];
    const subtitleCues = sourceCues
        .map((cue) => ({
            start: Number((cue.start - startOffsetSec).toFixed(2)),
            end: Number((cue.end - startOffsetSec).toFixed(2)),
            text: cue.text.trim(),
        }))
        .filter((cue) => cue.text.length > 0 && cue.end > 0.15 && cue.start < totalLen - 0.1)
        .map((cue) => ({
            ...cue,
            start: Math.max(0, cue.start),
            end: Math.min(totalLen, cue.end),
        }));

    return { segmentDurations, transition, transitionStyle, subtitleCues };
}

export type RandomMvPreset = {
    label: string;
    premise: string;
    mvMode: MusicVideoMode;
    visualStyle: FilmVisualStyle;
    ratio: "16:9" | "9:16";
    bgmQuery: string;
};

export const RANDOM_MV_POOL: RandomMvPreset[] = [
    {
        label: "雨夜霓虹奔跑",
        premise: "暴雨夜霓虹闪烁的城市天桥与积水长街，主角迎风奔跑回眸，霓虹倒影与雨滴在重鼓点瞬间炸裂",
        mvMode: "montage",
        visualStyle: "cyberpunk",
        ratio: "16:9",
        bgmQuery: "cinematic electronic",
    },
    {
        label: "海边破晓治愈",
        premise: "黎明前的蔚蓝海岸与金色日出礁石，微风吹起发丝与白裙，海浪慢动作拍岸带来极致治愈重逢",
        mvMode: "montage",
        visualStyle: "realistic",
        ratio: "16:9",
        bgmQuery: "emotional piano",
    },
    {
        label: "雪原孤影慢镜",
        premise: "无垠极光雪原与孤寂木屋，一袭红衣在飘雪逆光中缓缓转身，冷暖光影交织出诗意电影空镜",
        mvMode: "montage",
        visualStyle: "realistic",
        ratio: "16:9",
        bgmQuery: "ambient strings",
    },
    {
        label: "古风烟雨竹林",
        premise: "雾雨江南古桥与青翠竹林，白衣剑客执伞掠过水面激起涟漪，落叶与墨韵光影随鼓点切换",
        mvMode: "story",
        visualStyle: "ink",
        ratio: "16:9",
        bgmQuery: "chinese traditional",
    },
    {
        label: "日漫夏日列车",
        premise: "蝉鸣盛夏的海边高架电车与湛蓝积雨云，阳光穿透车窗洒在少年少女侧脸，充满剧场版青春律动",
        mvMode: "story",
        visualStyle: "anime2d",
        ratio: "16:9",
        bgmQuery: "happy acoustic",
    },
];

/** 随机抽取一套听歌成片（AI MV）灵感全套（避免连续重复）。 */
export function pickRandomMvPreset(excludePremise?: string): RandomMvPreset {
    const pool = excludePremise ? RANDOM_MV_POOL.filter((item) => item.premise !== excludePremise) : RANDOM_MV_POOL;
    const list = pool.length ? pool : RANDOM_MV_POOL;
    return list[Math.floor(Math.random() * list.length)];
}


/**
 * 为 MV 的每一段生成单张干净的「首帧关键图」提示词（遵循 MusVideoPrompt 规范）：
 * - 只画单帧电影画面（严禁拼贴、分格、文字、水印）
 * - 自动匹配该段的镜头职能（空镜/全景/中景/细节特写/高潮动态/眼神特写）与统一画风
 */
export function buildMusicKeyframePrompt(options: {
    shot: DirectorShot;
    segment: MusicSegmentPlan;
    premise: string;
    genreChoice: FilmGenreChoice;
    visualStyle: FilmVisualStyle;
    ratio: string;
    mode: MusicVideoMode;
    heroNames: string[];
}): string {
    const { shot, segment, premise, genreChoice, visualStyle, ratio, mode, heroNames } = options;
    const genre = detectFilmGenre(premise || shot.title, genreChoice);
    const styleLine = cinemaStyleLine(genre, ratio, visualStyle);
    const roleKey = allocateMvShotRole(segment.section, segment.index, mode);
    const spec = SHOT_ROLE_SPEC[roleKey];
    // 从分镜提示词提取首拍核心画面（去掉时间轴标签和声音约束，聚焦开场定格画面）
    const cleaned = shot.prompt
        .replace(/【声音约束】[^\n]*/g, "")
        .replace(/【尾帧衔接】[^\n]*/g, "")
        .replace(/\n+/g, " ")
        .trim()
        .slice(0, 260);
    const roleLine = mode === "story" && heroNames.length > 0 ? `画面人物严格保持参考图中的「${heroNames.join("、")}」外貌与服装一致。` : "";
    return [
        `${ratio} 单帧电影剧照（MV 第${segment.index + 1}段开场首帧 · ${segment.sectionLabel}），严禁分格/拼贴/九宫格/任何文字字幕水印。`,
        `【画风与光学】${styleLine}；${spec.framing}。`,
        roleLine,
        `【开场画面】${cleaned || `${premise}，${spec.contrast}`}。`,
    ]
        .filter(Boolean)
        .join("\n");
}

