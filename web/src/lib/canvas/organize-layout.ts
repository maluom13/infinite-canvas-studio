import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { getGroupWrapRect } from "./canvas-node-geometry";

/** 一行里最多摆几张并行参考图，多的折到下一行。 */
const MAX_REFS_PER_ROW = 5;

/** 横向留出连线空间，纵向留白让每排分开。 */
const COLUMN_GAP = 56;
const ROW_GAP = 48;
const MAX_ROWS = 5;
const GRID_COLUMNS = 6;
/** 单个共享分支最多横向展开的节点数，超过后在该分支内部换行。 */
export const MAX_BRANCH_NODES_PER_ROW = 5;
/** 共享素材挂载很多分支时，每列最多放几条分支，避免画布横向拉成一条长线。 */
const MAX_FANOUT_BRANCHES_PER_COLUMN = 6;
export const MAX_FANOUT_COLUMNS = 3;
const MIN_FANOUT_BRANCHES_FOR_COLUMNS = 12;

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
 * 多参考图共享扇出布局（如智能成片：2~6 位主角/场景图共同连到多个分镜配置，每个配置出 1~4 条候选视频）：
 * - 最左列：共享参考图（出度 >= 2 的根图片/音频节点）纵向整齐排列并相对右侧居中；
 * - 中间列：若有单段专属参考图（如「第 N 段·尾帧」），统一留出左侧插槽，确保所有配置列严格左对齐；
 * - 右侧列：每段一行，同一配置节点下的多条候选视频/图片横向并排展开，不再把一段炸成 4 行或把各段错位。
 */
