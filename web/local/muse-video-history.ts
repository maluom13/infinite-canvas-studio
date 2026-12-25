import { museWeeklyVideoLimit } from "../src/lib/canvas/muse-rounds";

type Step = { key: string; at?: number; account?: string; attempt?: number; detail?: string };

/** 同一任务可能换号或并行。只认明确归属的周限，后续出片成功即清除。 */
export function weeklyVideoLimits(tasks: { kind: string; steps?: Step[] }[]) {
    const limited = new Map<string, number>();
    const success = new Map<string, number>();
    for (const task of tasks) {
        if (task.kind !== "video" || !Array.isArray(task.steps)) continue;
        const owners = new Map<number, string>();
        const parallel = task.steps.some(({ attempt, account }) => {
            if (!attempt || !account) return false;
            if (owners.has(attempt)) return owners.get(attempt) !== account;
            owners.set(attempt, account);
            return false;
        });
        let submitted: string | undefined;
        for (const step of task.steps) {
            if (step.key === "submit") submitted = step.account;
            if (step.key === "completed" && step.account && step.at) {
                success.set(step.account, Math.max(success.get(step.account) || 0, step.at));
            }
            if (step.key !== "retry") continue;
            const id = step.account || (!parallel && submitted);
            submitted = undefined;
            if (id && step.at && museWeeklyVideoLimit(step.detail || "")) {
                limited.set(id, Math.max(limited.get(id) || 0, step.at));
            }
        }
    }
    for (const [id, at] of success) if (at >= (limited.get(id) || 0)) limited.delete(id);
    return limited;
}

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
