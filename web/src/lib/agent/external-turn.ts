import { computeMediaSize, inferMediaScale, inferVideoRatio } from "../media-size";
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

function referenceRole(node: CanvasAgentSnapshot["nodes"][number]) {
    if (node.type === "video") return "原视频时间线、动作节拍、机位和场景参考";
    const title = String(node.title || "");
    if (/角色|人物|人像|三视图|立绘/.test(title)) return "角色身份、外观、服装和配件参考";
    if (/商品|产品|原图|物料|杯|瓶|衣|玩具|食品/.test(title)) return "商品形态、材质和细节参考";
    if (/场景|背景|环境|空间|棚拍|街景/.test(title)) return "场景空间、光线和色调参考";
    return node.type === "image" ? "图片参考，职责需结合标题和用户说明确认" : "文字或配置参考";
}

function canvasCapabilitySummary(snapshot: CanvasAgentSnapshot, selectedNodes: CanvasAgentSnapshot["nodes"]) {
    const allNodes = snapshot.nodes || [];
    const counts = allNodes.reduce<Record<string, number>>((result, node) => {
        result[node.type] = (result[node.type] || 0) + 1;
        return result;
    }, {});
    const selectedTypes = new Set(selectedNodes.map((node) => node.type));
    const hasVideo = selectedTypes.has("video");
    const hasImage = selectedTypes.has("image");
    const hasText = selectedTypes.has("text");
    const hasConfig = selectedTypes.has("config");
    const actions = hasVideo
        ? "参考视频拆镜、角色替换提示、分段复刻、建视频配置、生成视频"
        : hasImage
            ? "参考图生图、首帧生视频、商品广告、建视频配置、生成视频"
            : hasText
                ? "剧本整理、分镜文案、配音台词、建图/视频配置"
                : hasConfig
                    ? "检查配置、补全提示词、核对比例和时长、重试生成"
                    : "写剧本、做分镜、生成图片、生成视频、配音、字幕、时间线合成";
    const countText = Object.entries(counts).map(([type, count]) => `${type}${count}`).join("、") || "空画布";
    return [
        "\n【画布能力与当前工作流】",
        `画布「${snapshot.title || "未命名"}」当前节点统计：${countText}。`,
        `根据当前选中素材，优先可执行：${actions}。`,
        "画布可以把长剧本拆成不超过 15 秒的 Muse 片段，再连接成时间线，并继续处理配音、配乐、字幕和成片导出。",
        "画布可以保存生成账号、排队/生成/完成步骤、参考视频拆解和失败原因，后续应优先读取这些记录再重试。",
        "画布本地负责读取媒体、选择模型、分配 Muse 账号、连接参考素材和提交生成。外接 Agent 只负责理解需求、写剧本/分镜/提示词和提出允许的画布动作。",
        "如果用户要实际修改或生成，先说明准备执行的动作，再返回允许的 canvas_action，不要声称已经完成。",
    ].join("\n");
}

/**
 * 给文字型外接 Agent 的最小画布上下文。
 *
 * 外接接口只接受文字，不能像本地 Agent 那样读取画布媒体的实际像素。
 * 把节点的可验证元数据传进去，可以避免它凭空猜画幅、时长和素材用途，
 * 同时不把 blob 地址、storageKey 或其它本地凭证暴露给远端。
 */
