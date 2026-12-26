// Emits Advanced SubStation Alpha, rendered by existing FFmpeg/libass (https://github.com/libass/libass).
// Reference style controls: https://github.com/SubtitleEdit/subtitleedit/blob/main/docs/features/assa-styles.md
import { normalizeSubtitleAppearance, SUBTITLE_PRESETS, subtitleFont, wrapSubtitleLines, type SubtitleAppearance } from "../src/lib/subtitle-appearance";
import { fitSubtitleLineSize, type Cue } from "./subtitle-text";

const stamp = (seconds: number) => {
    const cs = Math.max(0, Math.round(seconds * 100));
    const p = (n: number) => String(n).padStart(2,"0");
    return `${Math.floor(cs/360000)}:${p(Math.floor(cs/6000)%60)}:${p(Math.floor(cs/100)%60)}.${p(cs%100)}`;
};
// ASS override delimiters must remain literal user dialogue, not directives.
const safeText = (text: string) => text.replace(/\\/g,"＼").replace(/\{/g,"｛").replace(/\}/g,"｝").replace(/[\r\n]/g," ");
const assColor = (color: string) => `&H00${color.slice(5,7)}${color.slice(3,5)}${color.slice(1,3)}`;
export function buildSubtitleAss(cues: Cue[], width: number, height: number, raw: Partial<SubtitleAppearance> = {}) {
    const appearance = normalizeSubtitleAppearance(raw);
    const preset = SUBTITLE_PRESETS[appearance.style];
    const scale = Math.min(width,height)/1080;
    const margin = Math.round(height * appearance.margin / 100);
    const files = new Set<string>();
    const events: string[] = [];
    const rowsByCue: { text: string; size: number; y: number; family: string }[][] = [];
    for (const cue of cues) {
        const primary = wrapSubtitleLines(cue.text, appearance.maxChars);
        const secondary = cue.secondaryText ? wrapSubtitleLines(cue.secondaryText, appearance.secondaryMaxChars) : [];
        const groupSize = (lines: string[], preferred: number) => Math.min(Math.round(preferred*scale), ...lines.map(line=>fitSubtitleLineSize(line,width,Math.round(preferred*scale))));
        let mainSize = Math.max(12,groupSize(primary,appearance.fontSize));
        let secondSize = secondary.length ? Math.max(12,groupSize(secondary,appearance.secondaryFontSize)) : 0;
        const layout = () => {
            const mainPitch = mainSize*1.18, secondPitch=secondSize*1.18, gap=secondary.length?mainSize*0.15:0;
            return {mainPitch,secondPitch,gap,total:primary.length*mainPitch+secondary.length*secondPitch+gap};
        };
        let dims=layout();
        const maxHeight = Math.max(1,height-2*margin);
        if(dims.total>maxHeight){ const factor=maxHeight/dims.total; mainSize=Math.max(8,Math.floor(mainSize*factor)); secondSize=secondSize?Math.max(8,Math.floor(secondSize*factor)):0; dims=layout(); }
        const bottom = appearance.position === "top" ? margin+dims.total : appearance.position === "middle" ? (height+dims.total)/2 : height-margin;
        let y = bottom-dims.total;
        const rows: { text: string; size: number; y: number; family: string }[] = [];
        const emit = (text:string,size:number,pitch:number,fontKey:SubtitleAppearance["font"]) => {
            y += pitch;
            const font=subtitleFont(text,fontKey); font.files.forEach(file=>files.add(file));
            const border=Math.max(1,Math.round(size*preset.border));
            const shadow=preset.shadow?Math.max(1,Math.round(size*0.035)):0;
            const anchor=Math.round(y);
            const override=`{\\an2\\pos(${Math.round(width/2)},${anchor})\\fn${font.family}\\fs${size}\\bord${border}\\shad${shadow}}`;
            events.push(`Dialogue: 0,${stamp(cue.start)},${stamp(cue.end)},Default,,0,0,0,,${override}${safeText(text)}`);
            rows.push({text,size,y:anchor,family:font.family});
        };
        primary.forEach(text=>emit(text,mainSize,dims.mainPitch,appearance.font));
        y+=dims.gap;
        secondary.forEach(text=>emit(text,secondSize,dims.secondPitch,appearance.secondaryFont));
        rowsByCue.push(rows);
    }
    const style=`Style: Default,Microsoft YaHei,${appearance.fontSize},${assColor(preset.color)},&H00FFFFFF,${preset.box?"&H66000000":"&H00000000"},&H80000000,${preset.bold?-1:0},0,0,0,100,100,0,0,${preset.box?3:1},2,0,2,0,0,0,1`;
    const ass=["[Script Info]","ScriptType: v4.00+",`PlayResX: ${width}`,`PlayResY: ${height}`,"WrapStyle: 2","ScaledBorderAndShadow: yes","Collisions: Normal","","[V4+ Styles]","Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",style,"","[Events]","Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",...events,""] .join("\n");
    return {ass, fontFiles:[...files], rowsByCue};
}
