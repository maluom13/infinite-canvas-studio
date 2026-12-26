/** 字幕文本处理：解析 SRT、切句、折行、清洗。纯函数，方便单测。 */

export type Cue = { start: number; end: number; text: string };

const toSeconds = (stamp: string) => {
    const [h, m, rest] = stamp.split(":");
    const seconds = Number(rest.replace(",", "."));
    return Number(h) * 3600 + Number(m) * 60 + seconds;
};

/** 只保留字体一定有字形的字符：ASCII 可见字符、CJK 汉字、CJK 标点、全角符号。 */
export function sanitizeText(text: string): string {
    return text
        .replace(/[\uFFFD\u200B-\u200F\u2028\u2029\uFEFF]/g, "")
        .replace(/[^\u0020-\u007E\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF\u2010-\u201F\u00B7]/g, "");
}

/** 解析我们自己的 SRT（格式固定）。 */
export function parseSrt(text: string): Cue[] {
    const cues: Cue[] = [];
    for (const block of text.split(/\r?\n\r?\n/)) {
        const lines = block.split(/\r?\n/).filter(Boolean);
        if (lines.length < 2) continue;
        const timeLine = lines.find((line) => line.includes("-->"));
        if (!timeLine) continue;
        const [from, to] = timeLine.split("-->").map((item) => item.trim());
        const body = sanitizeText(lines.slice(lines.indexOf(timeLine) + 1).join(" ").trim());
        if (!body) continue;
        cues.push({ start: toSeconds(from), end: toSeconds(to), text: body });
    }
    return cues;
}

/** 按字数折行：先均分，再尽量落在标点上，避免出现"最后一行只剩一个字" */
export function wrapText(text: string, maxChars: number): string[] {
    const clean = text.replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, "").replace(/\s+/g, " ").trim();
    if (clean.length <= maxChars) return [clean];
    const lines = Math.ceil(clean.length / maxChars);
    const per = Math.ceil(clean.length / lines);
    const result: string[] = [];
    let rest = clean;
    while (rest.length > per) {
        const window = rest.slice(0, per + 2);
        const cut = Math.max(window.lastIndexOf("，"), window.lastIndexOf("。"), window.lastIndexOf("、"), window.lastIndexOf("？"), window.lastIndexOf("！"), window.lastIndexOf(" "));
        const at = cut > per - 3 ? cut + 1 : per;
        result.push(rest.slice(0, at));
        rest = rest.slice(at);
    }
    if (rest) result.push(rest);
    return result;
}

/**
 * 把一句拆成更短的"分段"：短视频字幕是一小段一小段冒出来的，不能整句杵 20 秒。
 * 先按标点切，再按字数均分；时间按字数比例分配，段间留 60ms。
 */
export function splitCue(cue: Cue, maxChars: number): Cue[] {
    const parts = cue.text.split(/(?<=[，。？！、；：,?!;:])/).map((item) => item.trim()).filter(Boolean);
    const pieces = parts.length > 1 ? parts : [cue.text];
    const out: Cue[] = [];
    let cursor = cue.start;
    const total = cue.text.length || 1;
    const span = Math.max(0, cue.end - cue.start);
    for (const piece of pieces) {
        const share = (piece.length / total) * span;
        out.push({ start: cursor, end: Math.min(cue.end, cursor + share), text: piece });
        cursor += share;
    }
    return out
        .flatMap((segment) => {
            if (segment.text.length <= maxChars) return [segment];
            const lines = wrapText(segment.text, maxChars);
            const duration = segment.end - segment.start;
            return lines.map((line, index) => ({
                start: segment.start + (duration * index) / lines.length,
                end: segment.start + (duration * (index + 1)) / lines.length,
                text: line,
            }));
        })
        .map((segment) => ({ ...segment, end: segment.end - segment.start >= 0.4 ? Math.min(cue.end, segment.end - 0.06) : Math.min(cue.end, segment.end) }))
        .filter((segment) => segment.end > segment.start);
}
