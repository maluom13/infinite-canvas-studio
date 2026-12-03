import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 横向留出连线空间，纵向留白让分支一眼分开。 */
const COLUMN_GAP = 56;
const ROW_GAP = 48;
/** 两条互不相干的流程之间留更大的空，避免看起来像同一张图的两个分支。 */
const BLOCK_GAP = 160;
/** 单块最大宽度：超了就折到下一行带，避免长链画布被拉成一条细带。 */
const FLOW_MAX_WIDTH = 2400;
/** 折行后行带之间的间距。 */
const BAND_GAP = 140;
/** 没有连线的散落素材：横向排成几行，不再被拉成一条长竖列。 */
const LOOSE_GAP = 40;
const LOOSE_ROW_WIDTH = 2600;

export function organizeLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    let result = nodes;
    for (const group of nodes.filter((node) => node.type === CanvasNodeType.Group && (!selected.size || selected.has(node.id)))) {
        const members = result.filter((node) => node.metadata?.groupId === group.id && node.type !== CanvasNodeType.Group);
        if (members.length < 2) continue;
        const local = members.map((node) => ({ ...node, metadata: { ...node.metadata, groupId: undefined } }));
        const arranged = organizeLooseLayout(local, connections, new Set());
        if (!arranged) continue;
        const box = getGroupWrapRect(arranged);
        const memberIds = new Set(members.map((node) => node.id));
        const obstacles = result.filter((node) => node.id !== group.id && !memberIds.has(node.id));
        let dx = 0;
        let obstacle: CanvasNodeData | undefined;
        while ((obstacle = obstacles.find((node) => box.x + dx < node.position.x + node.width + COLUMN_GAP && box.x + dx + box.width + COLUMN_GAP > node.position.x && box.y < node.position.y + node.height + COLUMN_GAP && box.y + box.height + COLUMN_GAP > node.position.y))) dx = obstacle.position.x + obstacle.width + COLUMN_GAP - box.x;
        const positions = new Map(arranged.map((node) => [node.id, { x: node.position.x + dx, y: node.position.y }]));
        result = result.map((node) => node.id === group.id ? { ...node, position: { x: box.x + dx, y: box.y }, width: box.width, height: box.height } : positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node);
    }
    const loose = organizeLooseLayout(result, connections, selected);
    return loose || (result !== nodes ? result : null);
}

type Box = { x: number; y: number; width: number; height: number };

/**
 * 先按「是否连在一起」把节点分成若干块，每块各自从左上分层排开，块与块上下错开。
 *
 * 以前所有节点放在同一套列里：两条互不相干的流程会横向穿插（B 的根排在 A 的分支旁边），
 * 没有连线的散落素材又被当成某个分支挤进第二列，把画布拉成一条长竖列。
 * 现在：
 * - 有连线的流程各自成块，按体量从大到小从上往下排；
 * - 完全孤立的素材集中放在最后，横向排成几行；
 * - 块内仍然从左到右分层，父节点对齐子节点中间。
 */
function organizeLooseLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    const chosen = nodes.filter((node) => (selected.size ? selected.has(node.id) : true) && node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    if (chosen.length < 2) return null;
    const ids = new Set(chosen.map((node) => node.id));
    const byId = new Map(chosen.map((node) => [node.id, node]));
    const children = new Map<string, string[]>(), parents = new Map<string, string[]>();
    const adjacent = new Map<string, Set<string>>();
    const linked = new Set<string>();
    const link = (from: string, to: string) => {
        if (from === to || !ids.has(from) || !ids.has(to)) return;
        const key = `${from}\0${to}`;
        if (linked.has(key)) return;
        linked.add(key);
        children.set(from, [...(children.get(from) || []), to]);
        parents.set(to, [...(parents.get(to) || []), from]);
        if (!adjacent.has(from)) adjacent.set(from, new Set());
        if (!adjacent.has(to)) adjacent.set(to, new Set());
        adjacent.get(from)!.add(to);
        adjacent.get(to)!.add(from);
    };
    for (const edge of connections) link(edge.fromNodeId, edge.toNodeId);
    // 很多项目只有 @[node:id] 引用、没有真正的边，不认这个会把文本当成独立根节点。
    // 文本节点的正文在 metadata.content，引用也可能写在里面，一起读。
    for (const node of chosen) {
        const text = [
            node.metadata?.prompt,
            node.metadata?.composerContent,
            node.type === CanvasNodeType.Text ? node.metadata?.content : "",
        ].filter(Boolean).join("\n");
        for (const match of text.matchAll(/@\[node:([A-Za-z0-9_-]+)\]/g)) link(match[1], node.id);
    }

    // 连通分量：连在一起的节点归为一块
    const seen = new Set<string>();
    const flows: CanvasNodeData[][] = [], isolated: CanvasNodeData[] = [];
    for (const node of chosen) {
        if (seen.has(node.id)) continue;
        seen.add(node.id);
        const queue = [node.id];
        const members: CanvasNodeData[] = [];
        while (queue.length) {
            const id = queue.pop()!;
            const current = byId.get(id);
            if (current) members.push(current);
            for (const next of adjacent.get(id) || []) {
                if (!seen.has(next)) { seen.add(next); queue.push(next); }
            }
        }
        if (members.length > 1) flows.push(members); else isolated.push(members[0]);
    }

    const positions = new Map<string, { x: number; y: number }>();
    const extent = (nodes: CanvasNodeData[]) => nodes.reduce((sum, node) => sum + Math.max(1, (node.width || 1) * (node.height || 1)), 0);
    flows.sort((a, b) => extent(b) - extent(a) || b.length - a.length);

    // 每块从 x=0 开始，按块高逐块往下，块之间留大间距
    let cursorY = 0;
    for (const flow of flows) {
        const laid = layoutFlow(flow, children, parents, byId);
        for (const [id, point] of laid.positions) positions.set(id, { x: point.x, y: point.y + cursorY });
        cursorY += laid.height + BLOCK_GAP;
    }

    // 散落素材：横向排，超过一行宽度就换行，不再竖着拉一长条
    if (isolated.length) {
        let x = 0, rowY = cursorY, rowHeight = 0;
        for (const node of [...isolated].sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y)) {
            if (x > 0 && x + node.width > LOOSE_ROW_WIDTH) { rowY += rowHeight + LOOSE_GAP; x = 0; rowHeight = 0; }
            positions.set(node.id, { x, y: rowY });
            x += node.width + LOOSE_GAP;
            rowHeight = Math.max(rowHeight, node.height);
        }
    }

    const placedNodes = chosen.filter((node) => positions.has(node.id));
    if (!placedNodes.length) return null;
    // 排完后整体平移，让整理前后的包围盒中心重合：否则内容会从原位置整体跳到左上角。
    const beforeLeft = Math.min(...chosen.map((node) => node.position.x));
    const beforeTop = Math.min(...chosen.map((node) => node.position.y));
    const beforeRight = Math.max(...chosen.map((node) => node.position.x + node.width));
    const beforeBottom = Math.max(...chosen.map((node) => node.position.y + node.height));
    const afterLeft = Math.min(...placedNodes.map((node) => positions.get(node.id)!.x));
    const afterTop = Math.min(...placedNodes.map((node) => positions.get(node.id)!.y));
    const afterRight = Math.max(...placedNodes.map((node) => positions.get(node.id)!.x + node.width));
    const afterBottom = Math.max(...placedNodes.map((node) => positions.get(node.id)!.y + node.height));
    const dx = (beforeLeft + beforeRight) / 2 - (afterLeft + afterRight) / 2;
    const dy = (beforeTop + beforeBottom) / 2 - (afterTop + afterBottom) / 2;
    return nodes.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, position: { x: position.x + dx, y: position.y + dy } } : node;
    });
}

/**
 * 单块内部：从左到右分层。
 * - 第一列放这一块里面积最大的根，其余无入边的节点堆在它下面；
 * - 每层按父节点纵向位置排序，父节点对齐子节点中点，同层重叠的往下顺；
 * - 环里的节点、没有根能到达的节点补到最后一列，不会丢。
 */
