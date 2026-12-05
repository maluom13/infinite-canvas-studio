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
 * 按「原来的行」整理：先按 y 把节点分成人眼看到的几排，每排内按 x 排序、等距铺开，
 * 排与排之间保持原有上下顺序。
 *
 * 为什么不用图论分层（试过两版都不行）：
 * - 按深度分列 + 从顶部堆叠 → 一堆参考图全挤成一列竖条，整理后像被打翻；
 * - 每个根一行 → 一个配置有两张参考图时链被劈成两行。
 * 用户要的其实是「把我已经摆好的东西排整齐」，不是「重新算一遍拓扑」。
 */
function rowsBlock(members: CanvasNodeData[], byId: Map<string, CanvasNodeData>): Block {
    const rows: CanvasNodeData[][] = [];
    const sorted = [...members].sort((a, b) => a.position.y - b.position.y);
    for (const node of sorted) {
        const row = rows[rows.length - 1];
        // 纵向中心落在上一排的范围里（或紧邻）就算同一排
        const center = node.position.y + (node.height || 0) / 2;
        const sameRow = row && row.some((other) => {
            const top = other.position.y, bottom = other.position.y + (other.height || 0);
            return center > top - ROW_GAP && center < bottom + ROW_GAP;
        });
        if (sameRow) row.push(node);
        else rows.push([node]);
    }

    const cells = new Map<string, { x: number; y: number }>();
    let y = 0, width = 0;
    for (const row of rows) {
        row.sort((a, b) => a.position.x - b.position.x);
        let x = 0, rowHeight = 0;
        for (const node of row) {
            cells.set(node.id, { x, y });
            x += (node.width || 0) + COLUMN_GAP;
            rowHeight = Math.max(rowHeight, node.height || 0);
        }
        width = Math.max(width, x - COLUMN_GAP);
        y += rowHeight + ROW_GAP;
    }
    return { width, height: Math.max(0, y - ROW_GAP), cells };
}

function organizeLooseLayout(nodes: CanvasNodeData[], _connections: CanvasConnection[], selected: Set<string>) {
    const chosen = nodes.filter((node) => (selected.size ? selected.has(node.id) : true) && node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    if (chosen.length < 2) return null;
    const byId = new Map(chosen.map((node) => [node.id, node]));

    const positions = new Map<string, { x: number; y: number }>();
    const block = rowsBlock(chosen, byId);
    for (const [id, cell] of block.cells) positions.set(id, { x: cell.x, y: cell.y });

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
