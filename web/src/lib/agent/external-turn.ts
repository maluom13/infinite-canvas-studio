import { computeMediaSize, inferMediaScale } from "../media-size";
import type { CanvasAgentOp, CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import type { ChatLine } from "@/services/api/external-chat";

export const canvasActions = {
    generate_video: "生成视频", generate_image: "生成图片", add_text: "添加文字",
    video_config: "建视频配置", image_config: "建生图配置",
};
export type CanvasProposal = { action: keyof typeof canvasActions; text: string };

/** 限制外接请求的上下文，避免历史越长每次响应越慢。保留最近 8 轮并截断超长回复。 */
export function compactAgentHistory(lines: ChatLine[], maxLines = 16): ChatLine[] {
    return lines.slice(-maxLines).map(line => ({
        ...line,
        content: line.content.length > 5000 ? line.content.slice(-5000) : line.content,
    }));
}

// 模型只能提议操作，节点 ID、模型和连线均由画布本地决定。
export function agentInput(lines: ChatLine[]): ChatLine[] {
    const instruction = [
        "你是画布 Agent。自我介绍时说明自己能协助画布创作和提交生成任务。普通问答请直接回答。写提示词、改文案、拆分镜时用 <draft> 和 </draft> 包住最终创作稿，说明和追问留在标签外。不要调用外部工具。",
        "用户明确要实际生成图片、视频或把内容放入画布时，由画布执行。只返回一条 JSON 提议，格式为 {\"canvas_action\":\"generate_video\",\"text\":\"完整提示词\"}。",
        "可用动作 generate_video、generate_image、add_text、video_config、image_config。只建配置时不生成。",
        "结合上文，保留用户指定的时长、比例、主体、动作与画风。text 仅写可直接使用的内容。缺少主题请追问，不能声称已经执行。",
    ].join("\n");
    const compact = compactAgentHistory(lines);
    return compact.map((line, index) => index === compact.length - 1
        ? { ...line, content: instruction + "\n用户本轮消息：\n" + line.content } : line);
}

export function parseProposal(reply: string): CanvasProposal | undefined {
    const raw = reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
    if (!raw.startsWith("{")) return;
    try {
        const value = JSON.parse(raw);
        if (typeof value.canvas_action !== "string" || !Object.hasOwn(canvasActions, value.canvas_action) ||
            typeof value.text !== "string" || !value.text.trim()) return;
        return { action: value.canvas_action, text: value.text.trim() };
    } catch { return; }
}

export function creativeText(input: string, reply: string) {
    const tagged = reply.match(/<draft>([\s\S]*?)<\/draft>/i)?.[1]?.trim();
    if (tagged) return tagged;
    // 兼容只返回纯文本的模型。普通闲聊不覆盖可执行的稿件。
    if (/提示词|分镜|文案|脚本|画面描述/.test(input) && !/[?？]$/.test(reply.trim())) return reply.trim();
    return "";
}

export function followUp(input: string, answer: string): CanvasProposal | undefined {
    const command = input.trim().replace(/[。！!]+$/, "").trim();
    const match = /^(?:请|帮我|给我|直接|开始|按上面(?:的提示词)?|用上面(?:的提示词)?)*(?:生成(?:一段|一张|一个)?(视频|图片|图像)|生图|出图|放入画布|建视频配置|建生图配置)$/.exec(command);
    if (!match || !answer.trim()) return;
    const action = command.endsWith("放入画布") ? "add_text" : command.endsWith("建视频配置") ? "video_config"
        : command.endsWith("建生图配置") ? "image_config" : match[1] === "视频" ? "generate_video" : "generate_image";
    return { action, text: answer.trim() };
}

export function canvasPlan(snapshot: CanvasAgentSnapshot, proposal: CanvasProposal, id: string,
    config: { imageModel: string; videoModel: string; videoSeconds?: string; vquality?: string;
        videoShot?: string; canvasImageCount?: string; size?: string; quality?: string }, refs: string[] = []) {
    const { action, text } = proposal;
    const mode = action === "add_text" ? "text" : action === "video_config" || action === "generate_video" ? "video" : "image";
    const model = mode === "video" ? config.videoModel : config.imageModel;
    const add = replyNode(snapshot, mode, text, model);
    add.id = id;
    const ops: CanvasAgentOp[] = [add];
    if (mode !== "text") {
        const ratio = text.replace(/：/g, ":").match(/(?:^|[^\d])(16:9|9:16|1:1|4:3|3:4|3:2|2:3|21:9)(?!\d)/)?.[1];
        const seconds = mode === "video" && text.replace(/\d+\s*[-–—~至]\s*\d+\s*(?:秒|s\b)/gi, "")
            .match(/(?:^|[^\d.])([1-9]\d*)\s*(?:秒|s\b)/i)?.[1];
        const settings = mode === "video"
            ? { count: 1, seconds: seconds || config.videoSeconds, vquality: config.vquality, videoShot: config.videoShot, size: ratio }
            : { count: Number(config.canvasImageCount) || 1, quality: config.quality,
                size: ratio && config.size ? computeMediaSize(inferMediaScale(config.size), ratio) || ratio : ratio || config.size };
        add.metadata = { ...add.metadata, ...settings, status: "idle" };
        for (const fromNodeId of refs) {
            if (!snapshot.nodes.some(n => n.id === fromNodeId && (n.type === "image" || (mode === "video" && n.type === "video")))) {
                throw new Error("参考素材已移除或类型不匹配，请重新选择。");
            }
            ops.push({ type: "connect_nodes", fromNodeId, toNodeId: id });
        }
        const prompt = refs.length ? [...refs.map(ref => "@[node:" + ref + "]"), text].join("\n") : text;
        if (refs.length) {
            add.metadata.prompt = add.metadata.composerContent = prompt;
            if (mode === "video") add.metadata.videoMode = "reference";
        }
        if (action.startsWith("generate_")) ops.push({ type: "run_generation", nodeId: id, mode, prompt });
    }
    return { ops, add, mode };
}

/** 只取用户主动引用的文字和提示词，不发送素材地址或整个画布。 */
export function selectedCopy(snapshot?: CanvasAgentSnapshot) {
    if (!snapshot) return "";
    const selected = new Set(snapshot.selectedNodeIds);
    return snapshot.nodes.filter((node) => selected.has(node.id)).map(({ type, metadata }) => {
        if (type === "text") return metadata?.content?.trim();
        if (type === "config") return (metadata?.composerContent || metadata?.prompt)?.trim();
    }).filter(Boolean).join("\n\n");
}

export function replyNode(snapshot: CanvasAgentSnapshot, mode: "text" | "image" | "video", text: string, model: string): Extract<CanvasAgentOp, {type: "add_node"}> {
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
