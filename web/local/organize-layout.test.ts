import { expect, test } from "bun:test";

import { organizeLayout } from "../src/lib/canvas/organize-layout";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

function node(id: string, type: CanvasNodeType, x: number, y: number, width = 340, height = 240): CanvasNodeData {
    return { id, type, title: id, position: { x, y }, width, height, metadata: {} } as CanvasNodeData;
}

const link = (fromNodeId: string, toNodeId: string): CanvasConnection => ({ id: `${fromNodeId}-${toNodeId}`, fromNodeId, toNodeId } as CanvasConnection);

function chain(count: number) {
    const nodes = Array.from({ length: count }, (_, index) => node(`n${index}`, CanvasNodeType.Image, index * 420, index % 2 ? 600 : 0));
    const links = Array.from({ length: count - 1 }, (_, index) => link(`n${index}`, `n${index + 1}`));
    return { nodes, links };
}

test("一排固定 6 个，第 7 个折到下一行", () => {
    const { nodes, links } = chain(8);
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    const firstRow = [0, 1, 2, 3, 4, 5].map((index) => at(`n${index}`));
    // 前 6 个同一行
    expect(Math.max(...firstRow.map((point) => point.y)) - Math.min(...firstRow.map((point) => point.y))).toBeLessThan(1);
    // 第 7、8 个在下一行，且比第一行低
    expect(Math.abs(at("n6").y - at("n7").y)).toBeLessThan(1);
    expect(at("n6").y).toBeGreaterThan(at("n0").y + 200);
    // 同一行内从左到右
    for (let index = 1; index < 6; index += 1) expect(at(`n${index}`).x).toBeGreaterThan(at(`n${index - 1}`).x);
});

test("每列上下对齐，列宽按整列最大宽度算", () => {
    const nodes = [
        ...chain(6).nodes,
        // 第二排第 0 列放一个更宽的节点，整列应该按它对齐
        node("wide", CanvasNodeType.Image, 0, 2000, 480, 320),
        node("tail", CanvasNodeType.Image, 400, 2000),
    ];
    const result = organizeLayout(nodes, chain(6).links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 同列的中心点一致（宽节点居中后左右各伸出一部分）
    const center = (id: string, width: number) => at(id).x + width / 2;
    expect(Math.abs(center("n0", 340) - center("wide", 480))).toBeLessThan(1);
});

test("同一条链的节点按顺序连续铺，不会被别的流程插进来", () => {
    const { nodes, links } = chain(4);
    const other = [node("x1", CanvasNodeType.Image, 3000, 0), node("x2", CanvasNodeType.Image, 3400, 0)];
    const result = organizeLayout([...nodes, ...other], [...links, link("x1", "x2")], new Set())!;
    const order = ["n0", "n1", "n2", "n3"].map((id) => result.find((item) => item.id === id)!);
    // 同一条链按 n0→n1→n2→n3 的顺序占格子（x 递增或换行后 x 回到最左）
    for (let index = 1; index < order.length; index += 1) {
        const prev = order[index - 1].position, current = order[index].position;
        const sequential = current.x > prev.x || current.y > prev.y;
        expect(sequential).toBe(true);
    }
});

test("没有连线的散落素材也进网格，不会单独拉成一列", () => {
    const nodes = [node("a", CanvasNodeType.Image, 0, 0), node("b", CanvasNodeType.Image, 400, 0), node("m1", CanvasNodeType.Image, 0, 900), node("m2", CanvasNodeType.Image, 400, 900), node("m3", CanvasNodeType.Image, 800, 900)];
    const result = organizeLayout(nodes, [link("a", "b")], new Set())!;
    const ys = new Set(result.map((item) => Math.round(item.position.y)));
    expect(ys.size).toBe(1);
    expect(result.map((item) => item.position.x)).toEqual([...result.map((item) => item.position.x)].sort((left, right) => left - right));
});

test("没有显式连线时，按 prompt 里的 @[node:id] 引用确定先后", () => {
    const root = node("root", CanvasNodeType.Image, 0, 0, 480, 320);
    const text = node("text", CanvasNodeType.Text, 600, 400, 200, 160);
    const config = { ...node("cfg", CanvasNodeType.Config, 900, 400, 340, 240), metadata: { prompt: "@[node:root]\n@[node:text]\n按参考图生成" } };
    const out = node("out", CanvasNodeType.Image, 1300, 400);
    const result = organizeLayout([out, config, text, root] as CanvasNodeData[], [link("cfg", "out")], new Set())!;
    const sorted = [...result].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    const rank = (id: string) => sorted.findIndex((item) => item.id === id);
    // 两个参考节点在配置前面，结果在配置后面
    expect(rank("cfg")).toBeGreaterThan(rank("root"));
    expect(rank("cfg")).toBeGreaterThan(rank("text"));
    expect(rank("out")).toBeGreaterThan(rank("cfg"));
});