export function externalCanvasContext(snapshot?: CanvasAgentSnapshot) {
    if (!snapshot) return "";
    const selected = new Set(snapshot.selectedNodeIds || []);
    const selectedNodes = snapshot.nodes.filter(node => selected.has(node.id));
    const source = selectedNodes.length ? selectedNodes : snapshot.nodes.slice(-16);
    const nodes = source
        .filter(node => ["image", "video", "text", "config"].includes(String(node.type)))
        .slice(0, 16)
        .map((node, index) => {
            const metadata = node.metadata || {};
            const dimensions = metadata.naturalWidth && metadata.naturalHeight
                ? `${metadata.naturalWidth}×${metadata.naturalHeight}`
                : "未记录尺寸";
            const duration = metadata.durationMs ? `${(Number(metadata.durationMs) / 1000).toFixed(1)}秒` : metadata.seconds ? `${metadata.seconds}秒（目标）` : "未记录时长";
            const rawPrompt = node.type === "text" || node.type === "config"
                ? metadata.prompt || metadata.composerContent || metadata.content || ""
                : metadata.prompt || metadata.composerContent || "";
            const prompt = String(rawPrompt)
                .replace(/(?:blob:|https?:|file:|\/local-|[A-Za-z]:[\\/])[^\s]+/gi, "[本地媒体]")
                .replace(/(?:storageKey|videoTaskId|taskId)\s*[:=：]\s*[^,\s]+/gi, "")
                .trim()
                .slice(0, 520);
            const referenceAnalysis = typeof metadata.referenceAnalysis === "string"
                ? metadata.referenceAnalysis.trim().slice(0, 900)
                : "";
            const account = metadata.generationAccountLabel || metadata.generationAccountId;
            const steps = Array.isArray(metadata.generationSteps)
                ? metadata.generationSteps.map(step => typeof step === "object" && step && "label" in step ? String(step.label) : "").filter(Boolean).slice(-6).join(" → ")
                : "";
            const role = selected.has(node.id) ? "已选参考" : "画布素材";
            return `${index + 1}. ${role} · nodeId=${node.id} · 类型=${node.type} · 标题=${node.title || "未命名"} · 参考职责=${referenceRole(node)} · 尺寸=${dimensions} · 时长=${duration} · 状态=${metadata.status || "未知"}${metadata.model ? ` · 模型=${String(metadata.model).split("::").pop()}` : ""}${account ? ` · 生成账号=${String(account).slice(0, 80)}` : ""}${steps ? ` · 生成步骤=${steps}` : ""}${prompt ? `\n   内容/提示词=${prompt}` : ""}${referenceAnalysis ? `\n   参考素材拆解=${referenceAnalysis}` : ""}`;
        });
    if (!nodes.length) {
        return [canvasCapabilitySummary(snapshot, selectedNodes), "当前没有可引用的图片、视频、文字或配置节点。可以先询问用户目标，再创建剧本、分镜或生成配置。"].join("\n");
    }
    return [
        "\n【当前画布素材上下文】",
        canvasCapabilitySummary(snapshot, selectedNodes),
        selectedNodes.length ? "以下节点是用户主动选中的参考素材，生成时应按类型分工并通过节点引用使用。" : "用户没有主动选中素材，以下是当前画布最近的素材，仅可作为背景线索。",
        ...nodes,
        "外接 Agent 只能读取以上文字元数据，不能直接看视频像素。不得声称已经逐帧看过视频。需要视觉判断时，应先说明限制，并优先让用户选中素材交给画布本地视觉流程反推。",
    ].join("\n");
}

