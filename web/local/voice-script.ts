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

/** 语气括号转成 CosyVoice 的 instruct 指令；没写就不给。 */
export function moodInstruction(mood: string) {
    return mood ? `用${mood}的语气说这句话` : "";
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
