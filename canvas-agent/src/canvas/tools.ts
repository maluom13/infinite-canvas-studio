import { toolInputSchemas, toolNames, type ToolName } from "./schemas.js";
import type { CanvasNode, CanvasSnapshot } from "./types.js";

/** 判断传入名称是否为已注册的画布工具。 */
export function isToolName(name: unknown): name is ToolName {
    return typeof name === "string" && toolNames.includes(name as ToolName);
}

/** 按工具名称校验并解析调用参数。 */
export function parseToolInput(name: ToolName, input: unknown) {
    return toolInputSchemas[name].parse(input ?? {});
}

/** 压缩画布快照，避免向 Agent 返回过长的节点内容。 */
export function compactCanvasState(state: CanvasSnapshot | null) {
    if (!state) throw new Error("当前没有已连接画布");
    return { ...state, nodes: (state.nodes || []).map(compactNode) };
}

/** 压缩单个画布节点的元数据内容。 */
export function compactNode(node: CanvasNode) {
    const metadata = { ...(node.metadata || {}) };
    if (typeof metadata.content === "string" && metadata.content.length > 240) metadata.content = `${metadata.content.slice(0, 120)}...`;
    return { id: node.id, type: node.type, title: node.title, position: node.position, width: node.width, height: node.height, metadata };
}

/** 计算新节点在当前画布右侧的默认横坐标。 */
export function nextCanvasX(state: CanvasSnapshot | null) {
    const nodes = state?.nodes || [];
    return nodes.length ? Math.max(...nodes.map((node) => node.position.x + node.width)) + 80 : 0;
}

/** 给 Agent 一份稳定、结构化的能力地图，避免只靠系统提示词猜画布用途。 */
export function canvasCapabilities(state: CanvasSnapshot | null) {
    const nodes = state?.nodes || [];
    const counts = nodes.reduce<Record<string, number>>((result, node) => {
        result[node.type] = (result[node.type] || 0) + 1;
        return result;
    }, {});
    return {
        connected: Boolean(state),
        projectId: state?.projectId || "",
        title: state?.title || "",
        nodeCounts: counts,
        workflows: [
            { id: "image", name: "图片生成", entry: "canvas_generate_image", output: "图片节点" },
            { id: "video", name: "视频生成", entry: "canvas_generate_video", output: "视频节点", limits: "单段时长以当前模型返回为准，长视频应先拆分" },
            { id: "film", name: "剧本→分镜→分段视频", entry: "canvas_create_generation_flow", output: "剧本文本、分镜文本和多个视频配置" },
            { id: "audio", name: "配音和音频", entry: "canvas_generate_audio", output: "音频节点" },
            { id: "edit", name: "视频合成", entry: "canvas_get_state", output: "选中多段视频后，可在画布使用一键成片或合成成片" },
            { id: "publish", name: "平台发布准备", entry: "canvas_get_state", output: "标题、简介、标签、封面和平台预览" },
        ],
        referenceRules: [
            "人物图负责身份和外观",
            "场景图负责空间和光线",
            "原视频负责动作顺序、节拍、机位和场景",
            "首帧/尾帧只用于明确的帧连接",
        ],
        executionRules: [
            "先读取画布状态和选中素材，再创建或修改节点",
            "生成任务必须报告阶段和实际结果，未返回媒体不能声称已生成",
            "超过单段上限的视频必须拆段并覆盖总时长",
            "登录、Cookie、令牌和发布确认由用户本人完成",
        ],
        operatorGuide: operatorGuide(state),
    };
}

/**
 * 给第一次接手画布的运营 Agent 的明确工作协议。
 * 这段信息保持为结构化数据，便于 Codex、Claude 或其他 MCP 客户端直接执行。
 */
export function operatorGuide(state: CanvasSnapshot | null) {
    return {
        purpose: "把素材、规划、生成、剪辑和发布连接成可检查的工作流",
        startup: [
            "先启动项目根目录的 Start-InfiniteCanvas.ps1，默认画布地址为 http://127.0.0.1:3010",
            "再启动 canvas-agent，并在画布右上角 Agent 面板填入 Local URL 和 Connect token",
            "连接成功后不要凭源码猜测内容，直接读取当前画布状态",
        ],
        inspectSequence: [
            "canvas_get_operator_guide",
            "canvas_get_capabilities",
            "canvas_get_state",
            "canvas_get_selection",
            "canvas_export_snapshot",
        ],
        routeByMaterial: [
            "原视频 → 先做参考视频拆镜、角色替换或分段复刻",
            "人物图 → 作为人物身份和外观参考，不当作首帧",
            "商品图 → 进入商品广告或真人带货流程",
            "只有文字或空画布 → 先建立剧本和分镜，再创建生成配置",
            "失败配置 → 先读错误、账号、阶段和参数，再决定重试或换账号",
        ],
        operationSequence: [
            "读取画布和选区",
            "确认素材职责、比例、时长、模型和账号额度",
            "写剧本或分镜，给每段设置不同镜头职责",
            "创建或更新配置并连接真实参考节点",
            "用户确认后提交生成",
            "查询生成状态和节点结果，再进入配音、字幕、剪辑或发布准备",
        ],
        boundaries: [
            "外接 Agent 负责理解需求、剧本、分镜和提示词，画布负责媒体读取、账号调度和生成提交",
            "未返回媒体前只能说已提交或生成中，不能说已生成",
            "超过模型单段上限的视频必须拆段后合成",
            "不读取、不导出、不打包 Cookie、令牌、密码和账号文件",
            "发布动作必须由用户确认，实际状态以平台页面为准",
        ],
        current: {
            connected: Boolean(state),
            projectId: state?.projectId || "",
            title: state?.title || "",
            nodeCount: state?.nodes?.length || 0,
            connectionCount: state?.connections?.length || 0,
            selectedNodeCount: state?.selectedNodeIds?.length || 0,
            next: state ? "继续调用 canvas_get_state 和 canvas_get_selection" : "先启动画布并连接 Agent",
        },
    };
}
