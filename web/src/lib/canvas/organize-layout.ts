import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 横向留出连线空间，纵向留白让分支一眼分开。 */
const COLUMN_GAP = 56;
const ROW_GAP = 48;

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
 * 分层（从左到右）排版：
 * - 根节点（没有入边、面积最大的那个）在第一列最上面；
 * - 每一层是一列，按父节点的纵向位置排序，减少连线交叉；
 * - 父节点尽量对齐到子节点中间，同列重叠的往下顺；
 * - 除了显式连线，还认配置节点 prompt 里的 `@[node:id]` 引用。
 *   很多项目只有引用、没有真正的边，不认这个就会把文本当成独立根节点，排得满画布都是。
 */
function organizeLooseLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    const chosen = nodes.filter((node) => (selected.size ? selected.has(node.id) : true) && node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    if (chosen.length < 2) return null;
    const ids = new Set(chosen.map((node) => node.id));
    const byId = new Map(chosen.map((node) => [node.id, node]));
    const area = (node: CanvasNodeData) => Math.max(1, (node.width || 1) * (node.height || 1));
    const children = new Map<string, string[]>(), parents = new Map<string, string[]>();
    const linked = new Set<string>();
    const link = (from: string, to: string) => {
        if (from === to || !ids.has(from) || !ids.has(to)) return;
        const key = `${from}\0${to}`;
        if (linked.has(key)) return;
        linked.add(key);
        children.set(from, [...(children.get(from) || []), to]);
        parents.set(to, [...(parents.get(to) || []), from]);
    };
    for (const edge of connections) link(edge.fromNodeId, edge.toNodeId);
    for (const node of chosen) {
        const text = `${node.metadata?.prompt || ""}\n${node.metadata?.composerContent || ""}`;
        for (const match of text.matchAll(/@\[node:([A-Za-z0-9_-]+)\]/g)) link(match[1], node.id);
    }

    const depth = new Map<string, number>();
    // 根：没有入边的节点。面积最大的那个占第一列；其余无入边的节点（文本、素材）
    // 从第二列开始排，否则会和根图挤在同一列，把后面的分支推得很远。
    const roots = chosen.filter((node) => !(parents.get(node.id)?.length)).sort((a, b) => area(b) - area(a));
    roots.forEach((root, index) => depth.set(root.id, index === 0 ? 0 : 1));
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
    const maxKnown = Math.max(0, ...depth.values());
    for (const node of chosen) if (!depth.has(node.id)) depth.set(node.id, maxKnown + 1);
    const maxDepth = Math.max(0, ...depth.values());
    const layers: CanvasNodeData[][] = Array.from({ length: maxDepth + 1 }, () => []);
    for (const node of chosen) layers[depth.get(node.id)!].push(node);
    // 第一列：最大的根在最上面，其余按原来的纵向位置
    layers[0].sort((a, b) => area(b) - area(a) || a.position.y - b.position.y);

    const startTop = Math.min(...chosen.map((node) => node.position.y));
    const left = Math.min(...chosen.map((node) => node.position.x));
    const yOf = new Map<string, number>();
    const stack = (layer: CanvasNodeData[], cursor: { value: number }) => {
        for (const node of layer) {
            yOf.set(node.id, cursor.value);
            cursor.value += node.height + ROW_GAP;
        }
    };
    const topCursor = { value: startTop };
    stack(layers[0], topCursor);
    for (let level = 1; level <= maxDepth; level++) {
        layers[level].sort((a, b) => {
            const center = (node: CanvasNodeData) => {
                const values = (parents.get(node.id) || []).map((id) => yOf.get(id)).filter((value): value is number => value !== undefined);
                const own = byId.get(node.id)!;
                return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length + own.height / 2 : node.position.y;
            };
            return center(a) - center(b) || area(b) - area(a);
        });
        stack(layers[level], { value: startTop });
    }
    // 父节点对齐到子节点中间，再把同列压紧（两轮就够稳定）
    const compact = (layer: CanvasNodeData[]) => {
        let cursor = startTop;
        for (const node of [...layer].sort((a, b) => (yOf.get(a.id) ?? 0) - (yOf.get(b.id) ?? 0))) {
            const y = Math.max(yOf.get(node.id) ?? cursor, cursor);
            yOf.set(node.id, y);
            cursor = y + node.height + ROW_GAP;
        }
    };
    for (let pass = 0; pass < 2; pass++) {
        for (let level = maxDepth - 1; level >= 0; level--) {
            for (const node of layers[level]) {
                const centers = (children.get(node.id) || [])
                    .map((id) => { const y = yOf.get(id); const child = byId.get(id); return y === undefined || !child ? undefined : y + child.height / 2; })
                    .filter((value): value is number => value !== undefined);
                if (centers.length) yOf.set(node.id, centers.reduce((sum, value) => sum + value, 0) / centers.length - node.height / 2);
            }
            compact(layers[level]);
        }
    }

    // 每列按最宽节点对齐
    const columnWidth = layers.map((layer) => Math.max(0, ...layer.map((node) => node.width || 0)));
    const columnX: number[] = [];
    let x = left;
    for (let level = 0; level <= maxDepth; level++) {
        columnX[level] = x;
        x += columnWidth[level] + COLUMN_GAP;
    }
    const positions = new Map<string, { x: number; y: number }>();
    layers.forEach((layer, level) => {
        for (const node of layer) {
            positions.set(node.id, { x: columnX[level] + (columnWidth[level] - (node.width || 0)) / 2, y: yOf.get(node.id) ?? startTop });
        }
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
