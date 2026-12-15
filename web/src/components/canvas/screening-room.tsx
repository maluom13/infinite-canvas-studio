import { useEffect, useState, useRef } from "react";
import { useParams } from "react-router-dom";
import { App, Button, Checkbox, Modal } from "antd";
import { Star, LocateFixed, ChevronLeft, ChevronRight, Film } from "lucide-react";
import { resolveMediaUrl } from "@/services/file-storage";
import type { CanvasNodeData } from "@/types/canvas";
import "@/pages/canvas/studio-horizon.css";

type Props={timeline:(nodes:CanvasNodeData[])=>void;videos:CanvasNodeData[];locate:(id:string)=>void;preview:(node:CanvasNodeData)=>void};
export function ScreeningRoom({videos,locate,preview,timeline}:Props){
    const {id}=useParams();
    const {message}=App.useApp();
    const key="lj.screening."+id;
    const [stars,setStars]=useState<string[]>(()=>{
        try{const data:unknown=JSON.parse(localStorage.getItem(key)||"[]");return Array.isArray(data)?data.filter(v=>typeof v==="string"):[];}
        catch{return [];}
    });
    const [open,setOpen]=useState(false);
    const [chosen,setChosen]=useState("");
    const [onlyStars,setOnlyStars]=useState(false);
    const [continuous,setContinuous]=useState(false);
    const [source,setSource]=useState<{id:string;url:string}|null>(null);
    const [error,setError]=useState(false);
    const player=useRef<HTMLVideoElement>(null);
    const starred=videos.filter(v=>stars.includes(v.id));
    const list=onlyStars?starred:videos;
    const index=Math.max(0,list.findIndex(v=>v.id===chosen));
    const current=list[index];
    const storage=current?.metadata?.storageKey, content=current?.metadata?.content;
    const change=(i:number)=>{if(list[i])setChosen(list[i].id);};
    useEffect(()=>{
        setError(false);
        setSource(null);
        if(!open||!current)return;
        let active=true;
        void (async()=>{
            const url=await resolveMediaUrl(storage,content).catch(()=>content);
            if(!active)return;
            if(url)setSource({id:current.id,url});else setError(true);
        })();
        return ()=>{active=false;};
    },[current?.id,storage,content,open]);
    function toggle(){
        const next=stars.includes(current.id)?stars.filter(k=>k!==current.id):[...stars,current.id];
        try {localStorage.setItem(key,JSON.stringify(next));setStars(next);}
        catch {message.error("无法保存星标，请检查浏览器存储空间");}
    }
    return <>
        <button disabled={!videos.length} onClick={()=>setOpen(true)}><Film size={14}/>放映室 · {videos.length}</button>
        <Modal open={open} onCancel={()=>setOpen(false)} width={1060} centered destroyOnHidden footer={null}
            title={<div className="flex items-center gap-4">放映室 <Checkbox checked={onlyStars} onChange={e=>{setChosen(current?.id||"");setOnlyStars(e.target.checked);}}>只看星标</Checkbox>
                <Checkbox checked={continuous} onChange={e=>setContinuous(e.target.checked)}>连续播放</Checkbox></div>}>
            {current?<><div className="lj-reel">
                {error?<div className="self-center text-center">视频暂时无法读取，请定位到原节点检查素材。</div>:
                    source?.id===current.id?<video key={source.url} controls ref={player} src={source.url} onError={()=>setError(true)}
                        onEnded={()=>{if(continuous && list[index+1])change(index+1);}}
                        onCanPlay={e=>{if(continuous && e.currentTarget.currentTime===0)void e.currentTarget.play().catch(()=>{});}}/>:<div>正在读取视频…</div>}
                <aside>{list.map((v,i)=><button key={v.id} aria-current={i===index} onClick={()=>change(i)}>
                    <small>{String(i+1).padStart(2,"0")}</small><span title={v.title}>{v.title||"未命名镜头"}</span>
                    {stars.includes(v.id)&&<Star size={14} fill="#f4c46b" color="#f4c46b"/>}
                </button>)}</aside>
            </div>
            <footer className="mt-4 flex flex-wrap items-center gap-2">
                <Button aria-label="上一个镜头" disabled={!index} onClick={()=>change(index-1)}><ChevronLeft size={16}/></Button>
                <span>{index+1} / {list.length}</span>
                <Button aria-label="下一个镜头" disabled={index+1>=list.length} onClick={()=>change(index+1)}><ChevronRight size={16}/></Button>
                <Button onClick={toggle}><Star size={15} fill={stars.includes(current.id)?"#f4c46b":"none"}/>{stars.includes(current.id)?"取消星标":"标为优选"}</Button>
                <Button disabled={starred.length<2} title="至少标记两段，进入时间线调整顺序和剪辑" onClick={()=>{player.current?.pause();setOpen(false);timeline(starred);}}>剪辑星标镜头 · {starred.length}</Button>
                <Button className="ml-auto" onClick={()=>{setOpen(false);locate(current.id);}}><LocateFixed size={15}/>定位节点</Button>
                <Button type="primary" disabled={error||source?.id!==current.id} onClick={()=>{player.current?.pause();setOpen(false);preview({...current,metadata:{...current.metadata,content:source?.url}});}}>发布预览</Button>
            </footer></>:<div className="py-14 text-center">{onlyStars?"还没有优选镜头，取消「只看星标」后即可挑选。":"暂无可播放的视频"}</div>}
        </Modal>
    </>;
}
