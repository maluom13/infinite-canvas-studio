import { Button, Input, Modal, Select } from "antd";
import { useEffect, useRef, useState } from "react";
import { doubaoVoices } from "@/lib/doubao-voice";
import { getDoubaoLogin, requestDoubaoVoice, startDoubaoLogin, type DoubaoLoginStatus } from "@/services/api/doubao";

type Props = {
    selected: { id: string; text: string }[];
    onClose: () => void;
    onSave: (audio: Blob, label: string, ids: string[]) => Promise<void>;
};

export function DoubaoVoiceDialog({ selected, onClose, onSave }: Props) {
    const [sources] = useState(selected);
    const [text, setText] = useState(() => sources.map(s => s.text).join("\n"));
    const [voice, setVoice] = useState(doubaoVoices[0].value);
    const [instructions, setInstructions] = useState("");
    const [speed, setSpeed] = useState(1);
    const [login, setLogin] = useState<DoubaoLoginStatus>();
    const [busy, setBusy] = useState("");
    const [error, setError] = useState("");
    const [clip, setClip] = useState<{ blob: Blob; label: string }>();
    const [url, setUrl] = useState("");
    const file = useRef<HTMLInputElement>(null);
    const controller = useRef<AbortController | null>(null);
    const waiting = login?.state === "waiting";
    useEffect(() => {
        let active = true;
        const check = () => void getDoubaoLogin().then(s => { if (active) setLogin(s); })
            .catch(() => { if (active) setError("无法读取豆包登录状态，请检查本机画布服务。"); });
        if (!waiting) check();
        const timer = waiting ? window.setInterval(check, 2500) : undefined;
        return () => { active = false; clearInterval(timer); };
    }, [waiting]);
    useEffect(() => () => controller.current?.abort(), []);
    useEffect(() => {
        if (!clip) return;
        const src = URL.createObjectURL(clip.blob);
        setUrl(src);
        return () => URL.revokeObjectURL(src);
    }, [clip]);

    async function run(kind: "login" | "generate" | "save") {
        if (busy || controller.current) return;
        const request = new AbortController();
        controller.current = request;
        setBusy(kind);
        setError("");
        try {
            if (kind === "login") {
                await startDoubaoLogin();
                setLogin(await getDoubaoLogin());
            } else if (kind === "save" && clip) {
                await onSave(clip.blob, clip.label, sources.map(s => s.id));
            } else if (kind === "generate") {
                const blob = await requestDoubaoVoice(text.trim(), voice, instructions, speed, request.signal);
                setClip({ blob, label: doubaoVoices.find(v => v.value === voice)!.label });
            }
        } catch (e) {
            if (request.signal.aborted) return;
            setError(e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message : "操作未完成，请检查画布服务及豆包原对话。");
            if (kind === "generate") void getDoubaoLogin().then(setLogin).catch(() => {});
        } finally {
            controller.current = null;
            setBusy("");
        }
    }
    return <Modal open title="豆包配音" width={520} footer={null} onCancel={() => { if (!busy) onClose(); }} closable={!busy}>
        <div className="flex flex-col gap-3 pt-2">
            <div className="flex items-center justify-between text-xs">
                <span>{waiting ? "请在豆包窗口完成登录" : login?.loggedIn ? "豆包已登录 · 使用网页额度" : login ? "豆包尚未登录" : "正在检查登录…"}</span>
                <Button size="small" type="link" disabled={!!busy || waiting} onClick={() => void run("login")}>{login?.loggedIn ? "重新登录" : "登录豆包"}</Button>
            </div>
            <Input.TextArea aria-label="台词" placeholder="输入台词，或在打开窗口前选中画布上的文字" value={text}
                disabled={!!busy} onChange={e => setText(e.target.value)} autoSize={{ minRows: 4, maxRows: 8 }} />
            <div className="flex gap-2">
                <Select aria-label="声音风格" className="min-w-0 flex-1" disabled={!!busy} value={voice} options={doubaoVoices.map(({ value, label }) => ({ value, label }))} onChange={setVoice} />
                <Select aria-label="语速" className="w-32" disabled={!!busy} value={speed} onChange={setSpeed}
                    options={[0.8, 0.9, 1, 1.1, 1.2, 1.5].map(value => ({ value, label: value === 1 ? "正常语速" : value + " 倍语速" }))} />
            </div>
            <Input placeholder="表演要求（选填），例如轻声讲述，结尾稍停" disabled={!!busy} value={instructions} onChange={e => setInstructions(e.target.value)} />
            <p className="text-xs opacity-70">台词和表演要求会发送到豆包「工作」模式。声音和语速以试听为准。</p>
            {error && <div role="alert" className="text-sm text-amber-600">{error}</div>}
            {busy === "generate" && <div role="status" className="flex items-center justify-between text-sm">
                <span>正在等待豆包返回音频，请勿重复提交。</span>
                <Button size="small" onClick={() => {
                    controller.current?.abort();
                    setError("已停止等待。若台词已提交，豆包仍会继续处理，请到原对话查看。");
                }}>停止等待</Button>
            </div>}
            {clip && <div className="space-y-2">
                <div className="truncate text-xs">当前试听 · {clip.label}</div>
                <audio className="w-full" controls src={url} />
            </div>}
            <div className="flex flex-wrap items-center gap-2">
                <input ref={file} type="file" accept="audio/*" hidden onChange={e => {
                    const audio = e.target.files?.[0];
                    e.target.value = "";
                    if (!audio) return;
                    if (!audio.type.startsWith("audio/") || !audio.size) return setError("请选择可播放的音频文件。");
                    setError("");
                    setClip({ blob: audio, label: audio.name });
                }} />
                <Button className="mr-auto" disabled={!!busy} onClick={() => file.current?.click()}>导入已有音频</Button>
                <Button type={clip ? "default" : "primary"} loading={busy === "generate"}
                    disabled={!!busy || !login?.loggedIn || !text.trim()} onClick={() => void run("generate")}>{clip ? "重新配音" : "生成配音"}</Button>
                {clip && <Button type="primary" disabled={!!busy} loading={busy === "save"} onClick={() => void run("save")}>放入画布</Button>}
            </div>
        </div>
    </Modal>;
}
