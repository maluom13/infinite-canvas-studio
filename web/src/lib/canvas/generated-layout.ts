import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { MAX_BRANCH_NODES_PER_ROW } from "./organize-layout";

type Card = Pick<CanvasNodeData, "id" | "type" | "position" | "width" | "height">;
type Point = Card["position"];

/** 生成结果之间留白；Group 是背景容器，内部卡片才是实际障碍。 */
export const CARD_GAP = 32;
export const VIDEO_NODE_MAX_WIDTH = 420;
export const VIDEO_NODE_MAX_HEIGHT = 420;
export const OUTPUT_OFFSET = 96;
const RESULT_GAP = 64;
const right = (node: Card) => node.position.x + node.width;
const bottom = (node: Card) => node.position.y + node.height;
const center = (node: Card) => ({ x: node.position.x + node.width / 2, y: node.position.y + node.height / 2 });

function obstacles(nodes: readonly Card[], id: string) {
    return nodes.filter((node) => node.id !== id && node.type !== "group" && [node.position.x, node.position.y, node.width, node.height].every(Number.isFinite) && node.width > 0 && node.height > 0);
}

export function generatedCardsOverlap(a: Card, b: Card, gap = 0) {
    return a.position.x < right(b) + gap && right(a) + gap > b.position.x &&
        a.position.y < bottom(b) + gap && bottom(a) + gap > b.position.y;
}

function hit(card: Card, position: Point, occupied: readonly Card[], gap = CARD_GAP) {
    const candidate = { ...card, position };
    return occupied.filter((node) => generatedCardsOverlap(candidate, node, gap));
}

/** 沿现有排列方向跳过实际障碍边缘，而不是按固定尺寸逐格猜测。 */
function sweep(card: Card, start: Point, occupied: readonly Card[], axis: "x" | "y"): Point {
    let position = { ...start };
    for (;;) {
        const blocking = hit(card, position, occupied);
        if (!blocking.length) return position;
        position = axis === "x"
            ? { ...position, x: Math.max(...blocking.map(right)) + RESULT_GAP }
            : { ...position, y: Math.max(...blocking.map(bottom)) + RESULT_GAP };
    }
}

/**
 * 把新结果放到当前来源附近的空位。优先沿已有同类结果的横/竖排列继续；
 * 无同类结果时优先右侧，右侧被占用则尝试下方。只移动新节点。
 * 应在 setNodes(prev => ...) 内调用，使每次并发生成都看到之前插入的占位节点。
 */
export function placeGeneratedResult<T extends Card>(nodes: readonly Card[], result: T, sourceId: string, connections: readonly Pick<CanvasConnection, "fromNodeId" | "toNodeId">[]): T {
    const occupied = obstacles(nodes, result.id);
    const source = nodes.find((node) => node.id === sourceId);
    if (!source) return { ...result, position: sweep(result, result.position, occupied, "x") };
    const connected = new Set(connections.filter((edge) => edge.fromNodeId === sourceId && edge.toNodeId !== sourceId).map((edge) => edge.toNodeId));
    const origin = center(source);
    const siblings = occupied.filter((node) => connected.has(node.id) && node.type === result.type);
    // 横排分镜的最后一镜右侧往往是空的，也应和前几镜一样在本列下方出片。
    const sameRow = (node: Card) => Math.abs(node.position.y - source.position.y) < CARD_GAP;
    const inputs = new Set(connections.filter(edge => edge.toNodeId === sourceId).map(edge => edge.fromNodeId));
    const prompt = source.type === "config" && occupied.find(node => inputs.has(node.id) && node.type === "text" && sameRow(node)
        && right(node) <= source.position.x && source.position.x - right(node) < source.width
        && !connections.some(edge => edge.fromNodeId === node.id && edge.toNodeId !== sourceId));
    const south = { x: prompt ? prompt.position.x : source.position.x, y: Math.max(bottom(source), prompt ? bottom(prompt) : -Infinity) + RESULT_GAP };
    const laneWidth = right(source) - south.x + OUTPUT_OFFSET + VIDEO_NODE_MAX_WIDTH + CARD_GAP;
    const across = source.type === "config" && occupied.some(node => node.id !== sourceId && node.type === "config"
        && sameRow(node) && Math.abs(node.position.x - source.position.x) < laneWidth);
    const distance = (node: Card) => Math.hypot(center(node).x - origin.x, center(node).y - origin.y);
    const anchor = siblings.reduce<Card | undefined>((nearest, node) => !nearest || distance(node) < distance(nearest) ? node : nearest, undefined);
    if (anchor) {
        const vertical = anchor.position.y >= bottom(source) && (anchor.position.x === south.x || Math.abs(center(anchor).x - origin.x) < (anchor.width + source.width) / 2);
        if (!vertical && siblings.length >= MAX_BRANCH_NODES_PER_ROW) {
            // 结果居中缩放会改变左上角，按创建顺序计数，避免同一行被识别成多行。
            const count = siblings.length % MAX_BRANCH_NODES_PER_ROW;
            const row = siblings.slice(-count);
            const start = count === 0
                ? { x: Math.min(...siblings.map(node => node.position.x)), y: Math.max(...siblings.map(bottom)) + RESULT_GAP }
                : { x: Math.max(...row.map(right)) + RESULT_GAP, y: row[0].position.y };
            return { ...result, position: sweep(result, start, occupied, "y") };
        }
        const start = vertical
            ? { x: anchor.position.x, y: bottom(anchor) + RESULT_GAP }
            : { x: right(anchor) + RESULT_GAP, y: anchor.position.y };
        return { ...result, position: sweep(result, start, occupied, vertical ? "y" : "x") };
    }
    const east = { x: right(source) + OUTPUT_OFFSET, y: source.position.y + (source.height - result.height) / 2 };
    if (across && !hit(result, south, occupied).length) return { ...result, position: south };
    if (!hit(result, east, occupied).length) return { ...result, position: east };
    if (!hit(result, south, occupied).length) return { ...result, position: south };
    const x = sweep(result, east, occupied, "x"), y = sweep(result, south, occupied, "y");
    return { ...result, position: distance({ ...result, position: x }) <= distance({ ...result, position: y }) ? x : y };
}

/** 新增一组卡片时可把整组外框作为一个节点避让。已有卡片和其他分镜保持不动。 */
export function avoidResizedResultOverlap<T extends Card>(nodes: readonly Card[], result: T): T {
    const previous = nodes.find(node => node.id === result.id);
    if (previous && result.width <= previous.width && result.height <= previous.height) return result;
    const occupied = obstacles(nodes, result.id);
    if (!hit(result, result.position, occupied).length) return result;
    // 居中放大挤到上方配置或左侧卡片时，先尝试沿原来的左上角展开。
    if (previous && !hit(result, previous.position, occupied).length) return { ...result, position: previous.position };
    const x = sweep(result, result.position, occupied, "x");
    const y = sweep(result, result.position, occupied, "y");
    return { ...result, position: x.x - result.position.x < y.y - result.position.y ? x : y };
}
