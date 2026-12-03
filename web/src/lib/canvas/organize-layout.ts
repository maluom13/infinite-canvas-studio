import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 横向留出连线空间，纵向留白让每排分开。 */
const COLUMN_GAP = 56;
const ROW_GAP = 48;
/** 每排固定放几个节点。 */
const BAND_COLUMNS = 6;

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

/**
 * 排成固定列数的网格：一排 6 个，一排一排往下，行列都对齐。
 *
 * 以前是「先按连通分量分块，每块内部再分层」：画布里有很多条小链时，
 * 每条链各自成一块、上下堆叠，整体被摊得很高很散（截图里缩放到 17%，一堆小块）。
 * 现在不分块，按「从根开始走一遍」的顺序铺格子：同一条链的节点连续，
 * 每 6 个一行，列宽按整列最大宽度对齐、行高按整行最大高度对齐。
 */
function organizeLooseLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    const chosen = nodes.filter((node) => (selected.size ? selected.has(node.id) : true) && node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    if (chosen.length < 2) return null;
    const ids = new Set(chosen.map((node) => node.id));
    const byId = new Map(chosen.map((node) => [node.id, node]));
    const area = (node: CanvasNodeData) => Math.max(1, (node.width || 1) * (node.height || 1));
    const areaOf = (id: string) => area(byId.get(id) || ({ width: 1, height: 1 } as CanvasNodeData));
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
    // 很多项目只有 @[node:id] 引用、没有真正的边，不认这个顺序全乱。
    // 文本节点的正文在 metadata.content，引用也可能写在里面，一起读。
    for (const node of chosen) {
        const text = [
            node.metadata?.prompt,
            node.metadata?.composerContent,
            node.type === CanvasNodeType.Text ? node.metadata?.content : "",
        ].filter(Boolean).join("\n");
        for (const match of text.matchAll(/@\[node:([A-Za-z0-9_-]+)\]/g)) link(match[1], node.id);
    }

    // 连通分量：按体量从大到小，保证主流程排在前面
    const seen = new Set<string>();
    const components: CanvasNodeData[][] = [];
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
        components.push(members);
    }
    const weight = (members: CanvasNodeData[]) => members.reduce((sum, node) => sum + area(node), 0);
    components.sort((a, b) => weight(b) - weight(a));

    // 铺格子的顺序：每条流程从根开始广度优先，关联的节点排在一起
    const ordered: CanvasNodeData[] = [];
    for (const members of components) {
        const memberIds = new Set(members.map((node) => node.id));
        const roots = members.filter((node) => !(parents.get(node.id) || []).some((id) => memberIds.has(id)));
        const queue = (roots.length ? [...roots].sort((a, b) => area(b) - area(a)) : [[...members].sort((a, b) => area(b) - area(a))[0]]).map((node) => node.id);
        const walked = new Set<string>();
        while (queue.length) {
            const id = queue.shift()!;
            if (walked.has(id)) continue;
            walked.add(id);
            const node = byId.get(id);
            if (node) ordered.push(node);
            // 先子后父：一条链顺着走，分叉时大的先走
            const next = [
                ...(children.get(id) || []).sort((a, b) => areaOf(b) - areaOf(a)),
                ...(parents.get(id) || []),
            ];
            for (const related of next) if (memberIds.has(related) && !walked.has(related)) queue.push(related);
        }
        for (const node of members) if (!walked.has(node.id)) ordered.push(node);
    }

    // 每排 6 个切行
    const rows: CanvasNodeData[][] = [];
    for (let index = 0; index < ordered.length; index += BAND_COLUMNS) rows.push(ordered.slice(index, index + BAND_COLUMNS));
    const columnWidth = Array.from({ length: BAND_COLUMNS }, (_, column) => Math.max(0, ...rows.map((row) => row[column]?.width || 0)));
    const rowHeight = rows.map((row) => Math.max(0, ...row.map((node) => node.height || 0)));

    const positions = new Map<string, { x: number; y: number }>();
    let y = 0;
    rows.forEach((row, rowIndex) => {
        let x = 0;
        row.forEach((node, column) => {
            positions.set(node.id, { x: x + (columnWidth[column] - (node.width || 0)) / 2, y });
            x += columnWidth[column] + COLUMN_GAP;
        });
        y += rowHeight[rowIndex] + ROW_GAP;
    });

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
