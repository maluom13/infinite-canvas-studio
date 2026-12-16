import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

export function productBatches(nodes: CanvasNodeData[], edges: CanvasConnection[]) {
    const byId = new Map(nodes.map(n=>[n.id,n]));
    const inputs = new Map<string,CanvasNodeData[]>(), outputs = new Map<string,CanvasNodeData[]>();
    for(const e of edges){
        const a=byId.get(e.fromNodeId), b=byId.get(e.toNodeId);
        if(!a||!b) continue;
        if(a.type===CanvasNodeType.Image) inputs.set(b.id,[...(inputs.get(b.id)||[]),a]);
        if(b.type===CanvasNodeType.Video) outputs.set(a.id,[...(outputs.get(a.id)||[]),b]);
    }
    const groups=new Map<string,{cfg:CanvasNodeData; frame:CanvasNodeData; videos:CanvasNodeData[]; index:number; expected:number}[]>();
    for(const cfg of nodes){
        if(cfg.type!==CanvasNodeType.Config || !cfg.metadata?.requiresProductFrame) continue;
        const frames=inputs.get(cfg.id)||[];
        if(frames.length!==1) continue;
        const frame=frames[0], source=inputs.get(frame.id);
        if(source?.length!==1) continue;
        const match=/第(\d+)\/(\d+)镜/.exec(frame.metadata?.prompt||"");
        const batch=cfg.metadata.productBatch;
        const index=batch?.index ?? Number(match?.[1]||/^镜(\d+)·大片首帧/.exec(frame.title)?.[1]);
        if(!index) continue;
        const key=JSON.stringify([source[0].id,batch?.id]);
        if(!groups.has(key)) groups.set(key,[]);
        groups.get(key)!.push({cfg,frame,index,expected:batch?.total ?? Number(match?.[2]||0),videos:outputs.get(cfg.id)||[]});
    }
    return [...groups.values()].map(g=>g.sort((a,b)=>a.index-b.index))
        .filter(g=>g.every((s,i)=>s.index===i+1 && (!s.expected||s.expected===g.length)));
}

export type ProductBatch = ReturnType<typeof productBatches>[number];
export function resumeState(group:ProductBatch) {
    const takes=group.map(s=>s.videos.filter(v=>v.metadata?.content && !["loading","error"].includes(v.metadata.status||"")));
    const missing=group.filter((_,i)=>!takes[i].length);
    const frames=missing.filter(s=>!(s.frame.metadata?.content||s.frame.metadata?.storageKey)||s.frame.metadata.status==="error");
    const busy=group.some(s=>[s.cfg,s.frame,...s.videos].some(n=>n.metadata?.status==="loading"));
    return {takes,missing,frames,busy};
}
