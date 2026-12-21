import { useId } from "react";
import { ArrowUpRight, Clapperboard, AudioLines, Box, ScanLine, UserRound, X } from "lucide-react";
import "./director-studio.css";

const modes = [
    {id:"story",name:"剧情成片",subtitle:"角色设定 · 剧本分镜",icon:Clapperboard,code:"STORY"},
    {id:"product",name:"商品大片",subtitle:"品牌广告 · 真人带货",icon:Box,code:"PRODUCT"},
    {id:"music",name:"听歌成片",subtitle:"节拍分析 · 音乐 MV",icon:AudioLines,code:"MUSIC"},
] as const;
export type Mode = typeof modes[number]["id"];
type SelectMode = { choose:(mode:Mode)=>void };

function Poster({mode}:{mode:Mode}) {
    const key=useId().replace(/:/g,"");
    const color=mode==="story"?"#ff9050":mode==="music"?"#a499ff":"#58e6c5";
    return <svg aria-hidden="true" viewBox="0 0 300 144" preserveAspectRatio="xMidYMid slice">
        <defs>
            <radialGradient id={key} cx=".58" cy=".68" r=".72"><stop stopColor={color}/><stop offset="1" stopColor="#121724"/></radialGradient>
            <linearGradient id={key+"b"}><stop stopColor="#102027"/><stop offset=".14" stopColor={color}/><stop offset=".21" stopColor="#24504c"/><stop offset=".8" stopColor="#0b1b20"/><stop offset="1" stopColor={color}/></linearGradient>
        </defs>
        <rect width="300" height="144" fill={"url(#"+key+")"}/>
        {mode==="story"?<>
            <circle cx="179" cy="74" r="41" fill="#ffe4af"/>
            {[0,1,2].map(i=><path key={i} d="M-20 52L24 39 63 60 83 53 146 91 190 81 230 60 249 66 294 25 340 61V160H-20Z" fill={["#af5343","#5b3240","#241f32"][i]} transform={"translate("+(-10*i)+" "+(i*19)+")"}/>)}
            <path fill="#121523" d="M0 144V129L124 98H166L261 144Z M139 98l3-22q5-4 10 0l4 22h-6l-3-9-2 9z"/><circle fill="#121523" cx="147" cy="72" r="4"/>
        </>:mode==="product"?<>
            <ellipse fill="#11212a" cx="150" cy="136" rx="123" ry="21"/>
            <g fill={"url(#"+key+"b)"} transform="rotate(-12 154 75)">
                <rect x="116" y="48" width="78" height="77" rx="10" stroke="#afffea"/>
                <rect x="137" y="21" width="36" height="28" rx="4"/>
                <rect x="140" y="43" width="30" height="5" fill="#d9fff6"/>
                <path d="M147 90l8-16 8 16z" stroke="#adffe6" fill="none"/>
            </g></>:<>
            <circle cx="157" cy="72" r="62" fill="#151429"/>
            {[...Array(13)].map((_,i)=><circle key={i} cx="157" cy="72" r={23+i*3} stroke="#625893" strokeOpacity=".46" fill="none"/>)}
            <circle cx="157" cy="72" r="18" fill="#dcd5ff"/>
            {[...Array(68)].map((_,i)=>{const h=4+Math.pow(Math.sin(i*.17),4)*27*(1+Math.sin(i*4));return <path key={i} stroke="#d3c6ff" strokeWidth="2" d={"M"+(i*4+16)+" "+(72-h/2)+"v"+h}/>})}
        </>}
    </svg>;
}

export function StartStudio({choose,close}:SelectMode & {close:()=>void}) {
    return <section className="ds-start" onPointerDown={e=>e.stopPropagation()}>
        <header><strong>开始创作</strong><button aria-label="收起创作入口" onClick={close}><X size={17}/></button></header>
        <div>{modes.map(m=><button key={m.id} onClick={()=>choose(m.id)}><Poster mode={m.id}/><b>{m.name}<ArrowUpRight size={16}/></b><small>{m.subtitle}</small></button>)}</div>
    </section>;
}

export function StudioRail({mode,choose,count,seconds,takes,ratio,ready,preview,onClone,onProductRemake,onStoryRemake,onRoleReplace}:SelectMode & {
    mode:Mode;count:number;seconds:number;takes:number;ratio:string;ready:number|null;preview?:string;onClone:()=>void;onProductRemake:()=>void;onStoryRemake:()=>void;onRoleReplace:()=>void;
}) {
    return <aside className="ds-rail">
        <nav>{modes.map(m=><button key={m.id} aria-pressed={mode===m.id} onClick={()=>choose(m.id)}>
            <m.icon size={18}/><span>{m.name}<small>{m.subtitle}</small></span>
        </button>)}
        <button type="button" onClick={onClone}><ScanLine size={18}/><span>拆镜仿拍<small>从参考视频提取分镜</small></span></button>
        <button type="button" onClick={onProductRemake}><Box size={18}/><span>商品仿拍<small>复刻商品广告节奏</small></span></button>
        <button type="button" onClick={onStoryRemake}><Clapperboard size={18}/><span>剧情仿拍<small>复刻剧情表演节奏</small></span></button>
        <button type="button" onClick={onRoleReplace}><UserRound size={18}/><span>视频换角色<small>保留动作替换人物</small></span></button></nav>
        <div className="ds-monitor">
            {preview?<img src={preview} alt="商品原图"/>:<Poster mode={mode}/>}
            <div><small>{preview?"参考原图":"模式示意"}　/　{ratio}</small>
            <strong>{count*seconds} <small>秒</small></strong>
            <div className="ds-track">{Array.from({length:count},(_,i)=><i key={i}/>)}</div>
            <span>{count} 镜 × {seconds} 秒　·　{count*takes} 条候选</span></div>
        </div>
        <small>Muse 视频可调度　{ready ?? "待确认"}</small>
    </aside>;
}