// 模型只能提议操作，节点 ID、模型和连线均由画布本地决定。
export function agentInput(lines: ChatLine[], snapshot?: CanvasAgentSnapshot): ChatLine[] {
    const instruction = [
        "你是画布 Agent。自我介绍时说明自己能协助画布创作和提交生成任务。普通问答请直接回答。写提示词、改文案、拆分镜时用 <draft> 和 </draft> 包住最终创作稿，说明和追问留在标签外。不要调用外部工具。",
        "用户明确要实际生成图片、短视频或把内容放入画布时，由画布执行。只返回一条 JSON 提议，必须包含 canvas_action 和 text。",
        "用户要求超过 15 秒的视频（例如 1 分钟）时，必须返回 film_workflow。text 必须是包含 script 和 shots 的 JSON 字符串，shots 每段可以是 1 到 15 秒，合计覆盖 totalSeconds。不要把 60 秒直接作为单个 Muse 视频任务。",
        "用户说先生成剧本、再生成文案视图或分镜、最后生成视频时，也使用 film_workflow，一次把三个阶段放入画布。",
        "当目标是宣传、带货、主播短视频或商业化内容时，先建立一个明确的钩子、主体利益点、动作结果和收束动作。不要堆砌‘大片、电影感、高级、氛围感’等空泛形容词。每个镜头必须写可观察的主体、环境、一个连续动作、机位/景别、光线方向、声音或物理反馈、结尾状态。相邻镜头要改变景别或运镜，但要保持人物、服装、道具、空间方向和光线连续。开头 1 到 2 秒必须出现可理解的动作或结果，不能用空镜头拖时间。",
        "质感要写成拍摄决定而不是形容词。优先写镜头从哪里到哪里、光线落在商品哪条边、手或物体在哪里接触、材质如何受力或反光、声音从哪里来。每段只保留一个主动作，不把推近、环绕、旋转、慢动作同时塞进一个镜头。",
        "当用户给出直播、主播、带货切片或平台参考时，优先学习真实切片的节奏，不要把它改写成空泛广告片。开头 0 到 1 秒保留原片已经发生的表情、手势或物件入画；随后用一句可核实的短句提出问题或结果；中段只展示一个真实互动；结尾保留主播反应或结论。原片已有的直播界面、字幕和声音只在用户要求复刻时保留，禁止凭空增加价格、销量、功效和平台标识。",
        "商业文案只能使用用户提供或画布素材明确可见的商品事实，不得编造功效、参数、销量、价格、品牌背书或使用前后对比。把镜头写成‘看得见的证据’：展示材质、结构、使用动作和结果；缺少证据时用中性描述，并在收尾保留人工核验提示。需要适配平台时分别给出抖音/快手的前三秒钩子、小红书的体验证据、哔哩哔哩的解释性信息和视频号的完整叙事，不改变事实。",
        "film_workflow 的 shots 必须是可执行的中文 JSON。每段都写 title、seconds、prompt。prompt 按‘起势→推进→结果→收束’写清一条完整动作，不复制上一段原文，不把多个互不相关的场景塞进同一段。",
        "有选中的视频时，先把它当作原始时间线和动作参考。有选中的图片时，明确它负责人物外观、商品外观或场景光线中的哪一项。没有真实视频编辑能力时，不承诺逐帧替换或完全复刻，改用诚实的参考生视频方案。",
        "如果素材上下文中出现‘参考素材拆解’，必须把它当作已由画布本地抽帧得到的节奏事实，优先保留其中的原片时长、比例、动作顺序、镜头职责和复刻边界。生成新提示词时逐条落实，不能只复述标题，也不能用‘大片感’等空话覆盖它。",
        "只输出 JSON 提议，不要把 JSON 放进 Markdown 代码块。canvas_action 只能是 generate_video、generate_image、add_text、video_config、image_config、film_workflow。",
        "可用动作 generate_video、generate_image、add_text、video_config、image_config、film_workflow。只建配置时不生成。",
        "结合上文，保留用户指定的时长、比例、主体、动作与画风。text 仅写可直接使用的内容。缺少主题请追问，不能声称已经执行。",
    ].join("\n");
    const compact = compactAgentHistory(lines);
    const context = externalCanvasContext(snapshot);
    return compact.map((line, index) => index === compact.length - 1
        ? { ...line, content: instruction + context + "\n用户本轮消息：\n" + line.content } : line);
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
    return Boolean(match && Number(match[1]) > 15);
}

function videoTimeline(seconds: number) {
    const total = Math.max(1, Math.round(Number(seconds) || 10));
    if (total <= 3) return `0-${total}秒：完成一个有起因、过程和结果的连续动作，最后停稳。`;
    const opening = Math.max(1, Math.round(total * 0.2));
    const result = Math.max(opening + 1, Math.round(total * 0.75));
    return `0-${opening}秒起势，先让主体和空间清楚入画；${opening}-${result}秒推进，一个动作产生可见变化；${result}-${total}秒结果揭示并稳定收束。`;
}

/** 普通单段视频也必须经过导演执行卡，避免只把风格形容词原样交给模型。 */
function promptRatio(text: string, size?: string) {
    const explicit = text.replace(/：/g, ":").match(/(?:^|[^\d])(16:9|9:16|1:1|4:3|3:4|3:2|2:3|21:9)(?!\d)/)?.[1];
    const inferred = explicit || (size ? inferVideoRatio(size) : "auto");
    return inferred === "auto" ? "16:9" : inferred;
}

