import { computeMediaSize, inferMediaScale } from "../media-size";
import type { CanvasAgentOp, CanvasAgentSnapshot } from "@/lib/canvas/canvas-agent-ops";
import type { ChatLine } from "@/services/api/external-chat";

export const canvasActions = {
    generate_video: "生成视频", generate_image: "生成图片", add_text: "添加文字",
    video_config: "建视频配置", image_config: "建生图配置",
    film_workflow: "剧本→分镜→分段视频",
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
        "用户明确要实际生成图片、短视频或把内容放入画布时，由画布执行。只返回一条 JSON 提议，必须包含 canvas_action 和 text。",
        "用户要求超过 30 秒的视频（例如 1 分钟）时，必须返回 film_workflow。text 必须是包含 script 和 shots 的 JSON 字符串，shots 每段只能是 15、20 或 30 秒。不要把 60 秒直接作为单个 Muse 视频任务。",
        "用户说先生成剧本、再生成文案视图或分镜、最后生成视频时，也使用 film_workflow，一次把三个阶段放入画布。",
        "可用动作 generate_video、generate_image、add_text、video_config、image_config、film_workflow。只建配置时不生成。",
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
        const action = value.canvas_action as CanvasProposal["action"];
        return { action: action === "generate_video" && isLongVideoPrompt(value.text) ? "film_workflow" : action, text: value.text.trim() };
    } catch { return; }
}

function isLongVideoPrompt(text: string) {
    const match = text.replace(/：/g, ":").match(/(?:^|[^\d])(\d{2,3})\s*(?:秒|s\b)/i);
    return Boolean(match && Number(match[1]) > 30);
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

type FilmShot = { title?: string; seconds?: number; prompt?: string };
type FilmWorkflow = { totalSeconds?: number; title?: string; script?: string; shots?: FilmShot[] };

export function parseFilmWorkflow(text: string): FilmWorkflow {
    try {
        const raw = text.trim();
        const value = JSON.parse(raw) as FilmWorkflow;
        if (Array.isArray(value.shots) && value.shots.length && typeof value.script === "string") return value;
    } catch { /* 旧模型返回自然语言时走安全兜底 */ }
    return { totalSeconds: 60, title: "分段成片", script: text.trim(), shots: [
        { title: "开场", seconds: 15, prompt: text.trim() + "\n本段职责：建立人物、场景和视觉锚点，动作从静止自然开始。" },
        { title: "推进", seconds: 15, prompt: text.trim() + "\n本段职责：承接上一段动作，加入明确的动作推进和环境反馈，镜头景别与开场形成变化。" },
        { title: "高潮", seconds: 15, prompt: text.trim() + "\n本段职责：呈现全片最强的动作或情绪变化，保持角色和场景连续，不重复前段画面。" },
        { title: "收束", seconds: 15, prompt: text.trim() + "\n本段职责：完成动作结果并留下稳定尾帧，构图和视线为下一步剪辑或片尾收束服务。" },
    ] };
}

export function filmWorkflowPlan(snapshot: CanvasAgentSnapshot, proposal: CanvasProposal, id: string,
    config: { videoModel: string; vquality?: string; videoShot?: string; size?: string }) {
    const workflow = parseFilmWorkflow(proposal.text);
    const shots = (workflow.shots || []).filter(shot => typeof shot.prompt === "string" && shot.prompt.trim()).map((shot, index) => ({
        title: shot.title?.trim() || ("镜" + (index + 1)),
        prompt: shot.prompt!.trim(),
        seconds: [15, 20, 30].includes(Number(shot.seconds)) ? Number(shot.seconds) : 15,
    }));
    if (!shots.length) throw new Error("没有可用的分镜，无法拆分视频。");
    const { x, y, k } = snapshot.viewport;
    const origin = { x: (80 - x) / k, y: (120 - y) / k };
    const scriptId = id + "-script", storyboardId = id + "-storyboard";
    const ops: CanvasAgentOp[] = [
        { type: "add_node", id: scriptId, nodeType: "text", title: "剧本 · " + (workflow.title || "长视频"), position: origin,
            width: 420, height: 260, metadata: { content: workflow.script?.trim() || proposal.text, status: "success" } },
        { type: "add_node", id: storyboardId, nodeType: "text", title: "分镜文案视图", position: { x: origin.x + 480, y: origin.y },
            width: 420, height: 300, metadata: { content: shots.map((shot, i) => "镜" + (i + 1) + " · " + shot.title + " · " + shot.seconds + "秒\n" + shot.prompt).join("\n\n"), status: "success" } },
        { type: "connect_nodes", fromNodeId: scriptId, toNodeId: storyboardId },
    ];
    shots.forEach((shot, index) => {
        const videoId = id + "-video-" + (index + 1);
        ops.push({ type: "add_node", id: videoId, nodeType: "config", title: (index + 1) + ". " + shot.title + " · " + shot.seconds + "秒",
            position: { x: origin.x + 960, y: origin.y + index * 290 }, width: 420, height: 240,
            metadata: { prompt: shot.prompt, composerContent: shot.prompt, generationMode: "video", model: config.videoModel,
                count: 1, seconds: String(shot.seconds), vquality: config.vquality, videoShot: config.videoShot,
                size: config.size || "16:9", status: "idle" } });
        ops.push({ type: "connect_nodes", fromNodeId: storyboardId, toNodeId: videoId });
        ops.push({ type: "run_generation", nodeId: videoId, mode: "video", prompt: shot.prompt });
    });
    return { ops, add: { metadata: { model: config.videoModel, seconds: String(shots.reduce((sum, shot) => sum + shot.seconds, 0)) } } };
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
