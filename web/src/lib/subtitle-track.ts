import { paceTranslatedCue } from "../../local/subtitle-text";
import { normalizeSubtitleAppearance, type SubtitleAppearance } from "./subtitle-appearance";

export type EditableSubtitleCue = { start: number; end: number; text: string; secondaryText?: string };
export type EditableSubtitleTrack = {
    source: { nodeId: string; storageKey: string; width?: number; height?: number; durationMs?: number };
    cues: EditableSubtitleCue[];
    appearance: SubtitleAppearance;
    ratio: "keep" | "9:16" | "1:1" | "16:9";
    targetLanguage: string;
    secondaryLanguage?: string;
};
export type SubtitleTextEdit = { index: number; text?: string; secondaryText?: string; remove?: boolean };
const clean = (value: string) => value.replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g,"").replace(/\s+/g," ").trim();
// The saved track contains the actual short timed segments to be rendered, not raw ASR guesses.
export function prepareEditableSubtitleCues(cues: EditableSubtitleCue[], pace: "short" | "whole", appearance: SubtitleAppearance): EditableSubtitleCue[] {
    const result = cues.map(({start,end,text,secondaryText})=>({start,end,text:clean(text),...(secondaryText?.trim()?{secondaryText:clean(secondaryText)}:{})}));
    return validateEditableSubtitleCues(pace === "short" ? result.flatMap(cue=>cue.secondaryText ? [cue] : paceTranslatedCue(cue,appearance.maxChars)) : result);
}
export function validateEditableSubtitleCues(cues: EditableSubtitleCue[]): EditableSubtitleCue[] {
    if (!Array.isArray(cues) || !cues.length) throw new Error("至少需要保留一条字幕");
    return cues.map((cue,i)=>{
        if (!cue || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start<0 || cue.end<=cue.start || typeof cue.text!=="string" || !cue.text.trim()) throw new Error(`第 ${i+1} 条字幕文字或时间无效`);
        const text=cue.text.trim(), secondary=cue.secondaryText?.trim();
        return {start:cue.start,end:cue.end,text,...(secondary?{secondaryText:secondary}:{})};
    });
}
export function applySubtitleTextEdits(cues: EditableSubtitleCue[], edits: SubtitleTextEdit[]): EditableSubtitleCue[] {
    const changes = new Map<number,SubtitleTextEdit>();
    for(const edit of edits){
        if(!Number.isInteger(edit.index)||edit.index<0||edit.index>=cues.length||changes.has(edit.index)) throw new Error("字幕编号不存在或重复");
        if(edit.text!==undefined&&typeof edit.text!=="string"||edit.secondaryText!==undefined&&typeof edit.secondaryText!=="string")throw new Error("字幕文字必须为文本");
        changes.set(edit.index,edit);
    }
    return validateEditableSubtitleCues(cues.flatMap((cue,index)=>{
        const edit=changes.get(index); if(edit?.remove)return [];
        return [{...cue,...(edit?.text!==undefined?{text:edit.text}:{}),...(edit?.secondaryText!==undefined?{secondaryText:edit.secondaryText}:{})}];
    }));
}
export function subtitleTimeLabel(seconds:number){
    const ms=Math.max(0,Math.round(seconds*1000));const p=(n:number,w=2)=>String(n).padStart(w,"0");
    return `${p(Math.floor(ms/3600000))}:${p(Math.floor(ms/60000)%60)}}:${p(Math.floor(ms/1000)%60)}.${p(ms%1000,3)}`;
}
export async function renderEditableSubtitleTrack(video: Blob, track: EditableSubtitleTrack): Promise<{output: Blob; width:number; height:number}> {
    const appearance=normalizeSubtitleAppearance(track.appearance);
    const form = new FormData();
    form.append("cues", JSON.stringify(validateEditableSubtitleCues(track.cues)));
    form.append("video", new File([video],"in.mp4",{type:video.type||"video/mp4"}));
    form.append("maxChars",String(appearance.maxChars));form.append("appearance",JSON.stringify(appearance));
    form.append("ratio",track.ratio);form.append("style",appearance.style);
    // Timings were split before saving. Never segment the corrected text again or run speech recognition/translation.
    form.append("pace","whole");
    const response=await fetch("/local-subtitle",{method:"POST",body:form});
    if(!response.ok){const detail=await response.json().catch(()=>({error:""}));throw new Error(detail.error||`字幕重新烧录失败（HTTP ${response.status}）`);}
    const output=await response.blob();if(!output.size)throw new Error("字幕成片为空");
    return {output,width:Number(response.headers.get("X-Video-Width"))||track.source.width||720,height:Number(response.headers.get("X-Video-Height"))||track.source.height||1280};
}