function sharedFanoutLayout(
    members: CanvasNodeData[],
    byId: Map<string, CanvasNodeData>,
    parents: Map<string, string[]>,
    children: Map<string, string[]>,
    rank: Map<string, number>,
): Map<string, { x: number; y: number }> | null {
    const memberIds = new Set(members.map((node) => node.id));
    const inside = (ids: string[] | undefined) => (ids || []).filter((id) => memberIds.has(id));
    const roots = members
        .filter((node) => inside(parents.get(node.id)).length === 0)
        .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    const sharedRoots = roots.filter(
        (node) =>
            (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) &&
            inside(children.get(node.id)).length >= 2,
    );
    // 主素材前面经常还有一段原视频或导入链。只看“无入边的根”会漏掉
    // 视频 → 画布图片 → 多个配置这种最常见的扇出结构，因此补充识别
    // 直接挂载多个配置的图片/音频节点，即使它本身有一个上游素材。
    for (const node of members) {
        if (sharedRoots.some((root) => root.id === node.id)) continue;
        if ((node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Audio) || inside(children.get(node.id)).length < 2) continue;
        const configChildren = inside(children.get(node.id)).filter((id) => byId.get(id)?.type === CanvasNodeType.Config);
        if (configChildren.length >= 2) sharedRoots.push(node);
    }
    // 以前只处理“至少两张共享参考图”的智能成片。实际画布里更常见的是
    // 一张主素材同时挂十几条配置（换角色、不同风格或多次重试），这种情况
    // 走普通链式布局会把所有配置横向铺开，整理后很难阅读。单一共享根只要
    // 真正挂了两条以上配置，也应使用扇出布局。
    if (!sharedRoots.length) return null;
    // 单视频分叉仍保留原有“主视频左侧、分支按块排”的布局，避免把复刻
    // 流程误判成素材扇出。单张图片/音频作为主素材时才启用新的多分支卡片布局。
    if (sharedRoots.length === 1 && sharedRoots[0].type === CanvasNodeType.Video) return null;

    const sharedIds = new Set(sharedRoots.map((n) => n.id));
    const configs = members
        .filter((node) => node.type === CanvasNodeType.Config && inside(parents.get(node.id)).some((p) => sharedIds.has(p)))
        .sort((a, b) => a.position.y - b.position.y || (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    if (configs.length < 2) return null;

    const placed = new Set<string>(sharedIds);
    const cfgSet = new Set(configs.map((c) => c.id));
    // 共享素材上游的线性输入要和素材保持在同一块左侧，不能在布局末尾
    // 被当成孤立节点再横向堆一次。
    const upstreamByRoot = new Map<string, CanvasNodeData[]>();
    for (const root of sharedRoots) {
        const chain: CanvasNodeData[] = [];
        let cursor = root.id;
        const seenUpstream = new Set<string>();
        while (true) {
            const parentsInside = inside(parents.get(cursor));
            if (parentsInside.length !== 1) break;
            const parent = byId.get(parentsInside[0]);
            if (!parent || seenUpstream.has(parent.id) || cfgSet.has(parent.id) || sharedIds.has(parent.id)) break;
            seenUpstream.add(parent.id);
            chain.push(parent);
            cursor = parent.id;
        }
        if (chain.length) {
            upstreamByRoot.set(root.id, chain);
            chain.forEach((node) => placed.add(node.id));
        }
    }
    const branchRootOwner = new Map<string, string>();
    for (const cfg of configs) {
        for (const child of inside(children.get(cfg.id))) {
            if (!branchRootOwner.has(child)) branchRootOwner.set(child, cfg.id);
        }
    }
    const refColWidth = Math.max(...sharedRoots.map((n) => n.width));

    // 找出挂在某个具体配置上的专属前置素材（如尾帧图）
    const extraRefsByCfg = new Map<string, CanvasNodeData[]>();
    let maxExtraRefWidth = 0;
    for (const cfg of configs) {
        const extras = inside(parents.get(cfg.id))
            .filter((pid) => {
                if (sharedIds.has(pid) || cfgSet.has(pid) || placed.has(pid)) return false;
                // 另一个配置生成的视频也可能反向连到当前配置。它是上一条分支的
                // 结果，不是当前配置的专属参考图，不能被提前占位。
                const candidate = byId.get(pid);
                const generatedByConfig = inside(parents.get(pid)).some((parentId) => byId.get(parentId)?.type === CanvasNodeType.Config);
                return Boolean(candidate && !generatedByConfig);
            })
            .map((pid) => byId.get(pid)!)
            .filter(Boolean);
        if (extras.length) {
            extraRefsByCfg.set(cfg.id, extras);
            const rowW = extras.reduce((sum, n, idx) => sum + n.width + (idx > 0 ? COLUMN_GAP : 0), 0);
            maxExtraRefWidth = Math.max(maxExtraRefWidth, rowW);
            for (const n of extras) placed.add(n.id);
        }
    }

    const cfgX = refColWidth + COLUMN_GAP + (maxExtraRefWidth > 0 ? maxExtraRefWidth + COLUMN_GAP : 0);

    /**
     * 收集某个配置之后的完整分支，而不是只取配置的第一层输出。
     * 拆段复刻会继续连接「片段 → 首帧 → 配置 → 结果」，旧布局把这些后续节点
     * 留到 leftovers，因而在画布底部形成一条很长的横线。
     */
    const branchNodesByCfg = new Map<string, CanvasNodeData[]>();
    const branchExtrasByCfg = new Map<string, CanvasNodeData[]>();
    const branchOwner = new Map<string, string>();
    const collectBranch = (cfgId: string) => {
        const found: CanvasNodeData[] = [];
        const queue = inside(children.get(cfgId)).map((id) => ({ id, depth: 0 }));
        while (queue.length) {
            const current = queue.shift()!;
            const owner = branchOwner.get(current.id);
            const rootOwner = branchRootOwner.get(current.id);
            if (owner && owner !== cfgId) continue;
            if (rootOwner && rootOwner !== cfgId && owner !== cfgId) continue;
            if (sharedIds.has(current.id) || cfgSet.has(current.id) || placed.has(current.id)) continue;
            if (!byId.has(current.id) || branchOwner.has(current.id)) continue;
            branchOwner.set(current.id, cfgId);
            found.push(byId.get(current.id)!);
            for (const child of inside(children.get(current.id))) queue.push({ id: child, depth: current.depth + 1 });
        }
        branchNodesByCfg.set(cfgId, found);

        // 分支中的文字提示词通常是没有入边的根节点，把它放在对应分支前面，
        // 避免提示词被扫到画布底部成为孤立长条。
        const extras: CanvasNodeData[] = [];
        for (const node of found) {
            for (const parentId of inside(parents.get(node.id))) {
                if (sharedIds.has(parentId) || cfgSet.has(parentId) || branchOwner.has(parentId) || placed.has(parentId)) continue;
                const parent = byId.get(parentId);
                if (!parent) continue;
                if (parent.type === CanvasNodeType.Text || inside(parents.get(parentId)).length === 0) {
                    branchOwner.set(parentId, cfgId);
                    extras.push(parent);
                }
            }
        }
        branchExtrasByCfg.set(cfgId, extras);
        for (const node of found) placed.add(node.id);
        for (const node of extras) placed.add(node.id);
    };
    for (const cfg of configs) collectBranch(cfg.id);

    // 把每条分支的原始行切成短行，并用统一列宽对齐不同分支。
    const branchRowsByCfg = new Map<string, CanvasNodeData[][]>();
    const branchWidths: number[] = [];
    for (const cfg of configs) {
        const branch = [cfg, ...(branchNodesByCfg.get(cfg.id) || [])];
        if (branch.length === 1) {
            branchRowsByCfg.set(cfg.id, [[cfg]]);
            branchWidths[0] = Math.max(branchWidths[0] || 0, cfg.width);
            continue;
        }
        const branchMap = chainLayout(branch, byId, parents, children, rank);
        const byRow = new Map<number, CanvasNodeData[]>();
        for (const node of branch) {
            const point = branchMap.get(node.id);
            const row = point?.y ?? 0;
            if (!byRow.has(row)) byRow.set(row, []);
            byRow.get(row)!.push(node);
        }
        const rows: CanvasNodeData[][] = [];
        for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
            const line = byRow.get(row)!.sort((a, b) => (branchMap.get(a.id)?.x || 0) - (branchMap.get(b.id)?.x || 0));
            for (let start = 0; start < line.length; start += MAX_BRANCH_NODES_PER_ROW) rows.push(line.slice(start, start + MAX_BRANCH_NODES_PER_ROW));
        }
        branchRowsByCfg.set(cfg.id, rows);
        for (const row of rows) row.forEach((node, index) => { branchWidths[index] = Math.max(branchWidths[index] || 0, node.width); });
    }
    const branchColumnGap = COLUMN_GAP;

    const positions = new Map<string, { x: number; y: number }>();

    /**
     * 先把每条配置分支做成一个小卡片，再把卡片分列排列。
     * 分支内部仍保持“参考/提示词 → 配置 → 结果”的横向阅读顺序，
     * 分支之间最多六条一列，避免大量配置形成超宽横向长线。
     */
    const branchCards = configs.map((cfg) => {
        placed.add(cfg.id);
        const directExtras = extraRefsByCfg.get(cfg.id) || [];
        const branchExtras = branchExtrasByCfg.get(cfg.id) || [];
        const extras = [...directExtras, ...branchExtras.filter((node) => !directExtras.some((extra) => extra.id === node.id))];
        const rows = branchRowsByCfg.get(cfg.id) || [[cfg]];
        const rowHeights = rows.map((row) => Math.max(...row.map((node) => node.height)));
        const firstRowHeight = Math.max(rowHeights[0] || cfg.height, ...extras.map((node) => node.height));
        const heights = rows.map((_, index) => index === 0 ? firstRowHeight : rowHeights[index]);
        const height = heights.reduce((sum, value) => sum + value, 0) + Math.max(0, heights.length - 1) * ROW_GAP;
        const rowWidths = rows.map((row) => row.reduce((sum, node, index) => sum + (branchWidths[index] || node.width) + (index ? branchColumnGap : 0), 0));
        const extraWidth = extras.reduce((sum, node, index) => sum + node.width + (index ? COLUMN_GAP : 0), 0);
        const width = Math.max(cfgX + Math.max(...rowWidths, 0), refColWidth + COLUMN_GAP + extraWidth);
        return { cfg, extras, rows, heights, width, height };
    });
    const branchColumns = branchCards.length < MIN_FANOUT_BRANCHES_FOR_COLUMNS
        ? 1
        : Math.min(
            MAX_FANOUT_COLUMNS,
            Math.max(1, Math.ceil(branchCards.length / MAX_FANOUT_BRANCHES_PER_COLUMN)),
        );
    const columnWidths = Array<number>(branchColumns).fill(0);
    for (const [index, card] of branchCards.entries()) {
        const column = index % branchColumns;
        columnWidths[column] = Math.max(columnWidths[column], card.width);
    }
    const columnOffsets = columnWidths.map((_, index) =>
        columnWidths.slice(0, index).reduce((sum, width) => sum + width + COLUMN_GAP * 2, 0),
    );
    let y = 0;
    for (let rowStart = 0; rowStart < branchCards.length; rowStart += branchColumns) {
        const rowCards = branchCards.slice(rowStart, rowStart + branchColumns);
        const rowHeight = Math.max(...rowCards.map((card) => card.height));
        for (const [localIndex, card] of rowCards.entries()) {
            const xOffset = columnOffsets[localIndex];
            let localY = y;
            let ex = refColWidth + COLUMN_GAP;
            for (const extra of card.extras) {
                positions.set(extra.id, { x: xOffset + ex, y: localY + (card.heights[0] - extra.height) / 2 });
                ex += extra.width + COLUMN_GAP;
            }
            for (const [rowIndex, row] of card.rows.entries()) {
                const rowHeight = card.heights[rowIndex];
                let x = xOffset + cfgX;
                for (const [column, node] of row.entries()) {
                    const width = branchWidths[column] || node.width;
                    positions.set(node.id, { x, y: localY + (rowHeight - node.height) / 2 });
                    x += width + branchColumnGap;
                }
                localY += rowHeight + ROW_GAP;
            }
        }
        y += rowHeight + ROW_GAP * 2;
    }

    // 其余未归类的连通成员（如最终成片/独立配乐）追加在底部一行，确保零重叠
    const leftovers = members.filter((node) => !placed.has(node.id));
    if (leftovers.length) {
        let lx = cfgX;
        const lh = Math.max(...leftovers.map((n) => n.height));
        for (const node of leftovers) {
            positions.set(node.id, { x: lx, y: y + (lh - node.height) / 2 });
            lx += node.width + COLUMN_GAP;
        }
        y += lh + ROW_GAP;
    }

    const totalRightHeight = Math.max(0, y - ROW_GAP);
    const totalLeftHeight = sharedRoots.reduce((sum, n, idx) => sum + n.height + (idx > 0 ? ROW_GAP : 0), 0);
    let ry = Math.max(0, (totalRightHeight - totalLeftHeight) / 2);
    for (const root of sharedRoots) {
        positions.set(root.id, { x: 0, y: ry });
        ry += root.height + ROW_GAP;
    }
    for (const root of sharedRoots) {
        let x = 0;
        const rootPosition = positions.get(root.id);
        if (!rootPosition) continue;
        const chain = upstreamByRoot.get(root.id) || [];
        for (const upstream of chain) {
            x -= upstream.width + COLUMN_GAP;
            positions.set(upstream.id, {
                x,
                y: rootPosition.y + (root.height - upstream.height) / 2,
            });
        }
    }

    return positions;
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
        // 同镜候选优先横排，超过 5 条时换到下一行。旧逻辑只在候选 <= 5
        // 时走这里，6 条以上会一条一行，自动整理很快变成一条很长的竖列。
        // 候选都是叶子节点，所以换行只需重新使用配置右侧的起点，不会拆散流程。
        if (byId.get(id)?.type === CanvasNodeType.Config && available.length > 1 && available.every(child =>
            !children.has(child) && parents.get(child)?.length === 1 &&
            (byId.get(child)?.type === CanvasNodeType.Image || byId.get(child)?.type === CanvasNodeType.Video))) {
            const startX = cursor;
            let rowCursor = startX;
            for (const [index, child] of available.entries()) {
                if (index > 0 && index % MAX_REFS_PER_ROW === 0) {
                    nextRow();
                    rowCursor = startX;
                }
                rowCursor = walk(child, index < MAX_REFS_PER_ROW ? row : rowCount - 1, rowCursor);
            }
            return Math.max(cursor, rowCursor);
        }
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

/** Keep a TVC shot and all its attempts together, even when several runs share a source. */
function productLayout(
    members: CanvasNodeData[], byId: Map<string, CanvasNodeData>,
    parents: Map<string, string[]>, children: Map<string, string[]>, rank: Map<string, number>,
    connections: CanvasConnection[],
) {
    const ordered = [...members].sort((a,b) => rank.get(a.id)! - rank.get(b.id)!);
    const groups = new Map<string, {index:number; cells:CanvasNodeData[]}[]>();
    const used = new Set<string>();
    const sources = new Set<string>();
    const legacy = new Map<string, Map<number,number>>();
    const quality = (n:CanvasNodeData) => n.metadata?.status === "error" ? 2 : n.metadata?.content ? 0 : 1;
    for (const cfg of ordered) {
        if (cfg.type !== CanvasNodeType.Config) continue;
        const batch = cfg.metadata?.productBatch;
        const frame = (parents.get(cfg.id) || []).map(id=>byId.get(id)!).find(n=>n.type===CanvasNodeType.Image);
        if (!frame) continue;
        const title = /^镜(\d+)·大片首帧/.exec(frame.title);
        const match = /第(\d+)\/(\d+)镜/.exec(frame.metadata?.prompt || "");
        if (!batch && !cfg.metadata?.requiresProductFrame && !title && !(match && /商品摄影/.test(frame.metadata?.prompt || ""))) continue;
        const source = (parents.get(frame.id) || []).find(id=>byId.get(id)?.type===CanvasNodeType.Image);
        if (source) sources.add(source);
        const index = batch?.index ?? Number(match?.[1] || title?.[1] || 0);
        const key = source || "";
        // 老画布没有批次号，同一来源的第 N 次同镜号归入第 N 批。
        const sequence = legacy.get(key) || new Map<number,number>();
        const occurrence = sequence.get(index) || 0;
        if (!batch && index) {
            sequence.set(index, occurrence+1);
            legacy.set(key,sequence);
        }
        const id = JSON.stringify([key,batch?.id ?? occurrence]);
        const outputs = (children.get(cfg.id)||[]).map(cid=>byId.get(cid)!)
            .filter(n=>n.type===CanvasNodeType.Video && !used.has(n.id))
            .sort((a,b)=>quality(a)-quality(b) || rank.get(a.id)!-rank.get(b.id)!);
        const cells = [frame,cfg,...outputs];
        if (used.has(frame.id)) return null;
        for (const n of cells) used.add(n.id);
        if (!groups.has(id)) groups.set(id,[]);
        groups.get(id)!.push({index,cells});
    }
    if (!groups.size) return null;
    const points = new Map<string,{x:number;y:number}>();
    const blocks:CanvasNodeData[][][] = [];
    for (const rows of groups.values()) {
        rows.sort((a,b)=>a.index-b.index);
        const size = Math.ceil(rows.length / Math.ceil(rows.length / MAX_ROWS));
        for(let i=0;i<rows.length;i+=size) blocks.push(rows.slice(i,i+size).map(r=>r.cells));
    }
    const widths:number[] = [];
    for (const block of blocks) for (const row of block) row.forEach((n,i)=>widths[i]=Math.max(widths[i]||0,n.width));
    const blockWidth = widths.reduce((sum,w)=>sum+w+COLUMN_GAP,0);
    const target = Math.ceil(Math.sqrt(blocks.length));
    // 商品批次块不要按平方根盲目铺满横向。保持每层最多约 4 个块，
    // 让 6 批 × 2 块的画布落在 3 列，而不是旧逻辑的 4 列超宽布局。
    const cols = blocks.length > 2 ? Math.max(2, Math.ceil(blocks.length / 4)) : target;
    let y=0;
    for(let i=0;i<blocks.length;i+=cols) {
        let bottom=y;
        blocks.slice(i,i+cols).forEach((block,col)=>{
            let top=y;
            for(const row of block) {
                const height=Math.max(...row.map(n=>n.height));
                let x=col*(blockWidth+2*COLUMN_GAP);
                row.forEach((n,j)=>{
                    points.set(n.id,{x,y:top+(height-n.height)/2});
                    x+=widths[j]+COLUMN_GAP;
                });
                top+=height+ROW_GAP;
            }
            bottom=Math.max(bottom,top-ROW_GAP);
        });
        y=bottom+ROW_GAP*3;
    }
    const center=(y-ROW_GAP*3)/2;
    // Walk the original and any upstream edits backwards, keeping each node unique.
    let left=0;
    let level=[...sources];
    while (level.length) {
        const nodes=level.filter(id=>!used.has(id)).map(id=>byId.get(id)!);
        if (!nodes.length) break;
        left-=Math.max(...nodes.map(n=>n.width))+COLUMN_GAP*2;
        let top=center-(nodes.reduce((sum,n)=>sum+n.height+ROW_GAP,0)-ROW_GAP)/2;
        for(const n of nodes){
            points.set(n.id,{x:left,y:top});
            used.add(n.id);
            top+=n.height+ROW_GAP;
        }
        level=[...new Set(nodes.flatMap(n=>parents.get(n.id)||[]))];
    }
    const rest=ordered.filter(n=>!used.has(n.id));
    if (rest.length) {
        const others=organizeLooseLayout(rest,connections) || rest;
        const x0=Math.min(...others.map(n=>n.position.x));
        const y0=Math.min(...others.map(n=>n.position.y));
        for(const n of others) points.set(n.id,{x:cols*(blockWidth+2*COLUMN_GAP)+n.position.x-x0,y:n.position.y-y0});
    }
    return points;
}

/** 漫剧按镜号排版。共享角色跨镜引用时，不能把被引用的所有镜头合成一个连通块。 */
function storyboardLayout(nodes: CanvasNodeData[], parents: Map<string, string[]>, children: Map<string, string[]>) {
    const configs = nodes.filter(n => n.type === CanvasNodeType.Config);
    if (!configs.some(n => /角色三视图|角色设定|场景图|配音\d/.test(n.title))) return null;
    const byId = new Map(nodes.map(n => [n.id, n]));
    const getNodes = (ids?: string[]) => (ids || []).map(id => byId.get(id)!);
    const shotOf = (title: string) => {
        const match = /(?:分镜|第|配音)\s*0*(\d+)(?!\d)|^0*(\d+)(?=[A-Za-z]?\s|[·｜、])|[（(]0*(\d+)(?=镜|\/)/.exec(title);
        return match ? Number(match[1] || match[2] || match[3]) : undefined;
    };
    const assigned = new Set<string>();
    const rows = configs.map(config => {
        const inputs = getNodes(parents.get(config.id));
        const outputs = getNodes(children.get(config.id)).filter(n => n.type !== CanvasNodeType.Config && !assigned.has(n.id));
        const prompts = inputs.filter(n => n.type === CanvasNodeType.Text && children.get(n.id)?.length === 1 && !parents.has(n.id));
        const cells = [...prompts, config, ...outputs];
        cells.forEach(n => assigned.add(n.id));
        const video = outputs.some(n => n.type === CanvasNodeType.Video);
        const shot = shotOf(config.title) ?? (video ? shotOf(outputs[0]?.title || "") : undefined);
        return { cells, config, shot, video, role: /^角色/.test(config.title) };
    });
    const shots = new Map(rows.filter(r => r.video && r.shot).map(r => [r.config.id, r.shot!]));
    if (new Set(shots.values()).size < 2) return null;
    for (const node of nodes) {
        if (assigned.has(node.id)) continue;
        const targets = children.get(node.id) || [];
        const source = getNodes(parents.get(node.id))[0];
        const upstream = source && rows.find(row => row.cells.includes(source));
        const shot = Math.min(...targets.map(id => shots.get(id) ?? Infinity));
        if (shot === Infinity && upstream && children.get(source.id)?.length === 1) {
            upstream.cells.push(node);
        } else {
            rows.push({ cells: [node], config: node, video: false, role: false,
                shot: Number.isFinite(shot) ? shot : shotOf(node.title) });
        }
    }
    // 每条制作链独占一行，提示词、配置、多个成片分别对齐。没有归属的素材另放在末尾。
    type Row = typeof rows[number];
    const groups = new Map<number, Row[][]>();
    for (const row of rows) {
        const targets = row.cells.flatMap(n => children.get(n.id) || []).map(id => shots.get(id) ?? Infinity);
        const key = row.shot ?? Math.min(...targets);
        const lanes = groups.get(key) ?? [[], [], []];
        lanes[row.role ? 0 : row.video ? 2 : 1].push(row);
        groups.set(key, lanes);
    }
    // 以视频配置为横向锚点。按实际尺寸排素材，不让某镜的多个候选撑宽所有镜头。
    const blocks = [...groups.keys()].sort((a, b) => a - b).map(key => {
        const lanes = groups.get(key)!;
        const lines = Array.from({ length: Math.max(...lanes.map(lane => lane.length)) }, () => [] as CanvasNodeData[]);
        lanes.forEach((lane, index) => {
            const occupied = new Set<number>();
            for (const row of lane) {
                const targets = new Set(row.cells.flatMap(n => children.get(n.id) || []));
                let slot = index === 2 ? -1 : lanes[2].findIndex(video => targets.has(video.config.id));
                if (slot < 0 || occupied.has(slot)) slot = 0;
                while (occupied.has(slot)) slot++;
                occupied.add(slot);
                lines[slot].push(...row.cells);
            }
        });
        const cells: { id: string; x: number; y: number }[] = [];
        let height = 0, left = 0, right = 0;
        lines.forEach((line, i) => {
            const anchor = lanes[2][i]?.config;
            const before = anchor ? line.slice(0, line.indexOf(anchor)) : line;
            let x = -before.reduce((sum, n) => sum + n.width + COLUMN_GAP, 0);
            left = Math.min(left, x);
            for (const n of line) {
                cells.push({ id: n.id, x, y: height });
                x += n.width + COLUMN_GAP;
            }
            right = Math.max(right, x);
            height += Math.max(...line.map(n => n.height)) + ROW_GAP;
        });
        return { cells, left, right, height: height + ROW_GAP };
    });
    // 按实际镜组高度均分，先从上到下再向右。选择横屏全览下能看得最大的方案。
    const total = blocks.reduce((sum, b) => sum + b.height, 0);
    const positions = new Map<string, { x: number; y: number }>();
    let best = Infinity;
    const aspect = 16 / 10;
    const minWidth = Math.min(...blocks.map(b => b.right - b.left));
    for (let count = 1; count <= blocks.length && count * minWidth / aspect < best; count++) {
        let start = 0, remaining = total, x = 0, tallest = 0;
        const columns = [];
        for (let k = count; k > 0; k--) {
            const target = remaining / k;
            let end = start, height = 0, left = 0, right = 0;
            while (end <= blocks.length - k) {
                const b = blocks[end];
                if (end > start && k > 1 && height + b.height / 2 > target) break;
                height += b.height;
                left = Math.min(left, b.left);
                right = Math.max(right, b.right);
                end++;
            }
            columns.push({ start, end, anchor: x - left });
            x += right - left + COLUMN_GAP * 2;
            tallest = Math.max(tallest, height);
            remaining -= height;
            start = end;
        }
        const score = Math.max((x - COLUMN_GAP * 2) / aspect, tallest);
        if (score >= best) continue;
        best = score;
        for (const col of columns) {
            let y = 0;
            for (const b of blocks.slice(col.start, col.end)) {
                for (const cell of b.cells) positions.set(cell.id, { x: col.anchor + cell.x, y: y + cell.y });
                y += b.height;
            }
        }
    }
    const left = Math.min(...nodes.map(n => n.position.x));
    const top = Math.min(...nodes.map(n => n.position.y));
    return nodes.map(n => {
        const p = positions.get(n.id)!;
        return { ...n, position: { x: left + p.x, y: top + p.y } };
    });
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

    const storyboard = storyboardLayout(chosen, parents, children);
    if (storyboard) return storyboard;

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
        const largestWidth = Math.max(...boxes.map((box) => box.width));
        // 当一个主流程已经很宽时，继续把其他流程都放到它右侧会让整张画布
        // 变成横向长廊。此时限制为两列，让主流程和独立素材都能按阅读顺序
        // 浏览，同时保留一定横向对照空间。
        const cols = largestWidth > 4200
            ? 2
            : Math.min(Math.ceil(Math.sqrt(boxes.length)), Math.max(boxes.length > 2 ? 2 : 1, fitColumns));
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
        const sharedCells = productLayout(members, byId, parents, children, rank, connections) ?? sharedFanoutLayout(members, byId, parents, children, rank);
        if (sharedCells) {
            nextPanel();
            for (const [id, point] of sharedCells) {
                panel.push(id);
                positions.set(id, { x: panelX + point.x, y: point.y });
                const node = byId.get(id)!;
                panelWidth = Math.max(panelWidth, point.x + node.width);
            }
            rowCount = MAX_ROWS;
            nextPanel();
            continue;
        }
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
        // 导入图 → 商品原图 → 多镜：把分叉前的公共素材都放在左侧中线。
        const spine = mainFile ? [mainFile] : [];
        if (mainFile && mainFile.type === CanvasNodeType.Image) {
            let head = mainFile;
            while (children.get(head.id)?.length === 1) {
                const child = byId.get(children.get(head.id)![0])!;
                if (child.type !== CanvasNodeType.Image || parents.get(child.id)?.length !== 1 || !children.has(child.id)) break;
                spine.push(child);
                head = child;
            }
        }
        const spineIds = new Set(spine.map(node => node.id));
        const spineWidth = spine.reduce((w, node) => w + node.width + COLUMN_GAP, 0);
        const branches = mainFile ? members.filter((node) => !spineIds.has(node.id)) : [];
        const branchLeft = mainFile ? Math.min(...branches.map((node) => cells.get(node.id)!.x)) : 0;
        const flowRows: { id: string; x: number }[][] = [], pendingRows: typeof flowRows = [];
        const fork = spine.at(-1);
        for (const row of rows.values()) {
            const line = row.filter(cell => !spineIds.has(cell.id)).sort((a,b) => a.x - b.x);
            if (!line.length) continue;
            const leaf = line[0].id;
            if (fork?.type === CanvasNodeType.Image && line.length === 1 && byId.get(leaf)?.type === CanvasNodeType.Image &&
                parents.get(leaf)?.[0] === fork.id && !children.has(leaf)) pendingRows.push(line);
            else flowRows.push(line);
        }
        // 对齐同一流程的首帧、配置及各候选列，列宽按实际最宽的素材计算。
        const columns: number[] = [];
        const regular = mainFile && flowRows.every(line => line[0].x === branchLeft &&
            line.some(cell => byId.get(cell.id)?.type === CanvasNodeType.Config));
        if (regular) for (const line of flowRows) line.forEach((cell, i) => {
            columns[i] = Math.max(columns[i] || 0, byId.get(cell.id)!.width);
        });
        let first = true;
        for (const row of flowRows) {
            if (rowCount === MAX_ROWS) nextPanel();
            let offset = 0;
            const branch = mainFile ? row.map((cell, i) => {
                const x = (regular ? offset : cell.x - branchLeft) + (panelX === startX ? spineWidth : 0);
                offset += (columns[i] || 0) + COLUMN_GAP;
                return { id: cell.id, x };
            }) : row;
            placeRow(branch, first ? ROW_GAP : 0);
            first = false;
        }
        // 待生成的独立首帧按列填充，每两列组成一块，不穿插进已有分镜。
        for (let start = 0; start < pendingRows.length; start += MAX_ROWS * 2) {
            nextPanel();
            const batch = pendingRows.slice(start, start + MAX_ROWS * 2);
            const secondX = COLUMN_GAP + Math.max(...batch.slice(0, MAX_ROWS).map(([cell]) => byId.get(cell.id)!.width));
            for (let i = 0; i < Math.min(MAX_ROWS, batch.length); i++) {
                const line = [{ id: batch[i][0].id, x: 0 }];
                if (batch[i + MAX_ROWS]) line.push({ id: batch[i + MAX_ROWS][0].id, x: secondX });
                placeRow(line);
            }
        }
        if (mainFile || isRemake) {
            nextPanel();
            const parts = panels.splice(firstPanel);
            tile(parts, startX + spineWidth);
            panels.push(members.map((node) => node.id));
        }
        if (mainFile) {
            // 换列后按实际排完的分支外框取中心；各行可以有不同高度。
            const top = Math.min(...branches.map((node) => positions.get(node.id)!.y));
            const bottom = Math.max(...branches.map((node) => positions.get(node.id)!.y + node.height));
            let x = startX;
            for (const node of spine) {
                positions.set(node.id, { x, y: (top + bottom - node.height) / 2 });
                x += node.width + COLUMN_GAP;
            }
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
