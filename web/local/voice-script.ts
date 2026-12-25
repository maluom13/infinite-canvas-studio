/**
 * 「配全本」的稿子解析：把一段或多段文字拆成按顺序念的台词段，并给每个角色分一个音色。
 *
 * 支持的写法（逐行）：
 *   旁白：夜里下着雨。          → 角色「旁白」
 *   林小满（低声）：别出声。    → 角色「林小满」，括号里的当语气指令
 *   【陈队】你们在干什么？      → 角色「陈队」
 *   没有角色前缀的行            → 沿用「旁白」
 * 纯舞台说明（整行被括号包住，如「（雨声渐大）」）跳过，不念。
 */

export type ScriptSegment = { role: string; text: string; mood: string };

const NARRATOR = "旁白";
const ROLE_LINE = /^\s*([^\s：:（(【\[]{1,12})\s*(?:[（(]([^）)]{1,20})[）)])?\s*[：:]\s*(.+)$/;
const BRACKET_ROLE = /^\s*[【\[]([^】\]]{1,12})[】\]]\s*(?:[（(]([^）)]{1,20})[）)])?\s*(.+)$/;
const STAGE_ONLY = /^\s*[（(【\[][^）)】\]]*[）)】\]]\s*$/;

export function parseVoiceScript(raw: string): ScriptSegment[] {
    const segments: ScriptSegment[] = [];
    for (const line of String(raw || "").split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || STAGE_ONLY.test(trimmed)) continue;
        const match = ROLE_LINE.exec(trimmed) || BRACKET_ROLE.exec(trimmed);
        // 「http://...」「10:30」这类冒号不是角色：角色名里不允许数字开头和斜杠
        const role = match && !/^\d|\//.test(match[1]) ? match[1].trim() : "";
        const text = (role ? match![3] : trimmed).trim();
        const mood = role ? (match![2] || "").trim() : "";
        if (!text || STAGE_ONLY.test(text)) continue;
        segments.push({ role: role || NARRATOR, text, mood });
    }
    return segments;
}

/**
 * 按角色首次出场顺序分音色；用户在 voices 里指定的优先。
 * 旁白固定拿第一个音色，其余角色依次往后轮，轮完再从头。
 */
export function assignVoices(segments: ScriptSegment[], pool: string[], preset: Record<string, string> = {}) {
    const map: Record<string, string> = {};
    const usable = pool.filter(Boolean);
    let cursor = 0;
    const roles = [...new Set(segments.map((item) => item.role))];
    if (roles.includes(NARRATOR)) roles.sort((a, b) => (a === NARRATOR ? -1 : b === NARRATOR ? 1 : 0));
    for (const role of roles) {
        if (preset[role]) {
            map[role] = preset[role];
            continue;
        }
        map[role] = usable.length ? usable[cursor % usable.length] : "";
        cursor += 1;
    }
    return map;
}

/**
 * 语气括号转成 CosyVoice2 的 instruct 指令；没写就不给。
 *
 * 必须是「You are a helpful assistant. 用XX的语气说。<|endofprompt|>」这个形式：
 * CosyVoice2 会把 instruct 和正文拼成一条文本序列喂给 LLM，只有 <|endofprompt|>
 * 能划出「指令结束」的界线。少了它模型会把这句指令当台词一起念出来。
 */
export const END_OF_PROMPT = "<|endofprompt|>";

/**
 * 配音表现预设。它不是把形容词堆给模型，而是把导演要求拆成可执行的
 * 语速、停顿、重音和句尾处理，避免每句都像同一个播音腔。
 */
export type VoicePerformanceStyle = "cinematic" | "documentary" | "warm" | "suspense" | "upbeat" | "dialogue";

const VOICE_STYLE_INSTRUCTIONS: Record<VoicePerformanceStyle, string> = {
    cinematic: "电影旁白，沉稳克制，句间留出呼吸，重要词轻重分明，句尾自然收住，不要广告播音腔",
    documentary: "纪录片旁白，清晰自然，信息准确，语速稳定，少夸张，句尾干净",
    warm: "温柔叙事，亲近自然，带一点微笑感但不过度甜腻，停顿像真人说话",
    suspense: "悬疑低语，压低音量，停顿明显，情绪克制，关键字轻微加重",
    upbeat: "轻快口播，清楚有活力，节奏紧凑但不抢拍，避免过度兴奋",
    dialogue: "自然对白，像真人当面说话，有呼吸和轻微停顿，避免播音腔",
};

export function voiceStyleInstruction(style?: string) {
    const key = String(style || "cinematic").trim().toLowerCase() as VoicePerformanceStyle;
    return VOICE_STYLE_INSTRUCTIONS[key] || VOICE_STYLE_INSTRUCTIONS.cinematic;
}

export function moodInstruction(mood: string, style?: string) {
    const moodText = String(mood || "").trim();
    // 保留旧调用方的精确输出，避免已有脚本和缓存失效。新的配音链路会显式传入 style。
    if (!style) return moodText ? `You are a helpful assistant. 用${moodText}的语气说。${END_OF_PROMPT}` : "";
    const styleText = voiceStyleInstruction(style);
    const moodPart = moodText ? `当前情绪为「${moodText}」，` : "";
    // 即使台词没有写括号，也给本地真人音色一个统一的表演方向。
    return `You are a helpful assistant. ${moodPart}${styleText}。${END_OF_PROMPT}`;
}

