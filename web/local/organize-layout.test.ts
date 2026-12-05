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

test("一条链按连线方向从左到右分列，不会折行", () => {
    const { nodes, links } = chain(8);
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    for (let index = 1; index < 8; index += 1) {
        expect(at(`n${index}`).x).toBeGreaterThan(at(`n${index - 1}`).x + 300);
    }
    // 同一列（这里每列只有一个节点）高度一致
    expect(new Set([0, 1, 2, 3].map((index) => Math.round(at(`n${index}`).y))).size).toBe(1);
});

test("同一列的节点居中对齐", () => {
    const root = node("root", CanvasNodeType.Image, 0, 0, 480, 320);
    const wide = node("wide", CanvasNodeType.Image, 400, 0, 480, 320);
    const narrow = node("narrow", CanvasNodeType.Image, 0, 400, 240, 240);
    const result = organizeLayout([root, wide, narrow], [link("root", "wide"), link("root", "narrow")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    const centerX = (item: CanvasNodeData) => item.position.x + (item.width || 0) / 2;
    expect(Math.abs(centerX(at("wide")) - centerX(at("narrow")))).toBeLessThan(1);
    expect(at("wide").position.x).toBeGreaterThan(at("root").position.x);
});

test("两条独立的链不会互相穿插", () => {
    const first = chain(3).nodes, firstLinks = chain(3).links;
    const second = [node("m0", CanvasNodeType.Image, 3000, 0), node("m1", CanvasNodeType.Image, 3400, 0), node("m2", CanvasNodeType.Image, 3800, 0)];
    const result = organizeLayout([...first, ...second], [...firstLinks, link("m0", "m1"), link("m1", "m2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    // 每条链内部 x 递增
    for (const ids of [["n0", "n1", "n2"], ["m0", "m1", "m2"]]) {
        for (let index = 1; index < ids.length; index += 1) expect(at(ids[index]).position.x).toBeGreaterThan(at(ids[index - 1]).position.x);
    }
    // 两条链整体不重叠
    const box = (ids: string[]) => ({ left: Math.min(...ids.map((id) => at(id).position.x)), right: Math.max(...ids.map((id) => at(id).position.x + 340)), top: Math.min(...ids.map((id) => at(id).position.y)), bottom: Math.max(...ids.map((id) => at(id).position.y + 240)) });
    const a = box(["n0", "n1", "n2"]), b = box(["m0", "m1", "m2"]);
    const apart = a.right + 10 < b.left || b.right + 10 < a.left || a.bottom + 10 < b.top || b.bottom + 10 < a.top;
    expect(apart).toBe(true);
});

test("没有连线的散落素材保持原位，不会被搬到别处", () => {
    const nodes = [node("a", CanvasNodeType.Image, 0, 0), node("b", CanvasNodeType.Image, 400, 0), node("m1", CanvasNodeType.Image, 0, 900), node("m2", CanvasNodeType.Image, 400, 900), node("m3", CanvasNodeType.Image, 800, 900)];
    const result = organizeLayout(nodes, [link("a", "b")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 有连线的两个被重排（位置变了），没连线的三张原地不动
    expect(at("m1")).toEqual({ x: 0, y: 900 });
    expect(at("m2")).toEqual({ x: 400, y: 900 });
    expect(at("m3")).toEqual({ x: 800, y: 900 });
});

test("整块画布都没有连线时，仍然按网格整理", () => {
    // 8 张散图：一行 6 个，第 7、8 个换行
    const nodes = Array.from({ length: 8 }, (_, index) => node(`m${index}`, CanvasNodeType.Image, (index % 4) * 380, Math.floor(index / 4) * 700));
    const result = organizeLayout(nodes, [], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(Math.round(at("m0").y)).toBe(Math.round(at("m5").y));
    expect(at("m1").x).toBeGreaterThan(at("m0").x);
    expect(at("m6").y).toBeGreaterThan(at("m0").y);
    expect(Math.round(at("m6").y)).toBe(Math.round(at("m7").y));
});

test("没有显式连线时，按 prompt 里的 @[node:id] 引用确定先后", () => {
    const root = node("root", CanvasNodeType.Image, 0, 0, 480, 320);
    const text = node("text", CanvasNodeType.Text, 600, 400, 200, 160);
    const config = { ...node("cfg", CanvasNodeType.Config, 900, 400, 340, 240), metadata: { prompt: "@[node:root]\n@[node:text]\n按参考图生成" } };
    const out = node("out", CanvasNodeType.Image, 1300, 400);
    const result = organizeLayout([out, config, text, root] as CanvasNodeData[], [link("cfg", "out")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 引用方在配置左边，结果在配置右边
    expect(at("cfg").x).toBeGreaterThan(at("root").x);
    expect(at("cfg").x).toBeGreaterThan(at("text").x);
    expect(at("out").x).toBeGreaterThan(at("cfg").x);
});
