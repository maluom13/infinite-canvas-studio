import { useEffect, useState } from "react";
import { App, Button } from "antd";

const creators = [
    {id:"xiaohongshu", name:"小红书", color:"#e1264c"},
    {id:"bilibili", name:"哔哩哔哩", color:"#008cbc"},
];
const endpoint = "/local-publication/creator-accounts";
type Entry = { platform: string; state: string };
export const creatorLabels: Record<string,string> = {waiting:"在 Edge 中按提示登录，可切换扫码方式", ready:"已检测到投稿入口", saved:"上次已登录，打开后复核", error:"打开失败，请检查 Edge 和发布环境", closed:"登录后在浏览器投稿"};

export function useCreatorStatuses() {
    const [entries,setEntries] = useState<Entry[]>([]);
    useEffect(() => {
        let alive = true;
        const refresh = async () => {
            try {
                const response = await fetch(endpoint);
                if (!response.ok) return;
                const data = await response.json();
                if (alive && Array.isArray(data)) setEntries(data);
            } catch { /* 服务重启时保留上次状态 */ }
        };
        void refresh();
        const timer = window.setInterval(refresh, 4000);
        return () => {alive=false; window.clearInterval(timer);};
    },[]);
    return entries;
}

export function CreatorAccounts() {
    const entries = useCreatorStatuses();
    return <CreatorStatusList entries={entries} />;
}

export function CreatorStatusList({only, entries}:{only?:string; entries: Entry[]}) {
    const {message} = App.useApp();
    const [pending,setPending] = useState("");
    async function open(id:string) {
        setPending(id);
        try {
            const res = await fetch(endpoint+"/"+id,{method:"POST",headers:{"X-Canvas-Local":"1"}});
            const result = await res.json();
            if (!res.ok) throw new Error(result.error || "未能打开投稿页");
            message.info("请在独立 Edge 窗口操作，登录后可直接投稿");
        } catch(error) {message.error(error instanceof Error ? error.message : "打开失败");}
        finally {setPending("");}
    }
    return <section className="mt-3 space-y-2">
        <div className="text-xs opacity-70">浏览器投稿 · 独立登录，不参与自动发布</div>
        {creators.filter(c=>!only || c.id===only).map(({id,name,color})=>{
            const state = entries.find(e=>e.platform===id)?.state || "closed";
            return <div key={id} className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-500/25 px-3 py-2">
                <span className="size-2 rounded-full" style={{background:color}}/><strong className="text-sm">{name}</strong>
                <span className="flex-1 text-xs opacity-70">{creatorLabels[state]}</span>
                <Button size="small" disabled={state==="ready" || state==="waiting"} loading={pending===id} onClick={()=>void open(id)}>{state==="saved"?"打开投稿页":state==="ready"||state==="waiting"?"窗口已打开":"扫码登录"}</Button>
            </div>;
        })}
    </section>;
}
