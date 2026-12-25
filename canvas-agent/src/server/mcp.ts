import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { workbuddyCanvasResult } from "../agent/workbuddy-input.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { toolDescriptions, toolInputSchemas, toolNames, type ToolName } from "../canvas/schemas.js";
import { AGENT_PROMPT, loadConfig, type CanvasAgentConfig, VERSION } from "../config.js";

type CanvasAgentToolResponse = { ok?: boolean; result?: unknown; error?: string };

/** 启动通过标准输入输出通信的 MCP 服务。 */
export async function startMcpServer() {
    const config = loadConfig(true);
    // WorkBuddy 已从系统提示读取画布说明，避免重复注入。
    const server = new McpServer({ name: "canvas-agent", version: VERSION }, process.env.CANVAS_WORKBUDDY_MCP === "1" ? {} : { instructions: AGENT_PROMPT });
    toolNames.forEach((name) => registerCanvasTool(server, config, name));
    await server.connect(new StdioServerTransport());
}

/** 向 MCP Server 注册单个 Canvas Agent 工具。 */
function registerCanvasTool(server: McpServer, config: CanvasAgentConfig, name: ToolName) {
    const schema = toolInputSchemas[name];
    server.registerTool(name, { description: toolDescriptions[name], inputSchema: schema.shape }, async (input: unknown) => {
        const result = await postCanvasAgentTool(config, name, schema.parse(input));
        const workbuddy = process.env.CANVAS_WORKBUDDY_MCP === "1";
        return { content: [{ type: "text" as const, text: JSON.stringify(workbuddy ? workbuddyCanvasResult(name, result) : result, null, workbuddy ? 0 : 2) }] };
    });
}

/** 将 MCP 工具调用转发到本地 Canvas Agent HTTP 服务。 */
async function postCanvasAgentTool(config: CanvasAgentConfig, name: ToolName, input: unknown) {
    const request = () => fetch(`${config.url}/api/tools`, { method: "POST", headers: { "content-type": "application/json", "x-canvas-agent-token": config.token }, body: JSON.stringify({ name, input }) });
    let res = await request();
    if (res.status === 401) {
        // HTTP Agent 可能刚重启并换了令牌，而 MCP 子进程仍保留旧配置。
        // 只向本机服务读取一次新令牌，再重试当前工具调用，避免把一次轮换
        // 误报成画布不可用，也不让失败请求无限重试。
        try {
            const refreshed = await fetch(`${config.url}/config`, { headers: { "x-canvas-local": "1" } });
            const discovered = await refreshed.json() as { token?: unknown };
            if (refreshed.ok && typeof discovered.token === "string" && discovered.token && discovered.token !== config.token) {
                config.token = discovered.token;
                res = await request();
            }
        } catch {
            // 保留原始 401，下面统一转换成 MCP 工具错误。
        }
    }
    const body = (await res.json()) as CanvasAgentToolResponse;
    if (!body.ok) throw new Error(body.error || "tool call failed");
    return body.result;
}
