import { expect, test } from "bun:test";

import { organizeLayout } from "./organize-layout";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

function node(id: string, type: CanvasNodeType, x: number, y: number, width = 340, height = 240): CanvasNodeData {
    return { id, type, title: id, position: { x, y }, width, height, metadata: {} } as CanvasNodeData;
}

const link = (fromNodeId: string, toNodeId: string): CanvasConnection => ({ id: `${fromNodeId}-${toNodeId}`, fromNodeId, toNodeId } as CanvasConnection);

test("根节点在最左，分支按列右移，父节点对齐到分支中间", () => {
    const nodes = [
        node("root", CanvasNodeType.Image, 0, 0, 480, 320),
        node("textA", CanvasNodeType.Text, 500, 0),
        node("cfgA", CanvasNodeType.Config, 900, 0),
        node("outA", CanvasNodeType.Image, 1300, 0),
        node("textB", CanvasNodeType.Text, 500, 300),
        node("cfgB", CanvasNodeType.Config, 900, 300),
        node("outB", CanvasNodeType.Video, 1300, 300),
    ];
    const links = [
        link("root", "textA"), link("root", "textB"),
        link("textA", "cfgA"), link("cfgA", "outA"),
        link("textB", "cfgB"), link("cfgB", "outB"),
    ];
    const result = organizeLayout(nodes, links, new Set());
    expect(result).not.toBeNull();
    const at = (id: string) => result!.find((item) => item.id === id)!.position;

    // 每一层严格向右，不会出现分支跑到根左边
    expect(at("root").x).toBeLessThan(at("textA").x);
    expect(at("textA").x).toBeLessThan(at("cfgA").x);
    expect(at("cfgA").x).toBeLessThan(at("outA").x);
    // 同一层的两个分支竖着排开，且不重叠
    expect(Math.abs(at("textA").x - at("textB").x)).toBeLessThan(1);
    expect(at("textA").y + 240).toBeLessThanOrEqual(at("textB").y);
    // 根节点的中心落在两条分支中心的中间
    const branchCenter = (at("textA").y + 120 + at("textB").y + 120) / 2;
    expect(Math.abs(at("root").y + 160 - branchCenter)).toBeLessThan(2);
});
