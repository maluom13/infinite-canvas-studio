/** 字幕文本处理：解析 SRT、切句、折行、清洗。纯函数，方便单测。 */

export type Cue = { start: number; end: number; text: string; secondaryText?: string };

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

/** 精简节奏字幕：按自然短语均衡分成可读的短句，保留整条原始起止时间。
 * 不是逐字识别时间戳；按译文长度近似分配每个短语的停留时间。
 * 太短的对白不硬拆，必要时仍由 wrapText 换行，避免一闪而过。
 */
export function paceTranslatedCue(cue: Cue, maxChars = 14): Cue[] {
    const text = cue.text.replace(/\s+/g, " ").trim();
    const span = cue.end - cue.start;
    const length = (value: string) => Array.from(value.trim()).length;
    if (!text || span <= 0) return [];
    const size = length(text);
    const minSeconds = 0.68;
    const target = Math.max(6, maxChars - 2);
    const count = Math.max(1, Math.min(Math.ceil(size / target), Math.floor(span / minSeconds)));
    if (size <= maxChars || count === 1) return [{ ...cue, text }];

    // Intl.Segmenter 能保留汉语词语、外语单词及标点，避免按字硬切成“哥，”之类碎片。
    const tokens = typeof Intl.Segmenter === "function"
        ? Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment(text), (item) => item.segment)
        : Array.from(text);
    const chunks: string[] = [];
    let from = 0;
    for (let beat = 0; beat < count - 1; beat++) {
        const remain = count - beat;
        const optimum = length(tokens.slice(from).join("")) / remain;
        const minimum = Math.max(3, Math.min(5, Math.floor(optimum * 0.55)));
        let best = -1;
        let bestScore = Infinity;
        for (let cut = from + 1; cut < tokens.length; cut++) {
            const left = tokens.slice(from, cut).join("").trim();
            const right = tokens.slice(cut).join("").trim();
            const n = length(left);
            if (n < minimum || length(right) < minimum * (remain - 1)) continue;
            // 不能把标点孤立到下一条；优先自然停顿，同时限制过长与过短的片段。
            if (/^[，。！？、；：,.!?;:]/u.test(right)) continue;
            const punctuation = /[，。！？、；：,.!?;:]$/u.test(left);
            const score = Math.abs(n - optimum) + Math.max(0, n - maxChars) * 2 - (punctuation ? 2.5 : 0);
            if (score < bestScore) { bestScore = score; best = cut; }
            if (n > optimum + maxChars) break;
        }
        if (best < 0) break;
        chunks.push(tokens.slice(from, best).join("").trim());
        from = best;
    }
    chunks.push(tokens.slice(from).join("").trim());
    if (chunks.length <= 1) return [{ ...cue, text }];
    const weights = chunks.map((part) => Math.max(1, length(part.replace(/[\p{P}\s]/gu, ""))));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const minimum = Math.min(minSeconds, span / chunks.length);
    const remaining = span - minimum * chunks.length;
    let cursor = cue.start;
    return chunks.map((part, i) => {
        const boundary = i === chunks.length - 1 ? cue.end : Math.min(cue.end, cursor + minimum + remaining * weights[i] / total);
        const result = { start: cursor, end: i === chunks.length - 1 ? boundary : Math.max(cursor, boundary - 0.001), text: part };
        cursor = boundary;
        return result;
    });
}

/** 近似字体宽度：双语两行分别按中文宽字、拉丁字母和空格的宽度缩放，避免英文/韩语被挤出画面。 */
export function subtitleWidthUnits(text: string) {
    return Array.from(text).reduce((sum, char) => sum + (/\s/u.test(char) ? 0.34 : /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\uFF00-\uFFEF]/u.test(char) ? 1.05 : /[\p{Script=Latin}\p{P}\d]/u.test(char) ? 0.62 : 0.82), 0);
}
export function fitSubtitleLineSize(text: string, width: number, preferredSize: number) {
    return Math.max(12, Math.min(preferredSize, Math.floor(width * 0.82 / Math.max(1, subtitleWidthUnits(text)))));
}
