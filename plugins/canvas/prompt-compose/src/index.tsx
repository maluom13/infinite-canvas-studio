// 提示词拼接节点:把多个上游文本节点按一个可编辑模板拼成一条提示词。
// 模板里用 {{1}} {{2}} … 引用「第 N 个上游文本」,用 {{all}} 追加所有上游原文。
// 拼接结果写回自身 metadata.content,并作为文本资源向下游输出(可直接连给生图/生视频节点)。
import { definePlugin, useEffect, useMemo, useRef, useState } from "@infinite-canvas/plugin-sdk";
import type { CanvasNodeContentProps, CanvasNodeData } from "@infinite-canvas/plugin-sdk";

const DEFAULT_TEMPLATE = "{{1}}, {{2}}";

// 取每个上游节点的文本内容(排除空的)
function upstreamTexts(ctx: CanvasNodeContentProps["ctx"]): string[] {
    return ctx
        .getUpstream()
        .map((n: CanvasNodeData) => (n.metadata?.content as string | undefined) || "")
        .filter((t) => t.trim().length > 0);
}

// 按模板拼装:把 {{N}} 替换成第 N 个上游文本(1 起),{{all}} 追加全部上游
function compose(template: string, texts: string[]): string {
    let out = template.replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, d: string) => {
        const idx = Number(d) - 1;
        return texts[idx] ?? "";
    });
    if (/\{\{\s*all\s*\}\}/i.test(out)) {
        out = out.replace(/\{\{\s*all\s*\}\}/gi, texts.join("\n"));
    }
    return out.trim();
}

function PromptComposeContent({ ctx }: CanvasNodeContentProps) {
    const [editing, setEditing] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);

    const template = (ctx.node.metadata?.promptTemplate as string | undefined) ?? DEFAULT_TEMPLATE;
    const texts = upstreamTexts(ctx);
    const result = useMemo(() => compose(template, texts), [template, texts.join("\u0000")]);

    // 拼接结果变化时写回自身 content(下游文本节点/生成节点读取的就是这个)
    const lastWritten = useRef<string>("");
    useEffect(() => {
        if (result !== lastWritten.current) {
            lastWritten.current = result;
            if (result !== ((ctx.node.metadata?.content as string | undefined) ?? "")) {
                ctx.updateMetadata({ content: result, status: "success" });
            }
        }
    }, [result]);

    // 点击外部退出编辑
    useEffect(() => {
        if (!editing) return;
        const onDocDown = (e: PointerEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setEditing(false);
        };
        document.addEventListener("pointerdown", onDocDown, true);
        return () => document.removeEventListener("pointerdown", onDocDown, true);
    }, [editing]);

    const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
    const muted = ctx.theme.node.muted;
    const placeholder = ctx.theme.node.placeholder;

    return (
        <div
            ref={rootRef}
            data-canvas-no-zoom
            onMouseDown={stop}
            onDoubleClick={(e) => {
                e.stopPropagation();
                setEditing(true);
            }}
            style={{ height: "100%", width: "100%", display: "flex", flexDirection: "column", gap: 8, padding: 12, boxSizing: "border-box", color: ctx.theme.node.text, cursor: editing ? "default" : "move" }}
        >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: muted }}>
                <span style={{ fontWeight: 600 }}>提示词拼接</span>
                <span>· 上游 {texts.length} 段</span>
                <span style={{ flex: 1 }} />
                <span title="用 {{1}} {{2}} 引用第几段上游,{{all}} 追加全部">模板</span>
            </div>

            {editing ? (
                <textarea
                    autoFocus
                    value={template}
                    placeholder="例:{{1}}, 高清, {{all}}"
                    onChange={(e) => ctx.updateMetadata({ promptTemplate: e.target.value })}
                    onMouseDown={stop}
                    onPointerDown={stop}
                    onWheel={stop}
                    onKeyDown={(e) => {
                        if (e.key === "Escape") {
                            e.stopPropagation();
                            setEditing(false);
                        }
                    }}
                    style={{ flex: "0 0 auto", minHeight: 44, resize: "none", border: `1px solid ${ctx.theme.node.stroke}`, borderRadius: 8, outline: "none", background: "transparent", color: ctx.theme.node.text, fontSize: 12, lineHeight: 1.5, padding: "6px 8px", fontFamily: "inherit" }}
                />
            ) : (
                <div style={{ fontSize: 12, color: muted, padding: "2px 2px", whiteSpace: "pre-wrap", wordBreak: "break-all", opacity: 0.9 }}>模板：{template}</div>
            )}

            <div
                onWheel={stop}
                style={{ flex: 1, overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13, lineHeight: 1.5, padding: 8, borderRadius: 8, background: ctx.theme.node.fill, minHeight: 0 }}
            >
                {result || <span style={{ color: placeholder }}>连接上游文本节点后自动拼装，双击修改模板</span>}
            </div>
        </div>
    );
}

export default definePlugin({
    id: "prompt-compose",
    name: "提示词拼接节点",
    version: "1.0.0",
    description: "用模板把多个上游文本拼成一条提示词，向下游生成节点输出",
    nodes: [
        {
            type: "prompt-compose:compose",
            title: "提示词拼接",
            icon: "🧩",
            description: "按模板拼接上游文本",
            defaultSize: { width: 300, height: 220 },
            defaultMetadata: { promptTemplate: DEFAULT_TEMPLATE, content: "" },
            minimapColor: "#0ea5e9",
            // 纯逻辑节点:不弹出下方生成面板
            hidePanel: true,
            // 作为上游输入被消费时输出拼好的文本
            resource: (node) => ({ kind: "text", text: (node.metadata?.content as string | undefined) || "" }),
            Content: PromptComposeContent,
        },
    ],
});
