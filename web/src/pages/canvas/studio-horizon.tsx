import { memo } from "react";
import { ArrowUpRight, Clapperboard, Box, Music2, Plus, Play, Library } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { hasAgentUrlBootstrap } from "@/lib/agent/agent-url-bootstrap";
import "./studio-horizon.css";

const Horizon = memo(function Horizon(){
    let seed=252;
    const random=()=> (seed=seed*16807%2147483647)/2147483647;
    function ridge(base:number,depth:number,phase:number){
        let path="M0 222";
        let drift=0;
        for(let x=0;x<=1200;x+=2){
            drift=drift*.91+(random()-.5)*depth*.09;
            const y=base+drift+depth*(.31*Math.sin(x/21+phase)+.14*Math.sin(x/9)+.4*Math.sin(x/61+phase)+.86*Math.cos((x-864)/87));
            path+="L"+x+" "+Math.min(221,Math.round(y));
        }
        return path+"V222Z";
    }
    const ranges=[["#d48369",ridge(138,34,0)],["#ab6460",ridge(150,49,4)],["#664658",ridge(166,58,1)],["#303448",ridge(182,61,2)],["#132538",ridge(196,85,4)]];
    return <svg className="lj-landscape" aria-hidden="true" viewBox="0 0 1200 344" preserveAspectRatio="xMidYMid slice">
        <defs>
            <radialGradient id="ljsky" cx=".72" cy=".56" r=".67"><stop stopColor="#fff0b1"/><stop offset=".28" stopColor="#ffab69"/><stop offset=".58" stopColor="#b66366"/><stop offset="1" stopColor="#23324c"/></radialGradient>
            <linearGradient id="ljlake" x2="0" y2="1"><stop stopColor="#ffc789"/><stop offset="1" stopColor="#3b445e"/></linearGradient>
            <linearGradient id="ljshade"><stop stopColor="#091625"/><stop offset=".33" stopColor="#0a1829" stopOpacity=".89"/><stop offset=".67" stopColor="#0a1829" stopOpacity="0"/></linearGradient>
            <filter id="ljgrain"><feTurbulence baseFrequency=".66" numOctaves="3" stitchTiles="stitch"/></filter>
            <g id="ljmountains">{ranges.map(([color,d])=><path key={color} fill={color} d={d}/>)}</g>
        </defs>
        <rect width="1200" height="344" fill="url(#ljsky)"/>
        <circle cx="864" cy="141" r="68" fill="#ffedb2"/>
        {Array.from({length:38},(_,i)=><ellipse key={i} fill="#ffe3b0" opacity=".13" cx={520+random()*700} cy={random()*150} rx={random()*130} ry={random()*2}/>)}
        <use href="#ljmountains"/>
        <rect y="221" width="1200" height="124" fill="url(#ljlake)"/>
        <use href="#ljmountains" transform="translate(0 395) scale(1 -.78)" opacity=".68"/>
        {Array.from({length:320},(_,i)=>{
            const y=random()*122;
            const x=i<140?864+(random()-.5)*(42+y*.68):random()*1200;
            return <path key={i} stroke={i<140?"#fff4b9":"#d3b396"} strokeOpacity={random()*.75} strokeWidth={random()*1.7} d={"M"+x+" "+(222+y)+"h"+(random()*26)}/>;
        })}
        <g stroke="#372334" fill="none" strokeWidth="1.7">{[[979,65],[1002,54],[957,82],[947,60],[935,92]].map(([x,y],i)=><path key={x} transform={"translate("+x+" "+y+") scale("+(1-i*.11)+")"} d="M-11 -4Q-2 -3 0 2Q5 -5 13 -6"/>)}</g>
        <g fill="#101c2c" transform="translate(808 273)"><path d="M-37 -5Q-5 0 41 -6L29 2H-26Z M-1 -3L1 -22H6L10 -3"/><circle cx="4" cy="-25" r="3"/><path d="M-3 -26L4 -31 12 -26Z"/><path stroke="#101c2c" strokeWidth="1.6" d="M-7 -26L23 8M-2 -15L9 -17"/><ellipse rx="44" ry="1" cy="6" opacity=".45"/></g>
        <path d="M0 216 L498 233 547 267 636 271 705 292 758 304 687 316 804 345H0ZM1200 196L1132 225 1080 272 1016 282 974 304 1039 308 941 337 915 344H1200Z" fill="#0d1b2a"/>
        {Array.from({length:130},(_,i)=>{
            const x=1005+random()*205,y=300-(x-1005)*.39+random()*20,h=(.16+random()*.65)*(x-980);
            return <path key={i} fill="#0d1b2a" transform={"translate("+x+" "+y+") scale("+h/100+")"} d="M0 -100L-6 -63 -3 -66 -11 -39 -6 -43 -16 -10 -3 -15 -2 9H2L3 -15 16 -9 6 -44 10 -39 3 -68 6 -64Z"/>;
        })}
        <rect width="1200" height="344" filter="url(#ljgrain)" opacity=".14" style={{mixBlendMode:"overlay"}}/>
        <rect width="1200" height="344" fill="url(#ljshade)"/>
    </svg>;
});

export function StudioHorizon({library=false}:{library?:boolean}){
    const navigate=useNavigate();
    const {projects,hydrated,createProject}=useCanvasStore();
    const latest=projects.reduce<typeof projects[number]|undefined>((a,b)=>!a||Date.parse(b.updatedAt)>Date.parse(a.updatedAt)?b:a,undefined);
    const hash=hasAgentUrlBootstrap(location.hash)?location.hash:"";
    function start(studio="",name="无限画布"){
        const id=createProject(name+" "+(projects.length+1));
        navigate("/canvas/"+id+(studio?"?studio="+studio:"")+hash,{replace:!!hash});
    }
    return <div className="lj-launch">
        <section className="lj-hero"><Horizon/>
            <div className="lj-lockup"><span>LINGJING　/　STUDIO</span>
            <h1>{library?"我的画布":"灵境创作空间"}</h1>
            <p>{latest?"最近编辑　"+latest.title:"从第一张分镜，开始一部新作品。"}</p>
            <div><button disabled={!hydrated} onClick={()=>start()}><Plus size={17}/> 新建画布</button>
            {latest?<button title={latest.title} onClick={()=>navigate("/canvas/"+latest.id+hash,{replace:!!hash})}><Play size={15}/> 继续创作</button>:!library&&<button onClick={()=>navigate("/canvas"+hash)}><Library size={16}/> 我的画布</button>}</div></div>
        </section>
        <nav>{([{id:"story",name:"剧情成片",info:"角色与剧本",icon:Clapperboard},{id:"product",name:"商品大片",info:"商品图与广告",icon:Box},{id:"music",name:"音乐 MV",info:"节拍与画面",icon:Music2}]).map(m=>
            <button key={m.id} disabled={!hydrated} title={"新建"+m.name+"画布"} onClick={()=>start(m.id,m.name)}><m.icon size={21}/><span>{m.name}<small>{m.info}</small></span><ArrowUpRight size={16}/></button>)}</nav>
    </div>
}
