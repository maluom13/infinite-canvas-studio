import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 一行里最多摆几张并行参考图，多的折到下一行。 */
const MAX_REFS_PER_ROW = 5;
/** 一列最多堆几排，超过就往右边再开一列，避免一直往下翻。 */
const MAX_ROWS_PER_COLUMN = 12;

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

type Block = { width: number; height: number; rows: number; cells: Map<string, { x: number; y: number }> };

/**
 * 一条链一行：每个「根」自己占一行，子节点顺着连线往右排。
 *
 * 之前按「最长路径深度」分列，问题是：一堆参考图都没有父节点，全挤在第 0 列纵向堆成一摞，
 * 整理完整块画布像被打翻（用户截图里那种重叠、错位）。
 * 现在按根分行：根按原来的上下顺序排，每行的子节点依次往右，行高取该行最高的节点。
 */
/**
 * 按连线排成"一行一条链"，分叉换行：
 * - 一条链从左往右排在同一行；
 * - 一个节点有多个下游（分叉，比如一条源视频喂两条链）时，第一个下游接着本行，其余各起一行，
 *   新行从分叉点的右边开始，看起来是"分叉"而不是交叉；
 * - 多个参考图共用一个配置时，后来的参考图插到配置左边（同一行），不会各占一行。
 */
