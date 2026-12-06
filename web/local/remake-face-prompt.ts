export const faceKinds = ["visible", "hood", "mosaic", "blur", "mask", "other", "mixed", "uncertain"] as const;
export type FaceAnalysis = { summary: string; subjects: Array<{ subject: string; kind: typeof faceKinds[number]; detail: string }> };
const instructions: Record<typeof faceKinds[number], string> = {
    visible: "仅复刻原片实际可见的五官，不额外添加头套、口罩或打码。",
    hood: "保留原片头套的颜色、材质、轮廓、开口与覆盖范围；头套随头部运动，不摘下、不透明化，不补出被遮挡的人脸。",
    mosaic: "保留原片面部马赛克的位置、覆盖范围、颗粒效果和强度，随面部运动连续跟踪，不漏出被遮挡五官，不把马赛克改成头套。",
    blur: "保留原片面部模糊遮挡的范围和强度，随面部移动；不锐化、去模糊或补出隐藏五官，不把模糊改成头套。",
    mask: "保留原片面罩或口罩的款式、颜色和遮挡范围，只保留原片可见的面部区域，不摘除遮挡。",
    other: "保留原片实际遮挡物及遮挡关系，不移走遮挡物，不凭空补出隐藏的人脸。",
    mixed: "按参考视频中的时间变化保留每种遮挡状态及出现、消失时机，不把某一帧的遮挡扩展到整段，不擅自增加露脸镜头。",
    uncertain: "仅依据参考视频保留可见内容，不猜测模糊区域下的脸，也不擅自给清晰人脸增加头套或打码。",
};
export function parseFaceAnalysis(value: unknown): FaceAnalysis {
    const data = value as FaceAnalysis;
    // summary 是给"全片基准外观"用的，模型经常只给 subjects。
    // 以前缺 summary 直接判"结果无效"并暂停任务 —— 等于因为少写一句摘要，整段视频不生成。
    // 现在只校验真正必需的 subjects，summary 缺了就从 detail 里拼一句。
    if (!data || !Array.isArray(data.subjects) || data.subjects.some((s) => !s || typeof s.subject !== "string" || !s.subject.trim() || typeof s.detail !== "string" || !faceKinds.includes(s.kind))) {
        throw new Error("人脸遮挡分析结果无效（缺少人物条目或字段不全），未提交视频生成。");
    }
    const summary = typeof data.summary === "string" && data.summary.trim() ? data.summary : deriveSummary(data.subjects, data);
    return { summary, subjects: data.subjects };
}

/** 没有 summary 时，用各人物的可见证据拼一句，够给后续分段当"全片基准外观"。 */
function deriveSummary(subjects: FaceAnalysis["subjects"], data: FaceAnalysis) {
    if (!subjects.length) return "采样帧未见人物，按参考视频的可见内容生成。";
    const looks = subjects.map((item) => `${item.subject}（${kindLabel(item.kind)}）：${item.detail.trim().slice(0, 160)}`).join("；");
    const summaryField = (data as unknown as { summary?: unknown }).summary;
    if (typeof summaryField === "string" && summaryField.trim()) return summaryField;
    return looks;
}

function kindLabel(kind: FaceAnalysis["subjects"][number]["kind"]) {
    const labels: Record<typeof faceKinds[number], string> = {
        visible: "人脸可见",
        hood: "头套",
        mosaic: "马赛克",
        blur: "人为模糊",
        mask: "口罩或面罩",
        other: "其他遮挡",
        mixed: "遮挡状态变化",
        uncertain: "无法判断",
    };
    return labels[kind];
}
/**
 * 遮挡分析的原始输出 → 结构化结果。
 *
 * 为什么不能只 JSON.parse：Codex 经常不守 schema，返回「好的，我只需依据三张采样帧…」
 * 这种带引号的中文说明，或者裹一层 ```json 代码块。以前直接 parse 就抛
 * 「Unexpected token '我' … is not valid JSON」，整段视频卡住不生成。
 * 这里按四级降级：整段 JSON → 代码块 → 文中第一个完整对象 → 把散文当描述用。
 */
export function parseFaceAnalysisText(raw: string): FaceAnalysis {
    const text = String(raw ?? "").trim();
    if (!text) throw new Error("人脸遮挡分析没有返回内容，未提交视频生成。");
    const direct = tryJson(text);
    if (direct) return parseFaceAnalysis(direct);
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced) {
        const inner = tryJson(fenced[1]);
        if (inner) return parseFaceAnalysis(inner);
    }
    const braced = extractFirstObject(text);
    if (braced) {
        const parsed = tryJson(braced);
        if (parsed) return parseFaceAnalysis(parsed);
    }
    // 最后一档：模型只给了描述性中文。宁可带着「按描述保守处理」继续，也不要整段不生成。
    if (/[\u4e00-\u9fa5]{4,}/.test(text)) {
        const detail = text.slice(0, 600);
        if (/没有人物|未出现人物|画面无人|没有人脸/.test(text)) return { summary: detail, subjects: [] };
        return { summary: detail, subjects: [{ subject: "画面中的主要人物", kind: guessKind(text), detail }] };
    }
    throw new Error("人脸遮挡分析结果无效（既不是 JSON 也没有可读描述），未提交视频生成。");
}

