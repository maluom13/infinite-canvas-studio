import { InputNumber, Radio, Select } from "antd";
import type { CSSProperties } from "react";
import { DEFAULT_SUBTITLE_APPEARANCE, normalizeSubtitleAppearance, SUBTITLE_FONT_CHOICES, SUBTITLE_PRESETS, subtitleFont, wrapSubtitleLines, type SubtitleAppearance, type SubtitleStyleKey } from "@/lib/subtitle-appearance";

const SAMPLE = "每一句对白，都能清楚地显示在画面上。";
const examples: Record<string,string> = {"韩语":"자막을 화면 아래에 표시합니다.", "日语":"字幕を画面の下に表示します。", "法语":"Les sous-titres apparaissent ici.", "英语":"Every line is clear and easy to read.", "source":"Original language appears here."};
export function SubtitleAppearancePanel({value,onChange,bilingual,secondaryLanguage,videoUrl,ratio}: {value:SubtitleAppearance; onChange:(value:SubtitleAppearance)=>void; bilingual:boolean; secondaryLanguage:string; videoUrl?:string; ratio:number}) {
    const update = (patch:Partial<SubtitleAppearance>)=>onChange(normalizeSubtitleAppearance({...value,...patch}));
    const preset=SUBTITLE_PRESETS[value.style];
    const second=examples[secondaryLanguage] || "Second language appears here.";
    const position:CSSProperties = value.position === "middle" ? {top:"50%",transform:"translateY(-50%)"} : value.position === "top" ? {top:`${value.margin}%`} : {bottom:`${value.margin}%`};
    const row=(text:string,fontSize:number,font:SubtitleAppearance["font"],key:string)=>{
        const family=subtitleFont(text,font).family;
        const px=Math.max(1,fontSize*preset.border);
        return <div key={key} style={{lineHeight:1.18,fontFamily:`"${family}",sans-serif`,fontSize:`${fontSize/1080*100}cqmin`,fontWeight:preset.bold?700:400,color:preset.color,whiteSpace:"nowrap"}}><span style={preset.box?{backgroundColor:"#0009",padding:"0.04em 0.12em"}:{WebkitTextStroke:`${px/1080*100}cqmin #000`,paintOrder:"stroke fill",textShadow:preset.shadow?"1px 1px 2px #0008":"none"}}>{text}</span></div>;
    };
    const number=(label:string,key:"maxChars"|"secondaryMaxChars"|"fontSize"|"secondaryFontSize"|"margin",min:number,max:number,suffix?:string)=><label className="flex min-w-0 flex-col gap-1 text-xs"><span className="opacity-65">{label}</span><InputNumber className="w-full" min={min} max={max} step={1} value={value[key]} onChange={n=>n!==null&&update({[key]:n})} suffix={suffix}/></label>;
    return <section className="mt-4 space-y-3">
        <div className="flex items-center justify-between"><div className="text-sm font-medium">字幕样式与排版</div><button type="button" className="text-xs opacity-70 hover:opacity-100" onClick={()=>onChange({...DEFAULT_SUBTITLE_APPEARANCE})}>恢复默认</button></div>
        <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs"><span className="opacity-65">样式模板</span><Select value={value.style} onChange={(style:SubtitleStyleKey)=>update({style})} options={Object.entries(SUBTITLE_PRESETS).map(([value,p])=>({value,label:p.label}))}/></label>
            <label className="flex flex-col gap-1 text-xs"><span className="opacity-65">主字幕字体</span><Select value={value.font} onChange={font=>update({font})} options={SUBTITLE_FONT_CHOICES.map(({value,label})=>({value,label}))}/></label>
            {number("每行最多字数（主字幕）","maxChars",6,40)}
            {number("主字幕字号（1080短边）","fontSize",18,100,"px")}
            {bilingual&&<>
                <label className="flex flex-col gap-1 text-xs"><span className="opacity-65">第二语言字体</span><Select value={value.secondaryFont} onChange={secondaryFont=>update({secondaryFont})} options={SUBTITLE_FONT_CHOICES.map(({value,label})=>({value,label}))}/></label>
                {number("第二语言每行最多字符","secondaryMaxChars",8,80)}
                {number("第二语言字号（1080短边）","secondaryFontSize",16,100,"px")}
            </>}
            {number("距离画面边缘","margin",1,25,"%")}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs"><span className="opacity-65">字幕位置</span><Radio.Group value={value.position} onChange={e=>update({position:e.target.value})} optionType="button"><Radio.Button value="bottom">底部</Radio.Button><Radio.Button value="middle">居中</Radio.Button><Radio.Button value="top">顶部</Radio.Button></Radio.Group></div>
        <div className="relative mx-auto overflow-hidden rounded-md bg-neutral-700" style={{width:ratio<1?"48%":"100%",aspectRatio:ratio,containerType:"size",background:"linear-gradient(145deg,#79563d,#9b846d 40%,#565d68)"}}>
            {videoUrl&&<video src={videoUrl} muted playsInline preload="metadata" aria-hidden="true" className="absolute inset-0 size-full object-cover"/>}
            <div className="absolute left-0 right-0 flex flex-col items-center text-center" style={position}>
                {wrapSubtitleLines(SAMPLE,value.maxChars).map((text,i)=>row(text,value.fontSize,value.font,`p${i}`))}
                {bilingual&&<div style={{height:`${value.fontSize*0.15/1080*100}cqmin`}}/>}
                {bilingual&&wrapSubtitleLines(second,value.secondaryMaxChars).map((text,i)=>row(text,value.secondaryFontSize,value.secondaryFont,`s${i}`))}
            </div>
        </div>
        <p className="text-xs opacity-55">实时排版预览。底部位置与文字底框互不影响；默认无横贯画面的黑条，过长对白按字数折行，双语同一时间轴。</p>
    </section>;
}
