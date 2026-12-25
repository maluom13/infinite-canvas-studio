import { useRef, useState } from "react";

export function MuseLoginCopy() {
    const input = useRef<HTMLInputElement>(null);
    const [notice, setNotice] = useState("");
    const [copying, setCopying] = useState(false);

    async function copy() {
        const field = input.current;
        if (!field || copying) return;
        const code = field.value.replace(/\s/g, "");
        if (!/^\d+$/.test(code)) {
            setNotice("请只填写数字验证码。");
            field.focus();
            return;
        }
        setCopying(true);
        try {
            await navigator.clipboard.writeText(code);
            field.value = "";
            setNotice("已复制到系统剪贴板。回到 Muse 登录窗口，点验证码框，按 Ctrl + V 粘贴。");
        } catch {
            field.focus();
            field.select();
            setNotice("浏览器不允许自动复制。请按 Ctrl + C 复制，再到 Muse 官网粘贴。");
        } finally {
            setCopying(false);
        }
    }

    return <div className="space-y-2 text-sm">
        <p>已在收件页复制验证码？直接回到 Muse 登录窗口，点验证码框并按 Ctrl + V。</p>
        <details onToggle={event => {
            if (!event.currentTarget.open && input.current) {
                input.current.value = "";
                setNotice("");
            }
        }}>
            <summary className="cursor-pointer">需要手输？在这里输入后按回车复制</summary>
            <div className="mt-2 flex flex-wrap gap-2">
                <input ref={input} type="password" inputMode="numeric" autoComplete="off"
                    aria-label="临时数字验证码" placeholder="输入数字验证码" readOnly={copying}
                    className="min-w-0 flex-1 rounded-lg border border-current/20 bg-transparent px-3 py-2"
                    onInput={() => setNotice("")} onPaste={e => e.stopPropagation()}
                    onKeyDown={e => {
                        e.stopPropagation();
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            void copy();
                        }
                    }} />
                <button type="button" disabled={copying} onClick={() => void copy()}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-white hover:bg-blue-500">复制验证码</button>
            </div>
            <p className="mt-2 text-xs" role="status">{notice || "仅复制到系统剪贴板，复制成功后清空输入框。"}</p>
        </details>
    </div>;
}