function layoutFlow(flow: CanvasNodeData[], children: Map<string, string[]>, parents: Map<string, string[]>, byId: Map<string, CanvasNodeData>) {
    const ids = new Set(flow.map((node) => node.id));
    const kidsOf = (id: string) => (children.get(id) || []).filter((child) => ids.has(child));
    const parentsOf = (id: string) => (parents.get(id) || []).filter((parent) => ids.has(parent));
    const area = (node: CanvasNodeData) => Math.max(1, (node.width || 1) * (node.height || 1));

    const depth = new Map<string, number>();
    const roots = flow.filter((node) => !parentsOf(node.id).length).sort((a, b) => area(b) - area(a));
    for (const root of roots) depth.set(root.id, 0);
    // 纯环（没有无入边节点）时，从面积最大的那个开始
    if (!roots.length) depth.set([...flow].sort((a, b) => area(b) - area(a))[0].id, 0);
    for (let pass = 0; pass < flow.length; pass++) {
        let changed = false;
        for (const node of flow) {
            const fromDepth = depth.get(node.id);
            if (fromDepth === undefined) continue;
            for (const child of kidsOf(node.id)) {
                const next = fromDepth + 1;
                if ((depth.get(child) ?? -1) < next) { depth.set(child, next); changed = true; }
            }
        }
        if (!changed) break;
    }
    const maxKnown = Math.max(0, ...depth.values());
    for (const node of flow) if (!depth.has(node.id)) depth.set(node.id, maxKnown + 1);
    const maxDepth = Math.max(0, ...depth.values());
    const layers: CanvasNodeData[][] = Array.from({ length: maxDepth + 1 }, () => []);
    for (const node of flow) layers[depth.get(node.id)!].push(node);
    layers[0].sort((a, b) => area(b) - area(a) || a.position.y - b.position.y);

    const yOf = new Map<string, number>();
    const top = 0;
    const stack = (layer: CanvasNodeData[]) => {
        let cursor = top;
        for (const node of layer) { yOf.set(node.id, cursor); cursor += node.height + ROW_GAP; }
    };
    stack(layers[0]);
    for (let level = 1; level <= maxDepth; level++) {
        layers[level].sort((a, b) => {
            const center = (node: CanvasNodeData) => {
                const values = parentsOf(node.id).map((id) => yOf.get(id)).filter((value): value is number => value !== undefined);
                return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length + node.height / 2 : node.position.y;
            };
            return center(a) - center(b) || area(b) - area(a);
        });
        stack(layers[level]);
    }
    const compact = (layer: CanvasNodeData[]) => {
        let cursor = top;
        for (const node of [...layer].sort((a, b) => (yOf.get(a.id) ?? 0) - (yOf.get(b.id) ?? 0))) {
            const y = Math.max(yOf.get(node.id) ?? cursor, cursor);
            yOf.set(node.id, y);
            cursor = y + node.height + ROW_GAP;
        }
    };
    for (let pass = 0; pass < 2; pass++) {
        for (let level = maxDepth - 1; level >= 0; level--) {
            for (const node of layers[level]) {
                const centers = kidsOf(node.id)
                    .map((id) => { const y = yOf.get(id); const child = byId.get(id); return y === undefined || !child ? undefined : y + child.height / 2; })
                    .filter((value): value is number => value !== undefined);
                if (centers.length) yOf.set(node.id, centers.reduce((sum, value) => sum + value, 0) / centers.length - node.height / 2);
            }
            compact(layers[level]);
        }
    }

    const columnWidth = layers.map((layer) => Math.max(0, ...layer.map((node) => node.width || 0)));

    // 折行：一层一列会一直往右排，长链画布最后被拉成一条细带（截图里缩放到 9%，什么都看不清）。
    // 按「宽高比接近 1.6」自动决定每带几列，而不是固定宽度——8 个节点和 50 个节点都要能看。
    const columnCount = maxDepth + 1;
    const avgColumn = columnWidth.reduce((sum, value) => sum + value, 0) / columnCount + COLUMN_GAP;
    const avgRow = Math.max(...flow.map((node) => node.height || 0), 240) + ROW_GAP;
    // 小图（≤5 列）本来就在一屏里，不折行；长链才折，且每带至少 4 列，避免折得太碎。
    let perBand = columnCount;
    if (columnCount > 5) {
        let bestScore = Number.POSITIVE_INFINITY;
        for (let candidate = 4; candidate <= Math.min(10, columnCount); candidate += 1) {
            const bandCount = Math.ceil(columnCount / candidate);
            const guessWidth = candidate * avgColumn;
            const guessHeight = bandCount * avgRow + (bandCount - 1) * BAND_GAP;
            const score = Math.abs(Math.log(guessWidth / guessHeight) - Math.log(1.6));
            if (score < bestScore) { bestScore = score; perBand = candidate; }
        }
    }
    const bands: number[][] = [];
    for (let level = 0; level < columnCount; level += perBand) {
        bands.push(Array.from({ length: Math.min(perBand, columnCount - level) }, (_, offset) => level + offset));
    }

    const positions = new Map<string, { x: number; y: number }>();
    let bandTop = 0, width = 0;
    for (const band of bands) {
        // 带内保留原来的纵向相对位置，只减去最小 y 对齐到带顶。
        // 不能重新压紧：同一条链的 4 个节点本来都在 y=0，压紧会变成竖着排，带高翻四倍。
        const members = band.flatMap((level) => layers[level]);
        const minY = Math.min(...members.map((node) => yOf.get(node.id) ?? 0));
        const bandY = new Map<string, number>();
        for (const node of members) bandY.set(node.id, (yOf.get(node.id) ?? 0) - minY);
        let x = 0;
        for (const level of band) {
            for (const node of layers[level]) {
                positions.set(node.id, { x: x + (columnWidth[level] - (node.width || 0)) / 2, y: (bandY.get(node.id) ?? 0) + bandTop });
            }
            x += columnWidth[level] + COLUMN_GAP;
        }
        const bandHeight = Math.max(0, ...members.map((node) => (bandY.get(node.id) ?? 0) + node.height));
        bandTop += bandHeight + BAND_GAP;
        width = Math.max(width, x - COLUMN_GAP);
    }
    return { positions, width, height: Math.max(0, bandTop - BAND_GAP) };
}
