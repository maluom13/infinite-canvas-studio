import { CreatorStatusList, creatorLabels, useCreatorStatuses } from "@/components/creator-accounts";
import { PublisherConsole } from "@/components/publisher-console";
import { useEffect, useRef, useState } from "react";
import { App, Button, Checkbox, DatePicker, Input, Modal, Select, Tabs } from "antd";
import dayjs from "dayjs";
import localforage from "localforage";
import { saveAs } from "file-saver";
import type { CanvasNodeData } from "@/types/canvas";
import { copyPlatforms, limits, supportsSubmission, visualCopies, type CopyPlatform as PublicationPlatform, type PreviewCopy as PublicationCopy } from "@/services/api/visual-publication";
import { canSubmit, type PublisherStatus, publicationPlatforms, publishVideoToPlatform, type PublicationFailure } from "@/services/api/publication";

import { aiChoices, declaredDescription, type Disclosure } from "@/services/api/publication-disclosure";

type Draft = { cover?: {url:string;wide:boolean}; disclosure?: Disclosure; context: string; selected: PublicationPlatform[]; copies: PublicationCopy[] };
type AccountState = PublisherStatus;
type PublishState = "idle" | "running" | "done" | "error";

const emptyCopy = (platform: PublicationPlatform): PublicationCopy => ({ platform, title: "", description: "", tags: [], hook: "", coverText: "", bestTime: "" });

