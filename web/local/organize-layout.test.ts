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

test("同一排的节点按左右顺序等距排开，y 对齐", () => {
    const nodes = [node("a", CanvasNodeType.Image, 500, 40), node("b", CanvasNodeType.Image, 100, 10), node("c", CanvasNodeType.Image, 900, 60)];
    const result = organizeLayout(nodes, [], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(Math.round(at("a").y)).toBe(Math.round(at("b").y));
    expect(Math.round(at("c").y)).toBe(Math.round(at("b").y));
    // b（原来最左）排第一，其次 a，再 c
    expect(at("b").x).toBeLessThan(at("a").x);
    expect(at("a").x).toBeLessThan(at("c").x);
    // 间距 = 340 + 56
    expect(Math.round(at("a").x - at("b").x)).toBe(396);
});

test("两排保持原来的上下顺序，不会重叠", () => {
    const nodes = [
        node("a1", CanvasNodeType.Image, 100, 0), node("a2", CanvasNodeType.Image, 400, 0),
        node("b1", CanvasNodeType.Image, 100, 420), node("b2", CanvasNodeType.Image, 400, 420),
    ];
    const result = organizeLayout(nodes, [link("a1", "a2"), link("b1", "b2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(Math.round(at("a1").y)).toBe(Math.round(at("a2").y));
    expect(at("b1").y).toBeGreaterThan(at("a1").y + 200);
    expect(at("a2").x).toBeGreaterThan(at("a1").x);
});

test("排里夹着配置节点也保持同一排", () => {
    const nodes = [
        node("img1", CanvasNodeType.Image, 0, 0), node("img2", CanvasNodeType.Image, 200, 0),
        node("cfg", CanvasNodeType.Config, 420, 90, 340, 140), node("out", CanvasNodeType.Image, 800, 0),
    ];
    const result = organizeLayout(nodes, [link("img2", "cfg"), link("cfg", "out")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    const ys = ["img1", "img2", "cfg", "out"].map((id) => Math.round(at(id).y));
    expect(new Set(ys).size).toBe(1);
    expect(at("cfg").x).toBeGreaterThan(at("img2").x);
    expect(at("out").x).toBeGreaterThan(at("cfg").x);
});

test("散图留在自己那一排，不会被搬到底部", () => {
    const nodes = [
        node("a1", CanvasNodeType.Image, 100, 0), node("a2", CanvasNodeType.Image, 400, 0),
        node("s1", CanvasNodeType.Image, 700, 20), node("s2", CanvasNodeType.Image, 1000, 10),
        node("b1", CanvasNodeType.Image, 100, 500),
    ];
    const result = organizeLayout(nodes, [link("a1", "a2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 三张散图仍在第一排（和 a1 同一 y），b1 单独一排
    expect(Math.round(at("s1").y)).toBe(Math.round(at("a1").y));
    expect(Math.round(at("s2").y)).toBe(Math.round(at("a1").y));
    expect(at("b1").y).toBeGreaterThan(at("a1").y + 200);
});

test("整理后整体不重叠", () => {
    const nodes = Array.from({ length: 9 }, (_, index) => node(`n${index}`, CanvasNodeType.Image, (index % 3) * 400, Math.floor(index / 3) * 380));
    const result = organizeLayout(nodes, [], new Set())!;
    for (let i = 0; i < result.length; i += 1) {
        for (let j = i + 1; j < result.length; j += 1) {
            const a = result[i], b = result[j];
            const overlap = a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y;
            expect(overlap).toBe(false);
        }
    }
});
