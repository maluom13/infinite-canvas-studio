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
 * 分层布局：连线方向从左到右，同层内按「父节点位置」排序，尽量减少交叉。
 *
 * 以前是把节点按访问顺序塞进 6 列网格：同一条链会被拆到不同行，连线横穿整块画布
 * （截图里那种乱）。现在改成：
 * - 每条独立的链单独排：深度 = 最长路径，同层纵向堆叠，父子尽量对齐；
 * - 多条链按「货架」往右排，放不下才换行，不会留一大片空白；
 * - 完全没连线的孤立节点最后统一排成网格，不掺进流程里。
 */
const SHELF_MAX_WIDTH = 2600;

type Block = { width: number; height: number; cells: Map<string, { x: number; y: number }> };

function layeredBlock(members: CanvasNodeData[], byId: Map<string, CanvasNodeData>, parents: Map<string, string[]>, children: Map<string, string[]>): Block {
    const memberIds = new Set(members.map((node) => node.id));
    const inside = (ids: string[] | undefined) => (ids || []).filter((id) => memberIds.has(id));

    // 1) 深度：最长路径（Kahn 拓扑），有环时退回「父节点最大深度 + 1」
    const indegree = new Map<string, number>();
    for (const node of members) indegree.set(node.id, inside(parents.get(node.id)).length);
    const depth = new Map<string, number>();
    const queue = members.filter((node) => (indegree.get(node.id) || 0) === 0).map((node) => node.id);
    if (!queue.length) {
        const seed = [...members].sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0))[0];
        queue.push(seed.id);
    }
    for (const id of queue) if (!depth.has(id)) depth.set(id, 0);
    const pending = [...queue];
    while (pending.length) {
        const id = pending.shift()!;
        const level = depth.get(id) || 0;
        for (const next of inside(children.get(id))) {
            depth.set(next, Math.max(depth.get(next) ?? 0, level + 1));
            const left = (indegree.get(next) || 1) - 1;
            indegree.set(next, left);
            if (left <= 0) pending.push(next);
        }
    }
    for (const node of members) {
        if (depth.has(node.id)) continue;
        const levels = inside(parents.get(node.id)).map((id) => depth.get(id) ?? 0);
        depth.set(node.id, levels.length ? Math.max(...levels) + 1 : 0);
    }

    // 2) 分列 + 同列排序（父节点越靠上越靠上）
    const maxDepth = Math.max(0, ...members.map((node) => depth.get(node.id)!));
    const columns: string[][] = Array.from({ length: maxDepth + 1 }, () => []);
    for (const node of members) columns[depth.get(node.id)!].push(node.id);
    const orderIndex = new Map<string, number>();
    columns.forEach((column, level) => {
        if (level === 0) {
            column.sort((a, b) => (byId.get(a)!.position.y || 0) - (byId.get(b)!.position.y || 0));
        } else {
            const barycenter = (id: string) => {
                const levels = inside(parents.get(id)).map((parent) => orderIndex.get(parent) ?? 0);
                return levels.length ? levels.reduce((sum, value) => sum + value, 0) / levels.length : 0;
            };
            column.sort((a, b) => barycenter(a) - barycenter(b));
        }
        column.forEach((id, index) => orderIndex.set(id, index));
    });

    // 3) 列宽取该列最大节点宽；列内纵向堆叠，最后整列上下居中
    const columnWidth = columns.map((column) => Math.max(0, ...column.map((id) => byId.get(id)!.width || 0)));
    const columnHeight = (column: string[]) => column.reduce((sum, id) => sum + (byId.get(id)!.height || 0), 0) + Math.max(0, column.length - 1) * ROW_GAP;
    const height = Math.max(0, ...columns.map(columnHeight));
    const cells = new Map<string, { x: number; y: number }>();
    let x = 0;
    columns.forEach((column, level) => {
        const offset = (height - columnHeight(column)) / 2;
        let y = offset;
        for (const id of column) {
            const node = byId.get(id)!;
            cells.set(id, { x: x + (columnWidth[level] - (node.width || 0)) / 2, y });
            y += (node.height || 0) + ROW_GAP;
        }
        x += columnWidth[level] + COLUMN_GAP;
    });
    return { width: Math.max(0, x - COLUMN_GAP), height, cells };
}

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

    // 连通分量：有关联的算一条链，完全孤立的单独收
    const seen = new Set<string>();
    const chains: CanvasNodeData[][] = [], singles: CanvasNodeData[] = [];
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
        if (members.length > 1) chains.push(members);
        else singles.push(members[0] ?? node);
    }
    const weight = (members: CanvasNodeData[]) => members.reduce((sum, node) => sum + Math.max(1, (node.width || 1) * (node.height || 1)), 0);
    chains.sort((a, b) => weight(b) - weight(a));

    const positions = new Map<string, { x: number; y: number }>();

    if (!chains.length) {
        // 整块画布没有连线，全是散图：还是按网格排一遍，否则「自动整理」什么都不会发生
        const columns = Math.min(6, singles.length);
        const columnWidth = Array.from({ length: columns }, (_, column) => Math.max(0, ...singles.filter((_, index) => index % columns === column).map((node) => node.width || 0)));
        let y = 0;
        for (let index = 0; index < singles.length; index += columns) {
            const row = singles.slice(index, index + columns);
            const rowHeight = Math.max(0, ...row.map((node) => node.height || 0));
            let x = 0;
            row.forEach((node, column) => {
                positions.set(node.id, { x: x + (columnWidth[column] - (node.width || 0)) / 2, y });
                x += columnWidth[column] + COLUMN_GAP;
            });
            y += rowHeight + ROW_GAP;
        }
    } else {
        // 货架式摆放：从左往右，放不下换行；同一行高度取最高的一条链
        let cursorX = 0, cursorY = 0, shelfHeight = 0;
        for (const members of chains) {
            const block = layeredBlock(members, byId, parents, children);
            if (cursorX > 0 && cursorX + block.width > SHELF_MAX_WIDTH) {
                cursorX = 0;
                cursorY += shelfHeight + ROW_GAP * 2;
                shelfHeight = 0;
            }
            for (const [id, cell] of block.cells) positions.set(id, { x: cursorX + cell.x, y: cursorY + cell.y });
            cursorX += block.width + COLUMN_GAP * 2;
            shelfHeight = Math.max(shelfHeight, block.height);
        }
        // 没连线的节点保持原位：以前会把它们收到底部网格，用户会觉得「我的图被搬走了」。
        // 它们不参与下面的整体平移，视图也会以被排过的连线块为准。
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
