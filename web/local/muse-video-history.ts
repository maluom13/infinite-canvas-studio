type Task = {kind:string;account?:string;updated_at:number;status:string;error?:string};
type Day = {day:string;success:number;firstLimit?:string;atLimit?:number};
const dateKey = (date:Date) => [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,"0")).join("-");

export function legacyVideoDays(tasks:Task[], account:string, now=new Date()){
    const today=dateKey(now);
    const days=new Map<string,Day>([[today,{day:today,success:0}]]);
    for(const task of tasks.filter(t=>t.kind==="video" && t.account===account && t.updated_at>0).sort((a,b)=>a.updated_at-b.updated_at)){
        const time=new Date(task.updated_at*1000);
        const day=dateKey(time);
        const row:Day=days.get(day) || {day,success:0};
        if(task.status==="completed") row.success++;
        else if(task.status==="failed" && !row.firstLimit && /今日视频次数已用完|每日视频生成数量上限|daily video generation limit/i.test(task.error||"")){
            row.firstLimit=time.toTimeString().slice(0,8);
            row.atLimit=row.success;
        } else continue;
        days.set(day,row);
    }
    return [...days.values()].sort((a,b)=>b.day.localeCompare(a.day)).slice(0,7);
}