/** 普通单段视频也必须经过导演执行卡，避免只把风格形容词原样交给模型。 */
export function polishVideoPrompt(text: string, seconds?: string | number, size?: string) {
    const source = text.trim();
    if (!source) return source;
    const total = Math.max(1, Math.min(15, Number(seconds) || 10));
    const ratio = promptRatio(source, size);
    const hasTimeline = /(?:时间轴|起势|推进|结果揭示|稳定收束|\d+\s*[-~至]\s*\d+秒)/.test(source);
    const hasSafety = /不新增(?:人物|角色)|不添加(?:字幕|文字|水印)/.test(source);
    const hasFrame = /严格\s*(?:16:9|9:16|1:1|4:3|3:4|3:2|2:3|21:9)\s*(?:横屏|竖屏|方形)?/.test(source);
    const hasPhysicalProof = /环境压迫|身体微动作|物理反馈|动作声|环境声/.test(source);
    const isLiveCut = /直播|主播|带货|口播|切片|抖音|快手|小红书/.test(source);
    const hasLiveCadence = /直播切片节奏|口播钩子|真实互动/.test(source);
    const additions = [
        !hasFrame && `【画幅与时长】严格 ${ratio} ${ratio === "9:16" || ratio === "3:4" || ratio === "2:3" ? "竖屏" : ratio === "1:1" ? "方形" : "横屏"}画幅，${total}秒，不得擅自改成固定时长或拉伸画面。`,
        !hasTimeline && `【时间轴】${videoTimeline(total)}`,
        "【导演执行卡】主体、环境、一个连续动作、明确景别或机位、主光方向、动作声或环境声、最后停留画面都要可拍摄可验证。镜头移动只为揭示新信息，主体动作清楚时保持机位稳定。",
        !hasPhysicalProof && "【质感证据】每段至少写出一处环境压迫细节、一个身体微动作和一个声音或视觉母题。用受力、反光、摩擦、影子或声音说明真实感，不使用‘大片感、高级感、电影感’替代拍摄决定。",
        isLiveCut && !hasLiveCadence && "【直播切片节奏】0-1秒保留原片已经发生的表情、手势或物件入画；1-3秒用一句可核实的短句提出问题或结果；3-7秒只展示一个真实互动；最后给出主播已有的反应或结论。保持原片的直播感，不把切片改写成空泛广告片，不新增价格、销量、功效或平台标识。",
        "【连续性】若有原视频参考，原视频负责动作顺序、节拍、机位和场景。若有角色图，角色图只负责身份、脸型、发型和服装。除目标替换项外，保留原视频的动作、背景、道具、光线、构图和时长，不重新编造剧情。",
        "【字幕与发布】模型画面不生成字幕、贴纸、Logo 或水印。字幕、标题和平台安全区由画布后期统一处理，人物脸部和商品主体避开底部交互区。",
        !hasSafety && "【画面边界】不新增未提供的人物、服装、道具、品牌标识、字幕、文字和水印，不改变参考素材的主体外观、空间方向与画幅比例。",
    ].filter(Boolean);
    return additions.length ? `${source}\n${additions.join("\n")}` : source;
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

const directorBeats = [
    { title: "开场钩子", duty: "先用一个能立即看懂的动作或结果建立注意力", shot: "中景或广角先交代主体和空间，主体完成一个起势动作，结尾停在即将发生变化的瞬间" },
    { title: "动作推进", duty: "让主体利益点或核心动作真正发生", shot: "切到中近景跟随主体完成一条连续动作，保留清楚的受力、移动或材质变化，结尾留下可见反馈" },
    { title: "结果揭示", duty: "把前面动作带来的变化拍清楚", shot: "用近景或细节特写展示结果、产品细节或情绪反应，光线方向和空间关系延续前段，结尾给出明确证据" },
    { title: "记忆点收束", duty: "用一个可剪辑的收尾让观众记住主题", shot: "回到稳定中景或有控制的拉远，主体完成收束动作并保持最终姿态，声音回落，最后一帧干净可接片尾" },
];

function fallbackFilmShots(script: string, totalSeconds = 60): FilmShot[] {
    const safeTotal = Math.max(1, Number(totalSeconds) || 60);
    const count = Math.max(1, Math.ceil(safeTotal / 15));
    const base = safeTotal / count;
    return Array.from({ length: count }, (_, index) => {
        const beat = directorBeats[index] || directorBeats[directorBeats.length - 1];
        const seconds = index === count - 1 ? Math.max(1, Math.round(safeTotal - base * index)) : Math.max(1, Math.round(base));
        return {
            title: beat.title,
            seconds,
            prompt: `${script.trim()}\n【本段职责】${beat.duty}。\n【可拍摄执行】${beat.shot}。只保留一个主动作，沿用同一人物、服装、道具、空间方向和光线方向，不添加字幕、文字、水印或未提供的角色。`,
        };
    });
}

function normalizeFilmShots(workflow: FilmWorkflow, source: string, size?: string): FilmShot[] {
    const raw = (workflow.shots || []).filter(shot => typeof shot.prompt === "string" && shot.prompt.trim());
    if (!raw.length) return fallbackFilmShots(workflow.script?.trim() || source, Number(workflow.totalSeconds) || 60);
    const base = workflow.script?.trim() || source.trim();
    const seen = new Set<string>();
    return raw.map((shot, index) => {
        const beat = directorBeats[index] || directorBeats[directorBeats.length - 1];
        const prompt = shot.prompt!.trim();
        const signature = prompt.replace(/\s+/g, "").slice(0, 280);
        const duplicate = seen.has(signature);
        seen.add(signature);
        const hasDuty = /本段职责|镜头职责|开场钩子|动作推进|结果揭示|收束/.test(prompt);
        const directed = hasDuty && !duplicate ? prompt : `${duplicate ? base : prompt}\n【本段职责】${beat.duty}。\n【连续性要求】${beat.shot}。${base && !duplicate ? `承接总剧本：${base}` : ""}`;
        return {
            title: shot.title?.trim() || beat.title,
            seconds: shot.seconds,
            prompt: polishVideoPrompt(directed, Number(shot.seconds) || 15, size),
        };
    });
}

export function parseFilmWorkflow(text: string): FilmWorkflow {
    try {
        const raw = text.trim();
        const value = JSON.parse(raw) as FilmWorkflow;
        if (Array.isArray(value.shots) && value.shots.length && typeof value.script === "string") return value;
    } catch { /* 旧模型返回自然语言时走安全兜底 */ }
    return { totalSeconds: 60, title: "分段成片", script: text.trim(), shots: fallbackFilmShots(text.trim(), 60) };
}

export function filmWorkflowPlan(snapshot: CanvasAgentSnapshot, proposal: CanvasProposal, id: string,
    config: { videoModel: string; vquality?: string; videoShot?: string; size?: string }, refs: string[] = []) {
    const workflow = parseFilmWorkflow(proposal.text);
    const shots = normalizeFilmShots(workflow, proposal.text, config.size).map((shot, index) => ({
        title: shot.title?.trim() || ("镜" + (index + 1)),
        prompt: shot.prompt!.trim(),
        seconds: Math.max(1, Math.min(15, Number(shot.seconds) || 15)),
    }));
    if (!shots.length) throw new Error("没有可用的分镜，无法拆分视频。");
    // 模型偶尔会返回超过 Muse 上限的镜头或漏掉尾段。按总剧本补齐，确保长视频真正覆盖目标时长。
    const targetSeconds = Math.max(1, Number(workflow.totalSeconds) || shots.reduce((sum, shot) => sum + shot.seconds, 0));
    let plannedSeconds = shots.reduce((sum, shot) => sum + shot.seconds, 0);
    while (plannedSeconds < targetSeconds) {
        const index = shots.length;
        const beat = directorBeats[index] || directorBeats[directorBeats.length - 1];
        const seconds = Math.min(15, targetSeconds - plannedSeconds);
        shots.push({
            title: beat.title,
            seconds,
            prompt: polishVideoPrompt(`${workflow.script?.trim() || proposal.text}\n【本段职责】${beat.duty}。\n【连续性要求】${beat.shot}。`, seconds, config.size),
        });
        plannedSeconds += seconds;
    }
    if (plannedSeconds > targetSeconds) {
        let excess = plannedSeconds - targetSeconds;
        for (let i = shots.length - 1; i >= 0 && excess > 0; i--) {
            const keep = Math.max(1, shots[i].seconds - excess);
            excess -= shots[i].seconds - keep;
            shots[i].seconds = keep;
        }
    }
    const referenceIds = [...new Set(refs)].filter(ref => snapshot.nodes.some(node => node.id === ref && (node.type === "image" || node.type === "video")));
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
            metadata: { prompt: referenceIds.length ? [...referenceIds.map(ref => "@[node:" + ref + "]"), shot.prompt].join("\n") : shot.prompt,
                composerContent: referenceIds.length ? [...referenceIds.map(ref => "@[node:" + ref + "]"), shot.prompt].join("\n") : shot.prompt,
                generationMode: "video", model: config.videoModel, videoMode: referenceIds.length ? "reference" : undefined,
                count: 1, seconds: String(shot.seconds), vquality: config.vquality, videoShot: config.videoShot,
                size: config.size || "16:9", status: "idle" } });
        ops.push({ type: "connect_nodes", fromNodeId: storyboardId, toNodeId: videoId });
        referenceIds.forEach(fromNodeId => ops.push({ type: "connect_nodes", fromNodeId, toNodeId: videoId }));
        ops.push({ type: "run_generation", nodeId: videoId, mode: "video", prompt: referenceIds.length ? [...referenceIds.map(ref => "@[node:" + ref + "]"), shot.prompt].join("\n") : shot.prompt });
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
        if (mode === "video") {
            const polished = polishVideoPrompt(prompt, settings.seconds, settings.size);
            add.metadata.prompt = add.metadata.composerContent = polished;
            if (action.startsWith("generate_")) ops.push({ type: "run_generation", nodeId: id, mode, prompt: polished });
        } else if (action.startsWith("generate_")) {
            ops.push({ type: "run_generation", nodeId: id, mode, prompt });
        }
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
