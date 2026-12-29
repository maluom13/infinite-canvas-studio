import { expect, test } from "bun:test";
import type { CanvasAgentOp, CanvasAgentSnapshot } from "../src/lib/canvas/canvas-agent-ops";
import { avoidResizedResultOverlap, generatedCardsOverlap, placeGeneratedResult } from "../src/lib/canvas/generated-layout";
import type { CanvasNodeData } from "@/types/canvas";

// 初始化真实的节点注册表和画布操作入口，仅替代浏览器语言偏好。
const stubStorage = typeof localStorage === "undefined";
if (stubStorage) Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
const { applyCanvasAgentOps } = await import("../src/lib/canvas/canvas-agent-ops");
const { registerBuiltinNodes } = await import("../src/components/canvas/nodes/builtin-nodes");
if (stubStorage) Reflect.deleteProperty(globalThis, "localStorage");
registerBuiltinNodes();

const empty: CanvasAgentSnapshot = { projectId: "test", title: "", nodes: [], connections: [], selectedNodeIds: [], viewport: { x: 0, y: 0, k: 1 } };
const add = (id: string, nodeType = "text", x?: number, y?: number): CanvasAgentOp => ({ type: "add_node", id, nodeType, title: id, x, y });
const connect = (fromNodeId: string, toNodeId: string): CanvasAgentOp => ({ type: "connect_nodes", fromNodeId, toNodeId });
function checkFree(nodes: CanvasNodeData[]) {
    const cards = nodes.filter(node => node.type !== "group");
    for (const [i, card] of cards.entries()) {
        for (const other of cards.slice(0, i)) expect(generatedCardsOverlap(card, other, 32), card.id + " / " + other.id).toBe(false);
    }
}

test("智能体同一批创建十二镜，按最终连线留位，乱序返回的横竖片保持对齐", () => {
    const before = applyCanvasAgentOps(empty, [add("旧素材", "text", 0, 0)]);
    const ids = Array.from({ length: 12 }, (_, i) => "分镜" + (i + 1));
    const shot = applyCanvasAgentOps(before, [
        ...ids.flatMap(id => [add(id), add(id + "配置", "config")]),
        ...ids.map(id => connect(id, id + "配置")),
        { type: "select_nodes", ids: ["分镜3"] },
    ]);
    expect(shot.nodes[0]).toBe(before.nodes[0]);
    expect(shot.selectedNodeIds).toEqual(["分镜3"]);
    expect(shot.connections.length).toBe(12);
    expect(shot.nodes.length).toBe(25);
    const nodes = [...shot.nodes];
    for (const i of [3, 8, 10, 1, 9, 7, 5, 2, 0, 4, 11, 6]) {
        const prompt = nodes[2 * i + 1], config = nodes[2 * i + 2];
        const video = placeGeneratedResult(nodes, { ...config, id: ids[i] + "成片", type: "video", width: 420, height: 236 }, config.id, shot.connections);
        expect(config.position.y).toBe(prompt.position.y);
        expect(video.position.x).toBe(config.position.x + config.width + 96);
        expect(video.position.y + 118).toBe(config.position.y + 120);
        nodes.push(video);
        if (i % 2) nodes[nodes.length - 1] = avoidResizedResultOverlap(nodes, {
            ...video, width: 236, height: 420, position: { x: video.position.x + 92, y: video.position.y - 92 },
        });
    }
    checkFree(nodes);
});

test("已有排版无冲突则沿用，撞上旧素材时只整体移动新内容，旧节点更新照常生效", () => {
    const layout = [add("提示词", "text", 100, 260), add("配置", "config", 550, 260), connect("提示词", "配置")];
    const current = applyCanvasAgentOps(empty, layout);
    expect(current.nodes.map(n => n.position)).toEqual([{ x: 100, y: 260 }, { x: 550, y: 260 }]);
    const next = applyCanvasAgentOps(current, [add("新提示词", "text", 100, 260), add("新配置", "config", 550, 260), add("配置")]);
    expect(next.nodes.slice(0, 2)).toEqual(current.nodes);
    expect(next.nodes.length).toBe(4);
    expect(next.nodes[3].position.x - next.nodes[2].position.x).toBe(450);
    expect(next.nodes[3].position.y).toBe(next.nodes[2].position.y);
    checkFree(next.nodes);
    const moved = applyCanvasAgentOps(next, [{ type: "update_node", id: "配置", patch: { position: { x: -720, y: 90 } } }]);
    expect(moved.nodes[1].position).toEqual({ x: -720, y: 90 });
});

test("同组卡片避让后仍在组框里，旧素材不动", () => {
    const result = applyCanvasAgentOps(empty, [add("旧素材")]);
    const next = applyCanvasAgentOps(result, [
        add("组", "group"), ...["甲", "乙"].map(id => ({ ...add(id), metadata: { groupId: "组" } })),
    ]);
    const group = next.nodes[1];
    for (const card of next.nodes.slice(2)) {
        expect(card.position.x).toBeGreaterThanOrEqual(group.position.x);
        expect(card.position.y).toBeGreaterThanOrEqual(group.position.y);
        expect(card.position.x + card.width).toBeLessThanOrEqual(group.position.x + group.width);
        expect(card.position.y + card.height).toBeLessThanOrEqual(group.position.y + group.height);
    }
    checkFree(next.nodes);
});

test("智能体逐镜建流程，即使结果还没有回来也不会占用前面分镜的出片位置", () => {
    let board = empty;
    for (let i = 0; i < 15; i++) {
        board = applyCanvasAgentOps(board, [
            add("p" + i, "text", 1000 * i, 0),
            { ...add("c" + i, "config", 1000 * i + 420, 0), type: "add_node", autoPlace: true },
            connect("p" + i, "c" + i),
        ]);
    }
    const nodes = [...board.nodes];
    for (const cfg of board.nodes.filter(n => n.type === "config").reverse()) {
        const result = placeGeneratedResult(nodes, { ...cfg, id: "video-" + cfg.id, type: "video", width: 420, height: 420 }, cfg.id, board.connections);
        expect(result.position.x).toBe(cfg.position.x + cfg.width + 96);
        expect(result.position.y + 210).toBe(cfg.position.y + 120);
        nodes.push(result);
    }
    checkFree(nodes);
    const configs = board.nodes.filter(node => node.type === "config");
    expect(new Set(configs.map(n => n.position.y)).size).toBe(5);
    for (const [i, config] of configs.entries()) {
        expect(config.position.x).toBe(configs[i % 3].position.x);
        expect(config.position.y).toBe(configs[i - i % 3].position.y);
    }
});