/**
 * Edge 版语气：它没有 instruct 能力（不能理解「用低沉的语气」），
 * 只有 rate / pitch / volume 三个旋钮。把语气词映射成这三个量的偏移，
 * 至少让声音有起伏、别一路平着念成机械音。
 *
 * 返回的是「相对量」：rate 是百分比字符串，pitch / volume 是 Hz / 百分比字符串。
 * 认不出的语气词给一点中性微调（略微放慢 + 略降音高），比完全不动更有人味。
 */
export type EdgeTone = { rate: string; pitch: string; volume: string };

const EDGE_TONE_RULES: Array<{ test: RegExp; rate: number; pitch: number; volume: number }> = [
    // 低沉 / 压抑：音高下压，速度略慢
    { test: /低沉|压抑|沉郁|阴郁|低语|轻声|耳语|小声/, rate: -8, pitch: -4, volume: -3 },
    // 温柔 / 柔和：放慢一点、音高微降
    { test: /温柔|柔和|轻柔|温暖|亲切|微笑|轻快/, rate: -6, pitch: 2, volume: 0 },
    // 沉缓 / 缓慢：主要靠速度
    { test: /沉缓|缓慢|从容|舒缓|平静|冷静|淡然/, rate: -12, pitch: -1, volume: 0 },
    // 克制 / 冷硬：稍微收紧
    { test: /克制|冷硬|冷静带刃|冷淡|淡漠|理性/, rate: -4, pitch: -2, volume: -2 },
    // 坚定 / 坚决：提速一点、音高微降，显得有底气
    { test: /坚定|坚决|果断|有力|沉稳|低沉有力/, rate: 4, pitch: -3, volume: 2 },
    // 激昂 / 爆发：升调提速
    { test: /激昂|激动|愤怒|紧张|急促|高昂|强烈|激烈/, rate: 12, pitch: 5, volume: 3 },
    // 轻蔑 / 冷笑
    { test: /轻蔑|冷笑|嘲讽|不屑|讥讽/, rate: 2, pitch: 3, volume: 0 },
    // 震撼 / 颤抖
    { test: /震撼|颤抖|发抖|惊恐|惊恐不安/, rate: 6, pitch: 4, volume: -2 },
];

export function edgeMoodTone(mood: string): EdgeTone {
    const text = String(mood || "").trim();
    const sign = (value: number) => `${value >= 0 ? "+" : ""}${value}`;
    const rule = text ? EDGE_TONE_RULES.find((item) => item.test.test(text)) : undefined;
    // 认不出但确实写了语气：给中性微调，别让人白白写括号
    const rate = rule ? rule.rate : text ? -5 : 0;
    const pitch = rule ? rule.pitch : text ? -1 : 0;
    const volume = rule ? rule.volume : 0;
    return { rate: `${sign(rate)}%`, pitch: `${sign(pitch)}Hz`, volume: `${sign(volume)}%` };
}

/** Edge 没有 instruct，用预设词给它一个轻微的节奏偏移。 */
export function edgeStyleTone(style?: string): EdgeTone {
    const text = String(style || "").trim();
    if (/悬疑|低语/.test(text)) return { rate: "-8%", pitch: "-3Hz", volume: "-2%" };
    if (/纪录片/.test(text)) return { rate: "-3%", pitch: "-1Hz", volume: "+1%" };
    if (/温柔|暖/.test(text)) return { rate: "-5%", pitch: "+1Hz", volume: "0%" };
    if (/轻快|口播/.test(text)) return { rate: "+4%", pitch: "+1Hz", volume: "+1%" };
    if (/对白/.test(text)) return { rate: "-2%", pitch: "0Hz", volume: "0%" };
    return { rate: "-4%", pitch: "-1Hz", volume: "0%" };
}

export type TimelineCue = { start: number; end: number; role: string; text: string };

const TIMELINE_LINE = /^\s*\[(\d+(?:\.\d+)?)\s*[–\-~]\s*(\d+(?:\.\d+)?)\]\s*(.+)$/;

/**
 * 解析「配全本」生成的「配音时间轴」文本节点：
 *   [0.00–1.73] 旁白：夜里下着雨。
 * 返回逐句起止时间与去掉时间戳/角色前缀后的纯字幕文本。
 */
export function parseTimelineSheet(raw: string): TimelineCue[] {
    const cues: TimelineCue[] = [];
    for (const line of String(raw || "").split(/\r?\n/)) {
        const match = TIMELINE_LINE.exec(line.trim());
        if (!match) continue;
        const start = Number(match[1]);
        const end = Number(match[2]);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
        const body = match[3].trim();
        const roleMatch = ROLE_LINE.exec(body);
        const role = roleMatch && !/^\d|\//.test(roleMatch[1]) ? roleMatch[1].trim() : "";
        const text = (role ? roleMatch![3] : body).trim();
        if (!text) continue;
        cues.push({ start, end, role, text });
    }
    return cues;
}
