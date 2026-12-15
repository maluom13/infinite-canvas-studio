export const aiChoices = [
    {value:"generated", label:"AI 生成"},
    {value:"partial", label:"部分内容由 AI 生成"},
    {value:"none", label:"未使用 AI 生成音视频"},
] as const;
export type AiChoice = typeof aiChoices[number]["value"];
export type Disclosure = {
    ai?: AiChoice;
    source?: "original" | "licensed" | "adapted";
    credit?: string;
    commercial?: boolean;
    staged?: boolean;
    note?: string;
};

export function declaredDescription(body:string, info:Disclosure={}) {
    const source = info.source && {original:"原创作品",licensed:"授权转载",adapted:"二次创作"}[info.source];
    const parts = [info.ai==="generated" ? "本作品由 AI 生成" : info.ai==="partial" ? "本作品含 AI 生成内容" : "",
        source, info.commercial && "商业合作", info.staged && "剧情演绎，仅供娱乐",
        info.credit?.trim() && "来源："+info.credit.trim(), info.note?.trim()];
    const text = parts.filter(Boolean).join(" · ");
    return [body.trim(),text].filter(Boolean).join("\n\n");
}
