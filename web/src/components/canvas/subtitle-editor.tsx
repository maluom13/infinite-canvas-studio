import { useEffect, useRef, useState, type CSSProperties } from "react";
import { App, Button, Checkbox, Input, Modal } from "antd";
import { resolveMediaUrl } from "@/services/file-storage";
import { subtitleTimeLabel, validateEditableSubtitleCues, type EditableSubtitleCue, type EditableSubtitleTrack } from "@/lib/subtitle-track";
import { SUBTITLE_PRESETS, subtitleFont, wrapSubtitleLines } from "@/lib/subtitle-appearance";

export function SubtitleEditor({track,title,onCancel,onSave}: {track:EditableSubtitleTrack; title:string; onCancel:()=>void; onSave:(cues:EditableSubtitleCue[],copy:boolean)=>Promise<boolean>}) {
    const {message}=App.useApp();
    const [cues,setCues]=useState(()=>track.cues.map(cue=>({...cue})));
    const [time,setTime]=useState(track.cues[0]?.start||0);
    const [source,setSource]=useState("");const [sourceChecked,setSourceChecked]=useState(false);
    const [copy,setCopy]=useState(false);const [saving,setSaving]=useState(false);
    const videoRef=useRef<HTMLVideoElement>(null);
    useEffect(()=>{let live=true;void resolveMediaUrl(track.source.storageKey).then(url=>{if(live){setSource(url);setSourceChecked(true);}}).catch(()=>{if(live)setSourceChecked(true);});return()=>{live=false;};},[track.source.storageKey]);
    const jump=(cue:EditableSubtitleCue)=>{setTime(cue.start+0.01);if(videoRef.current){videoRef.current.pause();videoRef.current.currentTime=cue.start+0.01;}};
    const update=(i:number,field:"text"|"secondaryText",value:string)=>setCues(prev=>prev.map((cue,index)=>index===i?{...cue,[field]:value}:cue));
    const active=cues.find(c=>time>=c.start&&time<c.end);const appearance=track.appearance;const preset=SUBTITLE_PRESETS[appearance.style];
    const position:CSSProperties=appearance.position==="middle"?{top:"50%",transform:"translateY(-50%)"}:appearance.position==="top"?{top:`${appearance.margin}%`}:{bottom:`${appearance.margin}%`};
    const ratio=track.ratio==="9:16"?9/16:track.ratio==="1:1"?1:track.ratio==="16:9"?16/9:(track.source.width||1920)/(track.source.height||1080);
    const bilingual=Boolean(track.secondaryLanguage)||track.cues.some(c=>c.secondaryText);
    const line=(text:string,secondary:boolean,key:string)=>{const size=secondary?appearance.secondaryFontSize:appearance.fontSize;return <div key={key} style={{fontFamily:`"${subtitleFont(text,secondary?appearance.secondaryFont:appearance.font).family}",sans-serif`,fontSize:`${size/1080*100}cqmin`,lineHeight:1.18,fontWeight:preset.bold?700:400,color:preset.color,whiteSpace:"nowrap"}}><span style={preset.box?{backgroundColor:"#0009",padding:".04em .12em"}:{WebkitTextStroke:`${Math.max(1,size*preset.border)/1080*100}cqmin #000`,paintOrder:"stroke fill",textShadow:preset.shadow?"1px 1px 2px #0008":"none"}}>{text}</span></div>;};
    const submit=async()=>{let validated:EditableSubtitleCue[];try{validated=validateEditableSubtitleCues(cues);}catch(error){message.warning((error as Error).message);return;}setSaving(true);try{if(await onSave(validated,copy))onCancel();}finally{setSaving(false);}};
    return <Modal open centered width={1050} title={`编辑字幕 · ${title}`} onCancel={()=>{if(!saving)onCancel();}} closable={!saving} maskClosable={!saving} keyboard={!saving} footer={null} styles={{body:{maxHeight:"75vh",overflowY:"auto"}}}>
        <p className="mb-3 text-xs opacity-65">点击任一字幕可定位原视频，修改错字、中文或第二语言，保持时间轴不变。保存后从无字幕的原片重新压制，不调用识别或翻译模型。</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <section className="min-w-0">
                <div className="relative overflow-hidden rounded bg-black" style={{width:ratio<1?"62%":"100%",margin:"0 auto",aspectRatio:ratio,containerType:"size"}}>
                    {source&&<video ref={videoRef} src={source} playsInline controls preload="metadata" onLoadedMetadata={()=>{if(videoRef.current)videoRef.current.currentTime=time;}} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} className="absolute inset-0 size-full object-cover"/>}
                    {active&&<div className="pointer-events-none absolute left-0 right-0 flex flex-col items-center text-center" style={position}>{wrapSubtitleLines(active.text,appearance.maxChars).map((text,i)=>line(text,false,`p${i}`))}{active.secondaryText&&wrapSubtitleLines(active.secondaryText,appearance.secondaryMaxChars).map((text,i)=>line(text,true,`s${i}`))}</div>}
                </div>
                <div className="mt-2 text-xs opacity-65">{sourceChecked&&!source?"原片已不可用，需要从原片重新生成一次字幕。":`当前时间 ${subtitleTimeLabel(time)} · 字幕预览`}</div>
                <div className="mt-3 flex flex-wrap gap-2"><Button size="small" disabled={saving} onClick={()=>setCues(track.cues.map(c=>({...c})))}>恢复本次修改</Button><Checkbox disabled={saving} checked={copy} onChange={e=>setCopy(e.target.checked)}>另存为新视频（保留当前成片）</Checkbox></div>
            </section>
            <section className="max-h-[55vh] overflow-y-auto space-y-2 pr-1">
                {cues.map((cue,i)=><div key={`${cue.start}-${cue.end}-${i}`} className={`rounded border border-current/15 p-2 ${active===cue?"ring-1 ring-blue-400":""}`}>
                    <div className="mb-1 flex items-center justify-between gap-2 text-xs"><button type="button" onClick={()=>jump(cue)} className="text-blue-500 hover:underline">{i+1}. {subtitleTimeLabel(cue.start)} – {subtitleTimeLabel(cue.end)}</button><Button size="small" type="text" danger disabled={saving||cues.length<=1} onClick={()=>setCues(prev=>prev.filter((_,index)=>index!==i))}>移除此条</Button></div>
                    <Input.TextArea aria-label={`字幕 ${i+1} 主字幕`} disabled={saving} autoSize={{minRows:1,maxRows:4}} value={cue.text} onFocus={()=>jump(cue)} onChange={e=>update(i,"text",e.target.value)} placeholder="输入主字幕文字"/>
                    {bilingual&&<Input.TextArea aria-label={`字幕 ${i+1} 第二语言`} className="mt-1" disabled={saving} autoSize={{minRows:1,maxRows:4}} value={cue.secondaryText||""} onFocus={()=>jump(cue)} onChange={e=>update(i,"secondaryText",e.target.value)} placeholder="输入第二语言文字（可留空）"/>}
                </div>)}
            </section>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3"><span className="text-xs opacity-60">共 {cues.length} 条 · {copy?"生成新节点":"更新当前字幕视频，原片不变"}</span><div className="flex gap-2"><Button disabled={saving} onClick={onCancel}>取消</Button><Button type="primary" loading={saving} disabled={!source||!cues.length||cues.some(c=>!c.text.trim())} onClick={()=>void submit()}>{copy?"另存新视频":"保存并重新烧录"}</Button></div></div>
    </Modal>;
}
