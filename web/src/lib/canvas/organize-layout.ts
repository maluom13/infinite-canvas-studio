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

/**
 * 一条链一行：每个「根」自己占一行，子节点顺着连线往右排。
 *
 * 之前按「最长路径深度」分列，问题是：一堆参考图都没有父节点，全挤在第 0 列纵向堆成一摞，
 * 整理完整块画布像被打翻（用户截图里那种重叠、错位）。
 * 现在按根分行：根按原来的上下顺序排，每行的子节点依次往右，行高取该行最高的节点。
 */
/**
 * 按连线排成链：一条链一行，从左到右。
 *
 * 关键处理（前几版踩过的坑）：
 * 1. 一个配置挂多张参考图时，这些参考图都算同一行 —— 第二张参考图会「插到」它孩子左边，
 *    而不是自己另起一行把链劈开；
 * 2. 链与链之间按原来的上下顺序堆叠，绝不重叠；
 * 3. 没有任何连线的散图不动（用户明确说过「我的图被搬走了」）。
 */
function chainLayout(members: CanvasNodeData[], byId: Map<string, CanvasNodeData>, parents: Map<string, string[]>, children: Map<string, string[]>): Block {
    const memberIds = new Set(members.map((node) => node.id));
    const inside = (ids: string[] | undefined) => (ids || []).filter((id) => memberIds.has(id));
    const widthOf = (id: string) => byId.get(id)?.width || 0;
    const heightOf = (id: string) => byId.get(id)?.height || 0;

    const placed = new Map<string, { row: number; x: number }>();
    const rowIds: string[][] = [];

    const shiftRow = (row: number, fromX: number, delta: number) => {
        for (const [id, point] of placed) if (point.row === row && point.x >= fromX) point.x += delta;
    };

    const placeChain = (rootId: string) => {
        const row = rowIds.length;
        rowIds.push([]);
        let x = 0;
        const queue = [rootId];
        while (queue.length) {
            const id = queue.shift()!;
            if (placed.has(id)) continue;
            placed.set(id, { row, x });
            rowIds[row].push(id);
            x += widthOf(id) + COLUMN_GAP;
            for (const child of inside(children.get(id))) if (!placed.has(child)) queue.push(child);
        }
    };

    const roots = members
        .filter((node) => inside(parents.get(node.id)).length === 0)
        .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);

    for (const root of roots) {
        if (placed.has(root.id)) continue;
        // 它的孩子已经被排进某一行：插到孩子左边，保持"参考图 → 配置"的读法
        const childPlaced = inside(children.get(root.id)).find((id) => placed.has(id));
        if (childPlaced) {
            const target = placed.get(childPlaced)!;
            const insertX = target.x - widthOf(root.id) - COLUMN_GAP;
            const row = target.row;
            if (insertX < 0) shiftRow(row, 0, -insertX);
            const x = Math.max(0, insertX);
            shiftRow(row, x, widthOf(root.id) + COLUMN_GAP);
            placed.set(root.id, { row, x });
            rowIds[row].push(root.id);
        } else {
            placeChain(root.id);
        }
    }

    // 环里的节点（从根走不到）单独起一行
    const leftovers = members.filter((node) => !placed.has(node.id));
    if (leftovers.length) {
        const row = rowIds.length;
        rowIds.push([]);
        let x = 0;
        for (const node of leftovers) {
            placed.set(node.id, { row, x });
            rowIds[row].push(node.id);
            x += widthOf(node.id) + COLUMN_GAP;
        }
    }

    // 每行归一化到 x=0，再按行高堆叠
    const cells = new Map<string, { x: number; y: number }>();
    let y = 0, width = 0;
    rowIds.forEach((ids, row) => {
        const minX = Math.min(...ids.map((id) => placed.get(id)!.x));
        let rowRight = 0, rowHeight = 0;
        for (const id of ids) {
            const point = placed.get(id)!;
            const x = point.x - minX;
            cells.set(id, { x, y });
            rowRight = Math.max(rowRight, x + widthOf(id));
            rowHeight = Math.max(rowHeight, heightOf(id));
        }
        width = Math.max(width, rowRight);
        y += rowHeight + ROW_GAP;
    });
    return { width, height: Math.max(0, y - ROW_GAP), cells };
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
    // 链按原来的上下顺序排，主流程（节点多）优先
    const topOf = (members: CanvasNodeData[]) => Math.min(...members.map((node) => node.position.y));
    chains.sort((a, b) => topOf(a) - topOf(b) || b.length - a.length);

    const positions = new Map<string, { x: number; y: number }>();
    let offsetY = 0;
    for (const members of chains) {
        const block = chainLayout(members, byId, parents, children);
        for (const [id, cell] of block.cells) positions.set(id, { x: cell.x, y: offsetY + cell.y });
        offsetY += block.height + ROW_GAP * 2;
    }

    // 整块画布都没有连线时，退化成网格整理（否则点了像没反应）
    if (!chains.length) {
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
    }

    const placedNodes = chosen.filter((node) => positions.has(node.id));
    if (!placedNodes.length) return null;

    // 让链块的包围盒中心和它原来的中心重合：不会整体跳到左上角
    const beforeLeft = Math.min(...placedNodes.map((node) => node.position.x));
    const beforeTop = Math.min(...placedNodes.map((node) => node.position.y));
    const beforeRight = Math.max(...placedNodes.map((node) => node.position.x + node.width));
    const beforeBottom = Math.max(...placedNodes.map((node) => node.position.y + node.height));
    const afterLeft = Math.min(...placedNodes.map((node) => positions.get(node.id)!.x));
    const afterTop = Math.min(...placedNodes.map((node) => positions.get(node.id)!.y));
    const afterRight = Math.max(...placedNodes.map((node) => positions.get(node.id)!.x + node.width));
    const afterBottom = Math.max(...placedNodes.map((node) => positions.get(node.id)!.y + node.height));
    const dx = (beforeLeft + beforeRight) / 2 - (afterLeft + afterRight) / 2;
    const dy = (beforeTop + beforeBottom) / 2 - (afterTop + afterBottom) / 2;
    for (const point of positions.values()) { point.x += dx; point.y += dy; }

    // 散图原地不动，但链块可能正好落在它们身上：整块右移避开（只动链）
    if (singles.length && positions.size) {
        const chain = [...positions];
        const chainLeft = Math.min(...chain.map(([, point]) => point.x));
        const chainRight = Math.max(...chain.map(([id, point]) => point.x + (byId.get(id)?.width || 0)));
        const chainTop = Math.min(...chain.map(([, point]) => point.y));
        const chainBottom = Math.max(...chain.map(([id, point]) => point.y + (byId.get(id)?.height || 0)));
        const singleLeft = Math.min(...singles.map((node) => node.position.x));
        const singleRight = Math.max(...singles.map((node) => node.position.x + (node.width || 0)));
        const singleTop = Math.min(...singles.map((node) => node.position.y));
        const singleBottom = Math.max(...singles.map((node) => node.position.y + (node.height || 0)));
        const apart = chainRight + COLUMN_GAP < singleLeft || singleRight + COLUMN_GAP < chainLeft || chainBottom + ROW_GAP < singleTop || singleBottom + ROW_GAP < chainTop;
        if (!apart) {
            const shift = singleRight + COLUMN_GAP * 2 - chainLeft;
            for (const point of positions.values()) point.x += shift;
        }
    }

    return nodes.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, position: { x: position.x + dx, y: position.y + dy } } : node;
    });
}
