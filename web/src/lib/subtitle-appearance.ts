// Shared by preview and local libass renderer. Sizes refer to a 1080px short edge.
export const SUBTITLE_FONT_CHOICES = [
    { value: "auto", label: "自动匹配语言", family: "Microsoft YaHei", files: ["msyh.ttc", "msyhbd.ttc"] },
    { value: "yahei", label: "微软雅黑 · 现代", family: "Microsoft YaHei", files: ["msyh.ttc", "msyhbd.ttc"] },
    { value: "hei", label: "黑体 · 电影", family: "SimHei", files: ["simhei.ttf"] },
    { value: "song", label: "宋体 · 文艺", family: "SimSun", files: ["simsun.ttc", "simsunb.ttf"] },
    { value: "kai", label: "楷体 · 经典", family: "KaiTi", files: ["simkai.ttf"] },
    { value: "arial", label: "Arial · 国际", family: "Arial", files: ["arial.ttf", "arialbd.ttf"] },
    { value: "malgun", label: "Malgun Gothic · 韩文", family: "Malgun Gothic", files: ["malgun.ttf", "malgunbd.ttf"] },
    { value: "gothic", label: "Yu Gothic · 日文", family: "Yu Gothic", files: ["YuGothM.ttc", "YuGothB.ttc"] },
] as const;
export const SUBTITLE_PRESETS = {
    outline: { label: "经典白字描边", color: "#FFFFFF", bold: true, border: 0.065, shadow: true, box: false },
    bar: { label: "局部半透明底框", color: "#FFFFFF", bold: true, border: 0.09, shadow: false, box: true },
    punch: { label: "醒目粗描边", color: "#FFFFFF", bold: true, border: 0.10, shadow: true, box: false },
    yellow: { label: "醒目黄字", color: "#FFE23D", bold: true, border: 0.065, shadow: true, box: false },
    minimal: { label: "简洁细字", color: "#FFFFFF", bold: false, border: 0.035, shadow: false, box: false },
} as const;
export type SubtitleStyleKey = keyof typeof SUBTITLE_PRESETS;
export type SubtitleFontKey = typeof SUBTITLE_FONT_CHOICES[number]["value"];
export type SubtitleAppearance = { maxChars: number; secondaryMaxChars: number; fontSize: number; secondaryFontSize: number; font: SubtitleFontKey; secondaryFont: SubtitleFontKey; position: "bottom" | "middle" | "top"; margin: number; style: SubtitleStyleKey };
export const DEFAULT_SUBTITLE_APPEARANCE: SubtitleAppearance = { maxChars: 14, secondaryMaxChars: 32, fontSize: 42, secondaryFontSize: 32, font: "auto", secondaryFont: "auto", position: "bottom", margin: 2, style: "outline" };
export function normalizeSubtitleAppearance(value?: Partial<SubtitleAppearance>): SubtitleAppearance {
    const number = (input: unknown, fallback: number, min: number, max: number) => typeof input === "number" && Number.isFinite(input) ? Math.round(Math.min(max, Math.max(min, input))) : fallback;
    const font = (input: unknown): SubtitleFontKey => SUBTITLE_FONT_CHOICES.some(item => item.value === input) ? input as SubtitleFontKey : "auto";
    return {
        maxChars: number(value?.maxChars, 14, 6, 40), secondaryMaxChars: number(value?.secondaryMaxChars, 32, 8, 80),
        fontSize: number(value?.fontSize, 42, 18, 100), secondaryFontSize: number(value?.secondaryFontSize, 32, 16, 100),
        font: font(value?.font), secondaryFont: font(value?.secondaryFont),
        position: value?.position === "top" || value?.position === "middle" ? value.position : "bottom",
        margin: number(value?.margin, 2, 1, 25), style: value?.style && Object.hasOwn(SUBTITLE_PRESETS, value.style) ? value.style : "outline",
    };
}
export function subtitleFont(text: string, key: SubtitleFontKey = "auto"): { family: string; files: readonly string[] } {
    if (key !== "auto") return SUBTITLE_FONT_CHOICES.find(item => item.value === key) || SUBTITLE_FONT_CHOICES[0];
    if (/\p{Script=Hangul}/u.test(text)) return SUBTITLE_FONT_CHOICES[6];
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return SUBTITLE_FONT_CHOICES[7];
    if (/\p{Script=Han}/u.test(text)) return SUBTITLE_FONT_CHOICES[0];
    if (/[\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}]/u.test(text)) return {family:"Nirmala UI", files:["Nirmala.ttc"]};
    if (/\p{Script=Thai}/u.test(text)) return {family:"Tahoma", files:["tahoma.ttf", "tahomabd.ttf"]};
    return SUBTITLE_FONT_CHOICES[5];
}
/** Each line respects the selected character cap; prefer natural word/punctuation boundaries. */
export function wrapSubtitleLines(text: string, maxChars: number): string[] {
    const limit = Math.max(1, Math.floor(maxChars));
    let chars = Array.from(text.replace(/\s+/gu," ").trim());
    const lines: string[] = [];
    while (chars.length > limit) {
        const aim = Math.ceil(chars.length / Math.ceil(chars.length / limit));
        let cut = Math.min(limit, aim);
        for (let i = Math.min(limit, aim + 2); i >= Math.max(1, aim - 3); i--) {
            if (/\s|[，。！？、；：,.!?;:]/u.test(chars[i - 1])) { cut = i; break; }
        }
        if (cut < limit && /[，。！？、；：,.!?;:]/u.test(chars[cut])) cut++;
        const line = chars.splice(0, cut).join("").trim();
        if (line) lines.push(line);
        while(chars[0] === " ") chars.shift();
    }
    if (chars.length) lines.push(chars.join("").trim());
    return lines.filter(Boolean);
}
