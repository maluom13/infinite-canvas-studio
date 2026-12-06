import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 一行里最多摆几张并行参考图，多的折到下一行。 */
const MAX_REFS_PER_ROW = 5;

/** 横向留出连线空间，纵向留白让每排分开。 */
const COLUMN_GAP = 56;
const ROW_GAP = 48;
const MAX_ROWS = 5;
const GRID_COLUMNS = 6;

export function organizeLayout(nodes: CanvasNodeData[], connections: CanvasConnection[], selected: Set<string>) {
    let result = nodes;
    for (const group of nodes.filter((node) => node.type === CanvasNodeType.Group && (!selected.size || selected.has(node.id)))) {
        const members = result.filter((node) => node.metadata?.groupId === group.id && node.type !== CanvasNodeType.Group);
        if (members.length < 2) continue;
        const local = members.map((node) => ({ ...node, metadata: { ...node.metadata, groupId: undefined } }));
        const arranged = organizeLooseLayout(local, connections);
        if (!arranged) continue;
        const box = getGroupWrapRect(arranged);
        const memberIds = new Set(members.map((node) => node.id));
        const obstacles = selected.size ? result.filter((node) => node.id !== group.id && !memberIds.has(node.id)) : [];
        let left = box.x;
        let obstacle: CanvasNodeData | undefined;
        while ((obstacle = obstacles.find((node) => left < node.position.x + node.width + COLUMN_GAP && left + box.width + COLUMN_GAP > node.position.x && box.y < node.position.y + node.height + COLUMN_GAP && box.y + box.height + COLUMN_GAP > node.position.y))) left = obstacle.position.x + obstacle.width + COLUMN_GAP;
        const dx = left - box.x;
        const positions = new Map(arranged.map((node) => [node.id, { x: node.position.x + dx, y: node.position.y }]));
        result = result.map((node) => node.id === group.id ? { ...node, position: { x: left, y: box.y }, width: box.width, height: box.height } : positions.has(node.id) ? { ...node, position: positions.get(node.id)! } : node);
    }
    if (selected.size && result !== nodes) return result;
    const top = result.filter((node) => !node.metadata?.groupId && (!selected.size || selected.has(node.id)));
    const owners = new Map(result.map((node) => [node.id, node.metadata?.groupId || node.id]));
    const links = connections.map((edge) => ({ ...edge, fromNodeId: owners.get(edge.fromNodeId) || edge.fromNodeId, toNodeId: owners.get(edge.toNodeId) || edge.toNodeId }));
    const laidOut = organizeLooseLayout(top, links);
    if (!laidOut) return result !== nodes ? result : null;
    const positions = new Map(laidOut.map((node) => [node.id, node.position]));
    const offsets = new Map(top.filter((node) => node.type === CanvasNodeType.Group).map((node) => {
        const p = positions.get(node.id)!;
        return [node.id, { x: p.x - node.position.x, y: p.y - node.position.y }];
    }));
    return result.map((node) => {
        const offset = offsets.get(node.metadata?.groupId || "");
        if (offset) return { ...node, position: { x: node.position.x + offset.x, y: node.position.y + offset.y } };
        const position = positions.get(node.id);
        return position ? { ...node, position } : node;
    });
}

/**
 * 按连线排成"一行一条链"，分叉换行：
 * - 一条链从左往右排在同一行；
 * - 一个节点有多个下游（分叉，比如一条源视频喂两条链）时，第一个下游接着本行，其余各起一行，
 *   新行从分叉点的右边开始，看起来是"分叉"而不是交叉；
 * - 多个参考图共用一个配置时，后来的参考图插到配置左边（同一行），不会各占一行。
 */
