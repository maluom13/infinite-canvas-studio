import type { CanvasAgentOp, CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";

/** 只取用户主动引用的文字和提示词，不发送素材地址或整个画布。 */
export function selectedCopy(snapshot?: CanvasAgentSnapshot) {
    if (!snapshot) return "";
    const selected = new Set(snapshot.selectedNodeIds);
    return snapshot.nodes.filter((node) => selected.has(node.id)).map(({ type, metadata }) => {
        if (type === "text") return metadata?.content?.trim();
        if (type === "config") return (metadata?.composerContent || metadata?.prompt)?.trim();
    }).filter(Boolean).join("\n\n");
}

export function replyNode(snapshot: CanvasAgentSnapshot, mode: "text" | "image" | "video", text: string, model: string): CanvasAgentOp {
    const { x, y, k } = snapshot.viewport;
    const position = { x: (80 - x) / k, y: (120 - y) / k };
    // 留出标题和连线间距。避开现有节点，防止覆盖用户素材。
    const width = 340, height = 240, gap = 36;
    for (const node of [...snapshot.nodes].sort((a, b) => a.position.y - b.position.y)) {
        const p = node.position;
        if (position.x < p.x + node.width + gap && position.x + width + gap > p.x &&
            position.y < p.y + node.height + gap && position.y + height + gap > p.y) {
            position.y = p.y + node.height + gap;
        }
    }
    return {
        type: "add_node", nodeType: mode === "text" ? "text" : "config", position, width, height,
        title: mode === "text" ? "创作稿" : mode === "image" ? "生图提示词" : "视频提示词",
        metadata: mode === "text" ? { content: text } : { prompt: text, composerContent: text, generationMode: mode, model },
    };
}