function chainLayout(members: CanvasNodeData[], byId: Map<string, CanvasNodeData>, parents: Map<string, string[]>, children: Map<string, string[]>): Block {
    const memberIds = new Set(members.map((node) => node.id));
    const inside = (ids: string[] | undefined) => (ids || []).filter((id) => memberIds.has(id));
    const widthOf = (id: string) => byId.get(id)?.width || 0;
    const heightOf = (id: string) => byId.get(id)?.height || 0;

    const xOf = new Map<string, number>();
    const rowOf = new Map<string, number>();
    const rows: string[][] = [];
    let rowCount = 0;

    const place = (id: string, row: number, x: number) => {
        rowOf.set(id, row);
        xOf.set(id, x);
        if (!rows[row]) rows[row] = [];
        rows[row].push(id);
    };
    const shiftRow = (row: number, fromX: number, delta: number) => {
        for (const id of rows[row] || []) if ((xOf.get(id) ?? 0) >= fromX) xOf.set(id, (xOf.get(id) ?? 0) + delta);
    };

    // 返回这一段的右边界
    const walk = (id: string, row: number, x: number): number => {
        if (xOf.has(id)) return (xOf.get(id) ?? 0) + widthOf(id) + COLUMN_GAP;
        place(id, row, x);
        let cursor = x + widthOf(id) + COLUMN_GAP;
        const kids = inside(children.get(id)).filter((child) => !xOf.has(child));
        // 只有当"后面的孩子"不是第一个孩子的下游时，才算真分叉、需要换行；
        // 否则（比如 片段 → 首帧 → 配置，同时 片段 → 配置）配置会重复换行，把链劈开。
        const reachable = (from: string, target: string, seen = new Set<string>()): boolean => {
            if (from === target) return true;
            if (seen.has(from)) return false;
            seen.add(from);
            return inside(children.get(from)).some((child) => reachable(child, target, seen));
        };
        kids.forEach((child, index) => {
            if (index === 0) {
                cursor = walk(child, row, cursor);
            } else if (reachable(kids[0], child)) {
                // 它会被第一个孩子的链带出来，不用另起一行
            } else {
                rowCount += 1;
                walk(child, rowCount, x + widthOf(id) + COLUMN_GAP);
            }
        });
        return cursor;
    };

    // 先排"子树最大"的根：这样主干占住第一行，后面的小根（并行参考图）插到它左边，
    // 而不是反过来把主干挤到第二行。
    const subtree = new Map<string, number>();
    const sizeOf = (id: string, seen = new Set<string>()): number => {
        if (subtree.has(id)) return subtree.get(id)!;
        if (seen.has(id)) return 0;
        seen.add(id);
        const total = 1 + inside(children.get(id)).reduce((sum, child) => sum + sizeOf(child, seen), 0);
        subtree.set(id, total);
        return total;
    };
    const roots = members
        .filter((node) => inside(parents.get(node.id)).length === 0)
        .sort((a, b) => sizeOf(b.id) - sizeOf(a.id) || a.position.y - b.position.y || a.position.x - b.position.x);
    if (!roots.length) roots.push([...members].sort((a, b) => a.position.y - b.position.y)[0]);

    const nextRow = () => { const row = rowCount; rowCount += 1; return row; };
    // 同一个配置的参考图最多 5 张一行，超出的折到下一行；记住这个配置的"折行行号"
    const spill = new Map<string, number>();
    const parallelCount = (row: number, childId: string) => (rows[row] || []).filter((id) => inside(children.get(id)).includes(childId)).length;

    for (const root of roots) {
        if (xOf.has(root.id)) continue;
        // 它的孩子已经在某一行：插到孩子左边，保持"参考图 → 配置"的读法
        const childPlaced = inside(children.get(root.id)).find((id) => xOf.has(id));
        if (childPlaced) {
            const row = rowOf.get(childPlaced) ?? 0;
            if (parallelCount(row, childPlaced) >= MAX_REFS_PER_ROW) {
                // 这一行放满 5 张参考图：折到下一行（同一个配置继续用这一行）
                let target = spill.get(childPlaced);
                if (target === undefined || parallelCount(target, childPlaced) >= MAX_REFS_PER_ROW) {
                    target = nextRow();
                    spill.set(childPlaced, target);
                }
                const used = rows[target] || [];
                const x = used.length ? Math.max(...used.map((id) => (xOf.get(id) ?? 0) + widthOf(id) + COLUMN_GAP)) : 0;
                place(root.id, target, x);
                continue;
            }
            const childX = xOf.get(childPlaced) ?? 0;
            let insertX = childX - widthOf(root.id) - COLUMN_GAP;
            if (insertX < 0) { shiftRow(row, 0, -insertX); insertX = 0; }
            shiftRow(row, insertX, widthOf(root.id) + COLUMN_GAP);
            place(root.id, row, insertX);
        } else {
            const fresh = nextRow();
            walk(root.id, fresh, 0);
        }
    }

    // 环里 / 走不到的节点补到新行
    const leftovers = members.filter((node) => !xOf.has(node.id));
    if (leftovers.length) {
        const row = nextRow();
        let x = 0;
        for (const node of leftovers) { place(node.id, row, x); x += widthOf(node.id) + COLUMN_GAP; }
    }

    // 归一化 x（整体左移）并按行高堆叠
    const minX = Math.min(0, ...members.map((node) => xOf.get(node.id) ?? 0));
    const positions = new Map<string, { x: number; y: number }>();
    let y = 0;
    const rowIndices = [...new Set(members.map((node) => rowOf.get(node.id) ?? 0))].sort((a, b) => a - b);
    for (const row of rowIndices) {
        const ids = members.filter((node) => (rowOf.get(node.id) ?? 0) === row).map((node) => node.id);
        const height = Math.max(0, ...ids.map((id) => heightOf(id)));
        for (const id of ids) positions.set(id, { x: (xOf.get(id) ?? 0) - minX, y });
        y += height + ROW_GAP;
    }
    const width = Math.max(0, ...members.map((node) => (xOf.get(node.id) ?? 0) - minX + widthOf(node.id)));
    return { width, height: Math.max(0, y - ROW_GAP), rows: rowIndices.length, cells: positions };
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
    // 每条链是一个块；块从上往下堆，一列最多 12 排，超过就往右边开新的一列
    let cursorX = 0, cursorY = 0, columnWidth = 0, rowsUsed = 0;
    for (const members of chains) {
        const block = chainLayout(members, byId, parents, children);
        if (rowsUsed > 0 && rowsUsed + block.rows > MAX_ROWS_PER_COLUMN) {
            cursorX += columnWidth + COLUMN_GAP * 2;
            cursorY = 0;
            columnWidth = 0;
            rowsUsed = 0;
        }
        for (const [id, cell] of block.cells) positions.set(id, { x: cursorX + cell.x, y: cursorY + cell.y });
        cursorY += block.height + ROW_GAP * 2;
        rowsUsed += block.rows;
        columnWidth = Math.max(columnWidth, block.width);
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