function tryJson(value: string): unknown {
    try {
        const parsed = JSON.parse(value.trim());
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
        return null;
    }
}

/** 从带前后缀的文本里抠出第一个括号配平的 JSON 对象。 */
function extractFirstObject(text: string): string {
    const start = text.indexOf("{");
    if (start < 0) return "";
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
        const char = text[index];
        if (inString) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === "\"") inString = false;
            continue;
        }
        if (char === "\"") inString = true;
        else if (char === "{") depth += 1;
        else if (char === "}") {
            depth -= 1;
            if (depth === 0) return text.slice(start, index + 1);
        }
    }
    return "";
}

function guessKind(text: string): FaceAnalysis["subjects"][number]["kind"] {
    if (/马赛克|像素化/.test(text)) return "mosaic";
    if (/口罩|面罩/.test(text)) return "mask";
    if (/头套|头盔|面具|玩偶头/.test(text)) return "hood";
    if (/模糊|虚化|失焦/.test(text)) return "blur";
    if (/贴纸|图案|涂鸦|笑脸|表情包|emoji/i.test(text)) return "other";
    if (/遮挡状态.*变化|有的.*露出|部分.*可见/.test(text)) return "mixed";
    if (/可见|清晰|露出.*五官/.test(text)) return "visible";
    return "uncertain";
}

export type RemakeSegmentContext = { index: number; total: number; start: number; end: number; lookSummary?: string };/**
 * 分段上下文照 masonmosen/muse-video-prompt-skill（MIT）的纪律加：
 * 每段先声明「第几段 / 原片哪几秒」，再要求人物描述全片逐字复用。
 * 逐字复用是防变脸最有效的一条，改写描述是跨段换脸的第一诱因。
 */
export function buildRemakePrompt(base: string, analysis: FaceAnalysis, context?: RemakeSegmentContext) {
    const blocks = [base.trim()];
    if (context) {
        const seconds = Math.max(0, context.end - context.start);
        blocks.push(`【本段定位】全片共 ${context.total} 段，本段是第 ${context.index + 1} 段，对应原片 ${context.start.toFixed(1)}–${context.end.toFixed(1)} 秒（约 ${Math.round(seconds)} 秒）。延续同一人物、同一场景、同一光线与质感；人物外观与服装描述全片逐字复用，不改写、不增删形容词。`);
        // 基准外观与本段采样完全相同时不重复堆一遍，省 token 也避免模型以为有两套描述。
        const look = context.lookSummary?.trim();
        if (context.index > 0 && look && look !== analysis.summary.trim()) blocks.push(`【全片基准外观（逐字复用，勿改写）】${look}`);
        // 段间衔接：随附上一段最后一帧，动作/人物/光线必须接得上，不要重新起范
        if (context.index > 0) {
            blocks.push(`【段间衔接】随附的上一段最后一帧是本段的起点：人物、服装、配饰、发型、光线方向、机位高度和背景陈设必须与它连续，不要重新起范。本段第一帧的动作姿态接续上一段结束姿态；动作方向、速度延续，不跳变、不重置位置。`);
            // 参考图有序编号：先告诉模型哪张图管什么，比只丢两张图强
            blocks.push(`【参考图说明】随附两张静态参考图，按顺序理解：
图1 = 本段首帧，负责本段的构图、景别、服装与人物外观基准；
图2 = 上一段最后一帧，负责与上一段的衔接（姿态、光线、机位、背景陈设）；
两张图冲突时，人物与服装以图1为准，衔接关系以图2为准。`);
        } else {
            blocks.push(`【参考图说明】随附一张静态参考图：图1 = 本段首帧，负责本段的构图、景别、服装与人物外观基准。`);
        }
    }
    blocks.push(`【本段人脸可见性与遮挡约束】\n以下约束优先于上文要求完整展示五官、表情或禁止特效的通用描述：原片已有的头套、面罩、打码和模糊均属于必须保留的原始画面。只能复刻可见区域，不需要展示被遮挡的人脸，不还原、猜测或生成遮挡下的五官。\n采样观察（仅首、中、尾帧，不代表逐帧分析）：${analysis.summary}\n${analysis.subjects.map((s) => `人物定位：${s.subject}\n可见情况：${s.detail}\n复刻要求：${instructions[s.kind]}`).join("\n")}\n同段多人分别遵循各自遮挡状态，不能把某个人的遮挡套到其他人身上。采样之间的变化以参考视频为准；不凭空新增遮挡或露脸镜头。`);
    return blocks.join("\n\n");
}
