import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/**
 * 横向保持紧凑、纵向多留白：行与行要能一眼分开，列与列只需要不粘连。
 * 之前 80/80 太散（整块太宽），后来压到 40/40 又糊成一块，这里取中间值。
 */
const COLUMN_GAP = 48;
const ROW_GAP = 64;
const SECTION_GAP = 200;
/** 每列最多排几行，满了向右换一列。竖排 6 个大约是一屏能扫完的长度，太长就得一直往下滚。 */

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
 * 按连线做「树状」排布：根节点（通常是最先放进来、面积最大的那张图/文本）在最左边，
 * 它指向的节点向右展开；同一个父节点的分支上下排开，父节点对齐到分支的中间。
 *
 * 以前是按「文本列 / 配置列 / 结果列」硬套表格：一条链还好，多条分支会排成两大块，
 * 连线横跨半个画布，看不出谁是谁的分支。
 */
function organizeLooseLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    const chosen = nodes.filter((node) => (selected.size ? selected.has(node.id) : true) && node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    if (chosen.length < 2) return null;
    const ids = new Set(chosen.map((node) => node.id));
    const byId = new Map(chosen.map((node) => [node.id, node]));
    const area = (node: CanvasNodeData) => Math.max(1, (node.width || 1) * (node.height || 1));
    const children = new Map<string, string[]>(), parents = new Map<string, string[]>();
    for (const edge of connections) {
        if (!ids.has(edge.fromNodeId) || !ids.has(edge.toNodeId) || edge.fromNodeId === edge.toNodeId) continue;
        children.set(edge.fromNodeId, [...(children.get(edge.fromNodeId) || []), edge.toNodeId]);
        parents.set(edge.toNodeId, [...(parents.get(edge.toNodeId) || []), edge.fromNodeId]);
    }
    // 分支按子树大小排，粗的那一支放上面，读起来更顺
    const subtreeSize = new Map<string, number>();
    const measure = (id: string, seen: Set<string>): number => {
        if (subtreeSize.has(id)) return subtreeSize.get(id)!;
        if (seen.has(id)) return 0;
        seen.add(id);
        const total = 1 + (children.get(id) || []).reduce((sum, child) => sum + measure(child, seen), 0);
        subtreeSize.set(id, total);
        return total;
    };
    for (const node of chosen) measure(node.id, new Set());
    for (const [id, list] of children) children.set(id, [...new Set(list)].sort((a, b) => (subtreeSize.get(b) || 0) - (subtreeSize.get(a) || 0)));

    // 根：没有入边的节点。多个根时面积最大的排最前，符合「最大头的在最前面」。
    let roots = chosen.filter((node) => !(parents.get(node.id)?.length)).sort((a, b) => area(b) - area(a));
    if (!roots.length) roots = [[...chosen].sort((a, b) => area(b) - area(a))[0]];

    // 深度：从根出发的最长路径（迭代松弛，能容忍交叉边和小环）
    const depth = new Map<string, number>();
    for (const root of roots) depth.set(root.id, 0);
    for (let pass = 0; pass < chosen.length; pass++) {
        let changed = false;
        for (const [from, list] of children) {
            const fromDepth = depth.get(from);
            if (fromDepth === undefined) continue;
            for (const child of list) {
                const next = fromDepth + 1;
                if ((depth.get(child) ?? -1) < next) { depth.set(child, next); changed = true; }
            }
        }
        if (!changed) break;
    }

    const startTop = Math.min(...chosen.map((node) => node.position.y));
    const left = Math.min(...chosen.map((node) => node.position.x));
    const positions = new Map<string, { x: number; y: number }>();
    const columnOf = new Map<string, number>();
    let cursor = startTop;
    const placed = new Set<string>();

    const place = (id: string, stack: Set<string>): { top: number; bottom: number } => {
        const node = byId.get(id);
        if (!node) return { top: cursor, bottom: cursor };
        placed.add(id);
        columnOf.set(id, depth.get(id) ?? 0);
        stack.add(id);
        const kids = (children.get(id) || []).filter((child) => !stack.has(child) && !placed.has(child));
        if (!kids.length) {
            const y = cursor;
            positions.set(id, { x: 0, y });
            cursor += node.height + ROW_GAP;
            stack.delete(id);
            return { top: y, bottom: y + node.height };
        }
        const spans = kids.map((child) => place(child, stack));
        const top = spans[0].top, bottom = spans[spans.length - 1].bottom;
        const y = (top + bottom) / 2 - node.height / 2;
        positions.set(id, { x: 0, y });
        stack.delete(id);
        return { top: Math.min(top, y), bottom: Math.max(bottom, y + node.height) };
    };

    roots.forEach((root, index) => {
        if (index > 0) cursor += SECTION_GAP;
        place(root.id, new Set());
    });
    // 环里或没连到根的节点：放到最后一列，别丢
    for (const node of [...chosen].sort((a, b) => area(b) - area(a))) {
        if (placed.has(node.id)) continue;
        const maxDepth = Math.max(0, ...columnOf.values());
        depth.set(node.id, maxDepth + 1);
        columnOf.set(node.id, maxDepth + 1);
        positions.set(node.id, { x: 0, y: cursor });
        cursor += node.height + ROW_GAP;
        placed.add(node.id);
    }

    // 每一列按该列最宽的节点对齐；父节点在垂直方向已经居中到分支之间。
    const maxDepth = Math.max(0, ...columnOf.values());
    const columnWidth: number[] = Array.from({ length: maxDepth + 1 }, () => 0);
    chosen.forEach((node) => {
        const column = columnOf.get(node.id) ?? 0;
        columnWidth[column] = Math.max(columnWidth[column], node.width || 0);
    });
    const columnX: number[] = [];
    let x = left;
    for (let column = 0; column <= maxDepth; column++) {
        columnX[column] = x;
        x += columnWidth[column] + COLUMN_GAP;
    }
    chosen.forEach((node) => {
        const position = positions.get(node.id);
        if (!position) return;
        const column = columnOf.get(node.id) ?? 0;
        positions.set(node.id, { x: columnX[column] + (columnWidth[column] - (node.width || 0)) / 2, y: position.y });
    });

    // 排完后整体平移，让整理前后的包围盒中心重合：否则内容会从原位置整体跳到左上角。
    const placedNodes = nodes.filter((node) => positions.has(node.id));
    if (!placedNodes.length) return null;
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
