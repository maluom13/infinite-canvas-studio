import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { nodeBounds } from "./canvas-node-geometry";
import { avoidResizedResultOverlap, CARD_GAP, generatedCardsOverlap, OUTPUT_OFFSET, VIDEO_NODE_MAX_HEIGHT, VIDEO_NODE_MAX_WIDTH } from "./generated-layout";
import { MAX_FANOUT_COLUMNS, organizeLayout } from "./organize-layout";

// 逐镜调用只续接最下面一行。回填上方空位会打乱镜号，也会把新片夹进旧项目。
function nextFlowPosition(fixed: CanvasNodeData[]) {
    const occupied = fixed.map(node => {
        if (node.type !== "config") return node;
        const extra = Math.max(0, VIDEO_NODE_MAX_HEIGHT - node.height);
        return {
            ...node, width: node.width + OUTPUT_OFFSET + VIDEO_NODE_MAX_WIDTH, height: node.height + extra,
            position: { x: node.position.x, y: node.position.y - extra / 2 },
        };
    });
    const { left, bottom } = nodeBounds(occupied);
    const last = occupied.findLast(node => node.type === "config");
    const gap = CARD_GAP * 2;
    if (last && last.position.y + last.height >= bottom) {
        const row = occupied.filter(node => node.position.y + node.height + CARD_GAP > last.position.y);
        if (row.filter(node => node.type === "config").length < MAX_FANOUT_COLUMNS) {
            return { x: nodeBounds(row).right + gap, y: last.position.y };
        }
    }
    return { x: left, y: bottom + gap };
}

/** 取得本次所有连线后再排版。已有节点、手动指定的无冲突排版和选区均保留。 */
export function placeAgentBatch(nodes: CanvasNodeData[], connections: CanvasConnection[], added: Set<string>, autoPlace = false) {
    if (!added.size) return nodes;
    const cards = nodes.filter(node => added.has(node.id) && node.type !== "group");
    if (!cards.length) return nodes;
    const fixed = nodes.filter(node => !added.has(node.id) && node.type !== "group");
    const touches = (a: CanvasNodeData, b: CanvasNodeData) => generatedCardsOverlap(a, b, CARD_GAP);
    const crowded = autoPlace || cards.some((a, i) => cards.some((b, j) => j < i && touches(a, b)));
    if (!crowded && !cards.some(a => fixed.some(b => touches(a, b)))) return nodes;

    // 组框跟随成员整体移动，不能把组内卡片单独挪到框外。
    const batch = nodes.filter(node => added.has(node.id));
    const origin = nodeBounds(batch);
    // 自动排版时先给尚未出片的配置留出结果位。只用来量尺寸，不往画布写空节点。
    const hasOutput = new Set(connections.map(edge => edge.fromNodeId));
    const measured = crowded ? batch.map(node => {
        const height = Math.max(node.height, VIDEO_NODE_MAX_HEIGHT);
        if (node.type === "text" && hasOutput.has(node.id)) return { ...node, height };
        if (node.type !== "config" || hasOutput.has(node.id)) return node;
        return { ...node, width: node.width + OUTPUT_OFFSET + VIDEO_NODE_MAX_WIDTH, height };
    }) : batch;
    const arranged = (crowded && organizeLayout(measured, connections, new Set())) || measured;
    const bounds = nodeBounds(arranged);
    const block = {
        id: "", type: "text", position: { x: origin.left, y: origin.top },
        width: bounds.right - bounds.left, height: bounds.bottom - bounds.top,
    };
    const position = autoPlace && fixed.length
        ? nextFlowPosition(fixed)
        : avoidResizedResultOverlap(fixed, block).position;
    const positions = new Map(arranged.map(node => [node.id, node]));
    return nodes.map(node => {
        const next = positions.get(node.id);
        if (!next) return node;
        const size = node.type === "group" ? { width: next.width, height: next.height } : {};
        return { ...node, ...size, position: {
            x: next.position.x - bounds.left + position.x,
            y: next.position.y - bounds.top + position.y + (node.type === "group" ? 0 : (next.height - node.height) / 2),
        } };
    });
}