export function PublicationDialog({ node, projectId, platforms, onClose }: { node: CanvasNodeData; projectId: string; platforms?: PublicationPlatform[]; onClose: () => void }) {
    const { message } = App.useApp();
    // 从发布面板进来时带目标平台；从节点悬浮菜单进来则默认全选
    const [initialSelected] = useState<PublicationPlatform[]>(() => platforms?.length ? platforms : publicationPlatforms.map((platform) => platform.id));
    const [accounts, setAccounts] = useState<AccountState[]>([]);
    const manual = useCreatorStatuses();
    const [activeTab, setActiveTab] = useState<string>(initialSelected[0]);
    const refreshId = useRef(0);
    const [publishStates, setPublishStates] = useState<Record<string, PublishState>>({});
    const [publishResults, setPublishResults] = useState<Record<string, string>>({});
    const refreshAccounts = async (silent = false) => {
        const id = ++refreshId.current;
        try {
            const response = await fetch("/local-publication/accounts");
            if (!response.ok) throw new Error();
            const data = await response.json() as { accounts: AccountState[] };
            if (id === refreshId.current) setAccounts(data.accounts || []);
        } catch {
            if (id !== refreshId.current) return;
            setAccounts([]);
            if (!silent) message.error("账号状态读取失败");
        }
    };
    const login = async (platform: string) => {
        try {
            const response = await fetch(`/local-publication/accounts/${platform}/login`, { method: "POST", headers: { "X-Canvas-Local": "1" } });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error);
            message.info("已打开登录窗口，请扫码；完成后点「刷新账号状态」");
            void refreshAccounts(true);
        } catch (error) { message.error(error instanceof Error ? error.message : "登录失败"); }
    };
    const key = `publication-draft:${projectId}:${node.id}`;
    const videoRef = useRef<HTMLVideoElement>(null);
    const [engine,setEngine] = useState<"codex"|"workbuddy">("codex");
    const [draft, setDraft] = useState<Draft>({ context: node.metadata?.prompt || node.title || "", selected: initialSelected, copies: copyPlatforms.map((platform) => emptyCopy(platform.id)) });
    const info = draft.disclosure || {};
    const setInfo = (patch: Disclosure) => setDraft(prev=>({...prev,disclosure:{...prev.disclosure,...patch}}));
    const description = (copy:PublicationCopy) => declaredDescription(copy.description,info);
    const [loaded, setLoaded] = useState(false);
    const [action, setAction] = useState<"copy" | "publish" | null>(null);
    const [pickingCover,setPicking]=useState(false);
    const busy = action !== null || pickingCover;
    const tracking = accounts.some(a => ["publishing", "reviewing", "waiting"].includes(a.state || ""));
    useEffect(() => {
        if (action !== "publish" && !tracking) return;
        const timer = window.setInterval(()=>void refreshAccounts(true),3000);
        return ()=>window.clearInterval(timer);
    },[action, tracking]);
    /** 有值走平台原生定时，空则立即发布。 */
    const [scheduleAt, setScheduleAt] = useState<number | null>(null);
    useEffect(() => {
        let active = true;
        void localforage.getItem<Draft>(key).then((saved) => {
            if (!active || !saved) return;
            // 合并旧草稿，缺的平台补空文案，避免历史草稿字段不全导致崩溃；目标平台以本次进入时为准
            setDraft({ ...saved, selected: initialSelected, copies: copyPlatforms.map((platform) => saved.copies?.find((copy) => copy.platform === platform.id) || emptyCopy(platform.id)) });
        }).catch(() => message.warning("草稿读取失败")).finally(() => { if (active) setLoaded(true); });
        return () => { active = false; };
    }, [key, message]);
    useEffect(() => { void refreshAccounts(); }, []);
    const update = (platform: PublicationPlatform, patch: Partial<PublicationCopy>) => setDraft((current) => ({ ...current, copies: current.copies.map((copy) => copy.platform === platform ? { ...copy, ...patch } : copy) }));
    const save = async () => { await localforage.setItem(key, draft); message.success("发布草稿已保存在本机"); };
    const [rewrite,setRewrite]=useState(false);
    const chooseCover=async (source:"first"|"current"|File)=>{
        setPicking(true);
        try {
            const video=videoRef.current!;
            let image:HTMLImageElement|HTMLVideoElement=video;
            if(typeof source!=="string"){
                const img=new Image();
                img.src=URL.createObjectURL(source);
                try { await img.decode(); } finally { URL.revokeObjectURL(img.src); }
                image=img;
            } else {
                video.pause();
                if(source==="first") video.currentTime=0;
                if(video.seeking || video.readyState<2) await new Promise<void>((resolve,reject)=>{
                    const timer=window.setInterval(()=>{
                        if(!video.seeking && video.readyState>=2){clearInterval(timer);clearTimeout(limit);resolve();}
                    },80);
                    const limit=window.setTimeout(()=>{clearInterval(timer);reject();},10000);
                });
            }
            const w=image instanceof HTMLVideoElement?image.videoWidth:image.naturalWidth;
            const h=image instanceof HTMLVideoElement?image.videoHeight:image.naturalHeight;
            if(!w||!h) throw Error();
            const wide=w>h;
            const frame=document.createElement("canvas");
            frame.width=wide?1200:900;
            frame.height=wide?900:1200;
            const scale=Math.max(frame.width/w,frame.height/h);
            frame.getContext("2d")!.drawImage(image,(frame.width-w*scale)/2,(frame.height-h*scale)/2,w*scale,h*scale);
            const url=frame.toDataURL("image/jpeg",0.91);
            setDraft(prev=>({...prev,cover:{url,wide}}));
        } catch { message.error("读取封面失败，请等视频加载后重试，或上传图片"); }
        finally { setPicking(false); }
    };
    const generate = async () => {
        const targets = draft.selected.filter(p=>publishStates[p]!=="done" && (rewrite || draft.copies.some(c=>c.platform===p && (!c.title.trim() || !c.description.trim() || !c.tags.length))));
        if(!targets.length && draft.selected.length){message.info("文案已填好，可直接编辑或勾选重新生成");return;}
        if(rewrite && !window.confirm("将替换所选未发布平台的标题、简介和标签，继续吗？")) return;
        if (!targets.length || !videoRef.current) { message.warning("请先选择要生成文案的平台"); return; }
        setAction("copy");
        try {
            const generated = await visualCopies(engine,videoRef.current,draft.context,targets,draft.copies);
            const copies = draft.copies.map(old=>{
                const fresh=generated.find(c=>c.platform===old.platform && targets.includes(c.platform));
                if(!fresh) return old;
                if(rewrite) return fresh;
                return {...fresh,title:old.title.trim()?old.title:fresh.title,description:old.description.trim()?old.description:fresh.description,
                    tags:old.tags.length?old.tags:fresh.tags,hook:old.hook||fresh.hook,coverText:old.coverText||fresh.coverText};
            });
            setRewrite(false);
            const next = { ...draft, copies };
            setDraft(next);
            await localforage.setItem(key, next);
            message.success("已生成 " + targets.length + " 份文案，请逐个平台预览");
        } catch (error) { message.error(error instanceof Error ? error.message : "文案生成失败"); }
        finally { setAction(null); }
    };
    const publish = async () => {
        const targets = draft.selected.filter(supportsSubmission).filter((platform) => publishStates[platform] !== "done");
        if (!targets.length) return;
        if (targets.some((platform) => !draft.copies.find((copy) => copy.platform === platform)?.title.trim())) {
            message.warning("请给每个待发布平台填写标题"); return;
        }
        const content = node.metadata?.content;
        if (!content) { message.error("这个节点没有可发布的视频文件"); return; }
        if (targets.some(p=>publishStates[p]==="error") && !window.confirm("上次提交未确认成功。请先核对各平台的作品列表和审核中作品，确认没有重复后再继续。")) return;
        setAction("publish");
        const nextStates = { ...publishStates };
        const nextResults = { ...publishResults };
        for (const platform of targets) {
            const copy = draft.copies.find((item) => item.platform === platform)!;
            nextStates[platform] = "running";
            setPublishStates({ ...nextStates });
            try {
                await publishVideoToPlatform({ cover:draft.cover, content, platform, disclosure:info, copy: { ...copy, platform, title: copy.title.trim(), description: copy.description.trim() }, at: scheduleAt || undefined });
                nextStates[platform] = "done";
                nextResults[platform] = scheduleAt ? `${dayjs(scheduleAt).format("MM-DD HH:mm")} 已预约，到点由平台自动发布` : "发布成功";
            } catch (error) {
                const failure = error as PublicationFailure;
                nextStates[platform] = "error";
                nextResults[platform] = failure.hint || failure.message || "发布失败";
                if (failure.expired) void refreshAccounts();
            }
            setPublishStates({ ...nextStates });
            setPublishResults({ ...nextResults });
        }
        setAction(null);
        void refreshAccounts(true);
        const failed = targets.filter((platform) => nextStates[platform] === "error");
        if (failed.length) message.warning(`有 ${failed.length} 个平台发布失败，请查看对应标签页`);
        else message.success("发布完成");
    };
    const pendingCopies = draft.copies.filter((copy) => supportsSubmission(copy.platform) && draft.selected.includes(copy.platform) && publishStates[copy.platform] !== "done");
    const tooLong = pendingCopies.some(copy=>description(copy).length>600);
    const unavailable = pendingCopies.filter(c => !canSubmit(accounts.find(a => a.platform === c.platform)));
    const canPublish = !unavailable.length && !!info.ai && !tooLong && loaded && !busy && pendingCopies.length > 0 && pendingCopies.every(copy => copy.title.trim());
    return <Modal title="作品发布预览" open width="85vw" onCancel={onClose} closable={action !== "publish"}
        mask={{ closable: action !== "publish" }} keyboard={action !== "publish"} footer={null}>
        <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-3"><video ref={videoRef} src={node.metadata?.content} controls preload="metadata" className="max-h-[60vh] w-full rounded-lg" /><p className="text-sm">{node.title}</p>
                <section className="flex items-center gap-3 rounded-xl border border-stone-500/25 p-3">
                    {draft.cover && <img src={draft.cover.url} alt="发布封面预览" className="max-h-36 max-w-36 rounded-lg" />}
                    <div className="space-y-2">
                        <strong>视频封面 · {draft.cover?(draft.cover.wide?"横版 4:3":"竖版 3:4"):"平台默认"}</strong>
                        <div className="flex flex-wrap gap-2">
                            <Button disabled={busy||!loaded} onClick={()=>void chooseCover("first")}>使用首帧</Button>
                            <Button disabled={busy||!loaded} onClick={()=>void chooseCover("current")}>截取当前画面</Button>
                            <label className="cursor-pointer rounded-lg border border-stone-500/40 px-3 py-1">上传封面<input type="file" className="sr-only" disabled={busy||!loaded} accept="image/jpeg,image/png,image/webp" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f) void chooseCover(f);}}/></label>
                            {draft.cover && <><a href={draft.cover.url} download="视频封面.jpg" className="self-center text-blue-500">下载封面</a><Button disabled={busy} onClick={()=>setDraft({...draft,cover:undefined})}>移除</Button></>}
                        </div>
                        <p className="text-xs opacity-70">居中裁切，随视频号、快手、抖音投稿。小红书和哔哩哔哩请下载后手动上传。不会修改视频内容。</p>
                    </div>
                </section><div className="text-xs opacity-60">请完整预览成片。生成时将视频的 4 张抽帧与说明交给所选 Agent，消耗模型额度。可补充地名、产品名等画面无法确认的信息。</div><Input.TextArea aria-label="作品说明" rows={4} value={draft.context} disabled={!loaded || busy} placeholder="补充剧情、看点、作品类型，帮助生成准确的标题与标签" onChange={(event) => setDraft({ ...draft, context: event.target.value })} /><div className="flex flex-wrap items-center gap-2"><Select aria-label="文案引擎" value={engine} disabled={busy} onChange={setEngine} className="min-w-32" options={[{value:"codex",label:"Codex"},{value:"workbuddy",label:"WorkBuddy"}]}/><Button type="primary" loading={action === "copy"} disabled={!loaded || busy || !draft.selected.length} onClick={() => void generate()}>{rewrite?"重新生成文案":"自动识别并补全文案"}</Button><Checkbox checked={rewrite} disabled={busy} onChange={e=>setRewrite(e.target.checked)}>替换已有文案</Checkbox></div><p className="text-xs opacity-70">标题、简介和标签可直接手填，也可让 AI 看视频补齐空白项。生成后可继续编辑，标签按回车添加。</p><div className="rounded-lg border px-3 py-2 text-xs leading-5 opacity-70" style={{ borderColor: "rgba(120,113,108,.25)" }}><div className="font-medium opacity-90">怎么写更容易有流量</div><ul className="mt-1 list-disc space-y-0.5 pl-4"><li>前 3 秒给冲突、悬念或结果，别做铺垫</li><li>标题给点击理由：人群/场景 + 收益、反差或数字</li><li>标签 1 个大类 + 2 个精准 + 1 个场景，别用「原片素材」这类泛词</li><li>简介结尾留一句提问或收藏引导，评论和收藏比点赞更值钱</li></ul></div></div>
            <div className="space-y-4">
                <section className="space-y-2 rounded-xl border border-stone-500/25 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong>作品声明 <span className="text-xs font-normal opacity-70">所有平台共用</span></strong>
                        <Select aria-label="是否使用 AI 生成" className="min-w-52" disabled={busy||!loaded} placeholder="是否使用 AI 生成？必选"
                            options={[...aiChoices]} value={info.ai} onChange={ai=>setInfo({ai})}/>
                    </div>
                    <div className="text-xs opacity-70">按视频画面、配音等实际内容选择。仅用 AI 写发布文案不计入音视频创作。</div>
                    <div className="flex flex-wrap items-center gap-3">
                        <Select aria-label="作品来源" placeholder="作品来源（可选）" allowClear disabled={busy||!loaded} className="min-w-40" value={info.source}
                            options={[{value:"original",label:"原创作品"},{value:"licensed",label:"授权转载"},{value:"adapted",label:"二次创作"}]} onChange={source=>setInfo({source})}/>
                        <Checkbox disabled={busy||!loaded} checked={!!info.commercial} onChange={e=>setInfo({commercial:e.target.checked})}>商业合作</Checkbox>
                        <Checkbox disabled={busy||!loaded} checked={!!info.staged} onChange={e=>setInfo({staged:e.target.checked})}>剧情演绎</Checkbox>
                    </div>
                    <details><summary className="cursor-pointer text-xs">署名、来源与其他声明</summary>
                        <Input className="mt-2" disabled={busy||!loaded} value={info.credit} maxLength={80} placeholder="来源或原作者（可选）" onChange={e=>setInfo({credit:e.target.value})}/>
                        <Input className="mt-2" disabled={busy||!loaded} value={info.note} maxLength={100} placeholder="补充说明，例如使用了 AI 配音" onChange={e=>setInfo({note:e.target.value})}/>
                    </details>
                    <div className="text-xs leading-5 opacity-70">声明会附在简介末尾。抖音、视频号还会按选择设置 AI 标注。快手仅附文字，小红书和哔哩哔哩需手动投稿。其他平台选项请在创作者后台核对。</div>
                </section>
                <Checkbox.Group value={draft.selected} disabled={!loaded || busy} options={copyPlatforms.map((platform) => ({ value: platform.id, label: platform.name }))} onChange={(selected) => setDraft({ ...draft, selected: selected as PublicationPlatform[] })} />
                <div className="text-xs opacity-70">勾选要生成或导出的平台。小红书、哔哩哔哩需复制文案后在对应投稿页手动提交。</div>
                <section className="space-y-1 rounded-xl border border-current/15 p-3 text-xs">
                    <div className="flex items-center justify-between"><strong>发布状态 · 点击平台查看详情</strong>
                        <Button size="small" type="text" onClick={() => void refreshAccounts()}>刷新状态</Button>
                    </div>
                    {copyPlatforms.map(({ id, name }) => {
                        const account = accounts.find(a => a.platform === id);
                        const state = publishStates[id];
                        const selected = draft.selected.includes(id);
                        const creator = manual.find(a => a.platform === id);
                        const detail = !supportsSubmission(id) ? "手动投稿 · " + (creatorLabels[creator?.state || ""] || "状态待确认")
                            : state === "done" || state === "error" ? publishResults[id]
                            : state === "running" ? (account?.state === "publishing" ? account.message : "正在准备文件")
                            : !canSubmit(account) ? account?.message || "请刷新账号状态"
                            : !selected ? "已连接" : action === "publish" ? "等待前一平台" : "已连接 · 待确认";
                        return <button key={id} type="button" onClick={() => setActiveTab(id)} aria-pressed={id === activeTab}
                            className={"flex w-full items-start gap-2 rounded-lg p-2 text-left hover:bg-blue-500/10 " + (id === activeTab ? "bg-blue-500/10" : "")}>
                            <strong className="w-14 shrink-0">{name}</strong>
                            <span className="w-14 shrink-0 opacity-60">{selected ? "已选" : "未选"}</span>
                            <span className={"min-w-0 flex-1 break-words " + (state === "error" ? "text-red-500" : state === "done" ? "text-green-600" : "opacity-80")}>{detail}</span>
                        </button>;
                    })}
                </section>
                <Tabs activeKey={activeTab} onChange={setActiveTab} items={copyPlatforms.map((platform) => {
                    const copy = draft.copies.find((item) => item.platform === platform.id)!;
                    const account = accounts.find((item) => item.platform === platform.id);
                    const state = publishStates[platform.id] || "idle";
                    return { key: platform.id, label: platform.name, children: <div className="space-y-3">
                        {!supportsSubmission(platform.id) ? <CreatorStatusList entries={manual} only={platform.id}/> : <><div className={`text-xs ${account?.expired || account?.state === "expired" ? "text-red-500" : account?.connected ? "text-green-600" : "opacity-60"}`}>{account?.message || "账号尚未连接"}{account?.expired ? "，请重新扫码" : ""}</div>
                        <div className="flex flex-wrap items-center gap-2">
                            <Button size="small" disabled={busy || tracking && account?.state !== "connected" && !!account?.connected} onClick={() => void login(platform.id)}>扫码登录</Button>
                            <PublisherConsole platform={platform.id} account={account} disabled={busy} refresh={() => void refreshAccounts(true)} />
                            <a className="text-xs underline opacity-70" href={platform.url} target="_blank" rel="noreferrer">普通浏览器打开</a>
                        </div></>}
                        <label className="block space-y-1"><span>发布标题 <span className="text-xs opacity-60">必填</span></span><Input showCount placeholder="说清作品看点，让人一眼知道能看到什么" disabled={!loaded || busy} maxLength={limits[platform.id]} value={copy.title} onChange={(event) => update(platform.id, { title: event.target.value })} /></label>
                        <label className="block space-y-1"><span>作品简介</span>
                            <Input.TextArea showCount autoSize={{minRows:3,maxRows:7}} disabled={!loaded || busy} maxLength={600} placeholder="补充视频里的细节、使用场景或创作过程" value={copy.description} onChange={event=>update(platform.id,{description:event.target.value})}/>
                        </label>
                        <div className="mt-5 space-y-1">
                            <div className="flex justify-between"><span>话题标签</span><span className="text-xs opacity-60">已选 {copy.tags.length} · 建议 3–5 个</span></div>
                            <Select mode="tags" aria-label="话题标签" className="w-full" disabled={!loaded || busy} open={false} allowClear
                                tokenSeparators={[" ",",","，","#","、","\n"]} placeholder="输入后按回车，或粘贴多个 #话题"
                                value={copy.tags} onChange={(values:string[])=>update(platform.id,{tags:[...new Set(values.map(tag=>tag.trim().replace(/^#+/,"")).filter(Boolean))]})}/>
                        </div>
                        <div className="rounded-xl border border-stone-500/25 p-3">
                            <div className="mb-2 flex items-center justify-between gap-2"><strong className="text-sm">{platform.name}发布预览</strong>
                                <Button size="small" disabled={!copy.title.trim()} onClick={async()=>{
                                    try {await navigator.clipboard.writeText([copy.title,description(copy),copy.tags.map(tag=>"#"+tag).join(" ")].filter(Boolean).join("\n"));message.success("已复制标题、简介和话题");}
                                    catch {message.error("复制失败，可使用导出文案");}
                                }}>复制发布文案</Button>
                            </div>
                            <div className="break-words font-medium">{copy.title || "填写标题后在这里预览"}</div>
                            <p className="max-h-28 overflow-auto whitespace-pre-wrap break-words text-sm opacity-80">{description(copy)}</p>
                            <div className="break-words text-sm text-blue-500">{copy.tags.map(tag=>"#"+tag).join(" ")}</div>
                        </div>
                        <details className="rounded-xl border border-stone-500/25 p-3">
                            <summary className="cursor-pointer text-sm">开场与封面建议 · 仅供剪辑参考，不随作品提交</summary>
                            <label className="mt-3 block">开头 3 秒<Input.TextArea showCount rows={2} disabled={!loaded || busy} maxLength={120} placeholder="用一句提问或一个结果开场" value={copy.hook || ""} onChange={event=>update(platform.id,{hook:event.target.value})}/></label>
                            <label className="mt-5 block">封面大字<Input showCount disabled={!loaded || busy} maxLength={10} value={copy.coverText || ""} onChange={event=>update(platform.id,{coverText:event.target.value})}/></label>
                        </details>
                        {copy.bestTime ? <div className="text-xs opacity-60">建议发布时间：{copy.bestTime}</div> : null}
                        {state !== "idle" ? <div className={`text-xs ${state === "error" ? "text-red-500" : state === "done" ? "text-green-600" : "opacity-70"}`}>{state === "running" ? `正在发布到${platform.name}，请勿关闭页面…` : publishResults[platform.id] || ""}</div> : null}
                    </div> };
                })} />
                <p className="text-xs opacity-60">{pendingCopies.length ? "确认后将提交至 " + pendingCopies.map(c=>publicationPlatforms.find(p=>p.id===c.platform)?.name).join("、") : draft.selected.some(id=>!supportsSubmission(id)) ? "浏览器投稿请复制文案后自行提交" : "请选择待发布平台"}{!info.ai ? " · 请先选择 AI 声明" : tooLong ? " · 简介与声明合计超过 600 字" : ""}{pendingCopies.some(c=>!c.title.trim()) ? " · 请补齐各平台标题" : ""}{unavailable.length ? " · 请先登录或结束窗口操作 " + unavailable.map(c => publicationPlatforms.find(p => p.id === c.platform)?.name).join("、") : ""}</p>
                <div className="flex flex-wrap items-center gap-2"><Button disabled={!loaded || busy} onClick={() => void save().catch(() => message.error("草稿保存失败"))}>保存草稿</Button><Button disabled={!loaded || !draft.selected.length} onClick={() => { const text = draft.copies.filter((copy) => draft.selected.includes(copy.platform)).map((copy) => `${copyPlatforms.find((p) => p.id === copy.platform)!.name}\n${copy.title}\n${description(copy)}\n${copy.tags.map((tag) => "#" + tag).join(" ")}`).join("\n\n"); saveAs(new Blob([text], { type: "text/plain;charset=utf-8" }), "作品发布文案.txt"); }}>导出文案</Button><DatePicker showTime={{ format: "HH:mm", minuteStep: 5 }} format="MM-DD HH:mm" placeholder="定时（可选）" value={scheduleAt ? dayjs(scheduleAt) : null} disabledDate={(current) => current.endOf("day").valueOf() < Date.now()} onChange={(value) => setScheduleAt(value ? value.valueOf() : null)} allowClear disabled={busy} className="!w-40" /><Button type="primary" loading={action === "publish"} disabled={!canPublish} onClick={() => void publish()}>{scheduleAt ? "确认预约" : "确认发布"}</Button></div>
            </div>
        </div>
    </Modal>;
}