function chainLayout(members: CanvasNodeData[], byId: Map<string, CanvasNodeData>, parents: Map<string, string[]>, children: Map<string, string[]>, rank: Map<string, number>) {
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
        const available = inside(children.get(id)).filter((child) => !xOf.has(child));
        // 片段同时连到首帧和配置。优先走能带出配置的首帧，忽略布局里的捷径，
        // 否则旧项目先记录的「片段 → 配置」会让首帧自己占一行。
        const siblings = new Set(available);
        const bypassed = new Set<string>(), bridges = new Set<string>();
        for (const child of available) {
            for (const target of children.get(child) || []) {
                if (siblings.has(target) && target !== child) {
                    bridges.add(child);
                    bypassed.add(target);
                }
            }
        }
        const primary = available.filter((child) => !bypassed.has(child));
        const kids = [...primary.filter((child) => bridges.has(child)), ...primary.filter((child) => !bridges.has(child)), ...available.filter((child) => bypassed.has(child))];
        // 只有当"后面的孩子"不是第一个孩子的下游时，才算真分叉、需要换行；
        // 否则（比如 片段 → 首帧 → 配置，同时 片段 → 配置）配置会重复换行，把链劈开。
        kids.forEach((child, index) => {
            if (index === 0) {
                cursor = walk(child, row, cursor);
            } else if (xOf.has(child)) {
                // 它会被第一个孩子的链带出来，不用另起一行
            } else {
                walk(child, nextRow(), x + widthOf(id) + COLUMN_GAP);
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
        .sort((a, b) => sizeOf(b.id) - sizeOf(a.id) || rank.get(a.id)! - rank.get(b.id)!);
    if (!roots.length) roots.push(members[0]);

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
            shiftRow(row, childX, widthOf(root.id) + COLUMN_GAP);
            place(root.id, row, childX);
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
    return positions;
}

function organizeLooseLayout(chosen: CanvasNodeData[], connections: CanvasConnection[]) {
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
    const positions = new Map<string, { x: number; y: number }>();
    let panelX = 0, panelY = 0, panelWidth = 0, rowCount = 0;
    const panels: string[][] = [];
    let panel: string[] = [];
    // 按实际外框组成短行。每行共用列左边界，每层按最高的一组留出空间。
    function tile(groups: string[][], originX = 0) {
        if (!groups.length) return;
        const boxes = groups.map((ids) => {
            const left = Math.min(...ids.map((id) => positions.get(id)!.x));
            const top = Math.min(...ids.map((id) => positions.get(id)!.y));
            const width = Math.max(...ids.map((id) => positions.get(id)!.x + byId.get(id)!.width)) - left;
            const height = Math.max(...ids.map((id) => positions.get(id)!.y + byId.get(id)!.height)) - top;
            return { ids, left, top, width, height };
        });
        // 较宽的流程优先向下放；多个组仍留出横向对照的位置。
        const totalWidth = boxes.reduce((sum, box) => sum + box.width, 0);
        const totalHeight = boxes.reduce((sum, box) => sum + box.height, 0);
        const fitColumns = Math.round(Math.sqrt(boxes.length * (16 / 9) * totalHeight / Math.max(1, totalWidth)));
        const cols = Math.min(Math.ceil(Math.sqrt(boxes.length)), Math.max(boxes.length > 2 ? 2 : 1, fitColumns));
        const widths = Array<number>(cols).fill(0);
        boxes.forEach((box, i) => { widths[i % cols] = Math.max(widths[i % cols], box.width); });
        let y = 0;
        for (let start = 0; start < boxes.length; start += cols) {
            const row = boxes.slice(start, start + cols);
            let x = originX;
            row.forEach((box, col) => {
                for (const id of box.ids) {
                    const point = positions.get(id)!;
                    point.x = x + (point.x - box.left);
                    point.y = y + (point.y - box.top);
                }
                x += widths[col] + COLUMN_GAP * 2;
            });
            y += Math.max(...row.map((box) => box.height)) + ROW_GAP * 2;
        }
    }
    function nextPanel() {
        if (!rowCount) return;
        panels.push(panel);
        panel = [];
        panelX += panelWidth + COLUMN_GAP * 2;
        panelY = panelWidth = rowCount = 0;
    }
    function placeRow(cells: { id: string; x: number }[], extraGap = 0) {
        if (rowCount === MAX_ROWS) nextPanel();
        if (rowCount) panelY += ROW_GAP + extraGap;
        let height = 0;
        for (const cell of cells) {
            const node = byId.get(cell.id)!;
            panel.push(cell.id);
            positions.set(cell.id, { x: panelX + cell.x, y: panelY });
            panelWidth = Math.max(panelWidth, cell.x + node.width);
            height = Math.max(height, node.height);
        }
        panelY += height;
        rowCount++;
    }
    const rank = new Map(chosen.map((node, index) => [node.id, index]));
    for (const members of chains) {
        const cells = chainLayout(members, byId, parents, children, rank);
        const rows = new Map<number, { id: string; x: number }[]>();
        for (const [id, cell] of cells) {
            if (!rows.has(cell.y)) rows.set(cell.y, []);
            rows.get(cell.y)!.push({ id, x: cell.x });
        }
        const isRemake = members.some((node) => node.metadata?.backgroundRemakeId);
        const roots = members.filter((node) => !parents.has(node.id));
        const source = roots.length === 1 ? roots[0] : undefined;
        const mainFile = rows.size > 1 && source &&
            (source.type === CanvasNodeType.Video || source.type === CanvasNodeType.Image || source.type === CanvasNodeType.Audio)
            ? source : undefined;
        if (mainFile || isRemake || (rowCount && rows.size > MAX_ROWS - rowCount)) nextPanel();
        const startX = panelX;
        const firstPanel = panels.length;
        // 主文件独占最左列。行高只由右侧素材决定，高主文件不会撑开第一行。
        const branches = mainFile ? members.filter((node) => node !== mainFile) : [];
        const branchLeft = mainFile ? Math.min(...branches.map((node) => cells.get(node.id)!.x)) : 0;
        let first = true;
        for (const row of rows.values()) {
            if (rowCount === MAX_ROWS) nextPanel();
            const branch = mainFile ? row.filter((cell) => cell.id !== mainFile.id).map((cell) => ({
                ...cell, x: cell.x - branchLeft + (panelX === startX ? mainFile.width + COLUMN_GAP : 0),
            })) : row;
            if (!branch.length) continue;
            placeRow(branch, first ? ROW_GAP : 0);
            first = false;
        }
        if (mainFile || isRemake) {
            nextPanel();
            const parts = panels.splice(firstPanel);
            tile(parts, startX + (mainFile ? mainFile.width + COLUMN_GAP : 0));
            panels.push(members.map((node) => node.id));
        }
        if (mainFile) {
            // 换列后按实际排完的分支外框取中心；各行可以有不同高度。
            const top = Math.min(...branches.map((node) => positions.get(node.id)!.y));
            const bottom = Math.max(...branches.map((node) => positions.get(node.id)!.y + node.height));
            positions.set(mainFile.id, { x: startX, y: (top + bottom - mainFile.height) / 2 });
        }
    }
    const widths = Array.from({ length: GRID_COLUMNS }, () => 0);
    singles.forEach((node, i) => { widths[i % GRID_COLUMNS] = Math.max(widths[i % GRID_COLUMNS], node.width); });
    for (let i = 0; i < singles.length; i += GRID_COLUMNS) {
        let x = 0;
        placeRow(singles.slice(i, i + GRID_COLUMNS).map((node, col) => {
            const cell = { id: node.id, x };
            x += widths[col] + COLUMN_GAP;
            return cell;
        }));
    }

    nextPanel();
    if (panels.length > 1) tile(panels);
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

    return chosen.map((node) => {
        const position = positions.get(node.id);
        return position ? { ...node, position } : node;
    });
}
