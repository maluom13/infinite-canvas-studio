import { expect, test } from "bun:test";

import { organizeLayout } from "../src/lib/canvas/organize-layout";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

function node(id: string, type: CanvasNodeType, x: number, y: number, width = 340, height = 240): CanvasNodeData {
    return { id, type, title: id, position: { x, y }, width, height, metadata: {} } as CanvasNodeData;
}

const link = (fromNodeId: string, toNodeId: string): CanvasConnection => ({ id: `${fromNodeId}-${toNodeId}`, fromNodeId, toNodeId } as CanvasConnection);

test("没有显式连线时，按 prompt 里的 @[node:id] 引用把文本挂到配置前面", () => {
    const root = node("root", CanvasNodeType.Image, 0, 0, 480, 320);
    const text = node("text", CanvasNodeType.Text, 600, 400, 200, 160);
    const config = { ...node("cfg", CanvasNodeType.Config, 900, 400, 340, 240), metadata: { prompt: "@[node:text]\n按参考图生成" } };
    const out = node("out", CanvasNodeType.Image, 1300, 400);
    const links = [link("cfg", "out")];
    const result = organizeLayout([root, text, config, out] as CanvasNodeData[], links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;

    // 文本在配置左边一列，而不是被当成独立根节点丢到最左边跟根图混在一起
    expect(at("text").x).toBeLessThan(at("cfg").x);
    expect(at("cfg").x).toBeLessThan(at("out").x);
    // 同一条分支：纵向也应该靠近（差距不超过一个节点高度）
    expect(Math.abs(at("text").y - at("cfg").y)).toBeLessThanOrEqual(240);
});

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
    // 同一层的两个分支竖着排开，且不重叠（谁在上取决于父节点位置，不强制 A 在上）
    expect(Math.abs(at("textA").x - at("textB").x)).toBeLessThan(1);
    const [upper, lower] = at("textA").y <= at("textB").y ? ["textA", "textB"] : ["textB", "textA"];
    expect(at(upper).y + 240).toBeLessThanOrEqual(at(lower).y);
    // 根节点的中心落在两条分支中心的中间
    const branchCenter = (at("textA").y + 120 + at("textB").y + 120) / 2;
    expect(Math.abs(at("root").y + 160 - branchCenter)).toBeLessThan(2);
});

test("两条互不相干的流程上下分块，不会横向穿插", () => {
    const nodes = [
        node("rootA", CanvasNodeType.Image, 0, 0, 480, 320),
        node("outA", CanvasNodeType.Image, 800, 0),
        node("rootB", CanvasNodeType.Image, 0, 900, 480, 320),
        node("outB", CanvasNodeType.Image, 800, 900),
    ];
    const result = organizeLayout(nodes, [link("rootA", "outA"), link("rootB", "outB")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // B 整块排在 A 下面，而不是两个根挤在同一列、分支互相穿插
    expect(at("rootB").y).toBeGreaterThan(at("outA").y + 240);
    // 各自的根仍在自己的分支左边
    expect(at("rootA").x).toBeLessThan(at("outA").x);
    expect(at("rootB").x).toBeLessThan(at("outB").x);
});

test("没有连线的散落素材横向排开，不会被拉成一条长竖列", () => {
    const nodes = [
        node("root", CanvasNodeType.Image, 0, 0, 480, 320),
        node("out", CanvasNodeType.Image, 800, 0),
        node("loose1", CanvasNodeType.Image, 0, 1200),
        node("loose2", CanvasNodeType.Image, 400, 1200),
        node("loose3", CanvasNodeType.Image, 800, 1200),
    ];
    const result = organizeLayout(nodes, [link("root", "out")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 三个素材同一行、从左到右，且在流程下方
    expect(at("loose1").y).toBeLessThanOrEqual(at("loose2").y + 1);
    expect(at("loose2").y).toBeLessThanOrEqual(at("loose1").y + 1);
    expect(at("loose2").x).toBeGreaterThan(at("loose1").x + 240);
    expect(at("loose3").x).toBeGreaterThan(at("loose2").x + 240);
    expect(at("loose1").y).toBeGreaterThan(at("out").y);
});
