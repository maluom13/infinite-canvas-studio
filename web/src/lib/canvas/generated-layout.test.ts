import assert from "node:assert/strict";
import test from "node:test";
import type { CanvasNodeData } from "@/types/canvas";
import { avoidResizedResultOverlap, generatedCardsOverlap, placeGeneratedResult } from "./generated-layout";

const card = (id: string, x: number, y: number, width = 430, height = 190, type: CanvasNodeData["type"] = "config") => ({
    id, type, position: { x, y }, width, height, title: id,
});
const e = (fromNodeId: string, toNodeId: string) => ({ fromNodeId, toNodeId });
const free = (node: ReturnType<typeof card>, cards: ReturnType<typeof card>[]) => cards.every((other) => other.id === node.id || other.type === "group" || !generatedCardsOverlap(node, other, 32));

test("真人分镜原有纵向列：新候选不盖住相邻配置，接到同镜成片下方", () => {
    const source = card("config-1", 4400, 4050);
    const first = card("first-1", 4400, 4290, 430, 242, "video");
    const neighbors = [card("config-3", 5320, 4050), card("config-4", 5780, 4050), card("first-3", 5320, 4290, 430, 242, "video")];
    const nodes = [source, first, ...neighbors];
    const candidate = card("candidate-2", 5374, 4050, 420, 236, "video");
    const placed = placeGeneratedResult(nodes, candidate, source.id, [e(source.id, first.id)]);
    assert.deepEqual(placed.position, { x: 4400, y: 4596 });
    assert.ok(free(placed, nodes));
    assert.deepEqual(source.position, { x: 4400, y: 4050 });
});

test("同一批并发占位即时避让，即使连线快照还未更新", () => {
    const source = card("source", 0, 0, 640, 250);
    let nodes = [source];
    for (let i = 0; i < 12; i++) {
        const newNode = card("n" + i, 0, 0, 420, 236, "video");
        const placed = placeGeneratedResult(nodes, newNode, source.id, []);
        assert.ok(free(placed, nodes), "overlap " + i);
        nodes = [...nodes, placed];
    }
    assert.equal(nodes[1].position.x, source.position.x + source.width + 96);
});

test("已有横排结果按真实宽度向后放，且跨过障碍", () => {
    const source = card("source", 0, 0);
    const first = card("first", 526, 0, 650, 260, "image");
    const blocked = card("block", 1240, 0, 300, 300, "text");
    const nodes = [source, first, blocked];
    const next = placeGeneratedResult(nodes, card("next", 0, 0, 340, 240, "image"), source.id, [e(source.id, first.id)]);
    assert.deepEqual(next.position, { x: 1604, y: 0 });
    assert.ok(free(next, nodes));
});

test("相邻配置紧密排列时找下方空位", () => {
    const source = card("source", 0, 0);
    const right = card("right", 460, 0);
    const nodes = [source, right];
    for (const kind of ["image", "video", "audio", "text"] as const) {
        const result = placeGeneratedResult(nodes, card("result", 0, 0, 420, 236, kind), source.id, []);
        assert.deepEqual(result.position, { x: 0, y: 254 });
        assert.ok(free(result, nodes));
    }
});

test("真实尺寸导致占位扩大才避让；其余节点和手工布局保持不动", () => {
    const other = card("other", 0, 0, 420, 236, "video");
    const result = card("candidate", 0, 200, 420, 420, "video");
    const fixed = avoidResizedResultOverlap([other], result);
    assert.ok(free(fixed, [other]));
    const distant = card("distant", 1200, 20, 420, 420, "video");
    assert.equal(avoidResizedResultOverlap([other], distant), distant);
});

test("横排五镜同列下方出片，最后一镜也不向右散开", () => {
    const nodes = Array.from({ length: 5 }, (_, i) => [
        card("p" + i, 880 * i, 1610, 340, 280, "text"),
        card("c" + i, 880 * i + 440, 1610, 340, 240),
    ]).flat();
    const links = Array.from({ length: 5 }, (_, i) => e("p" + i, "c" + i));
    for (const i of [4, 2, 1, 3, 0]) {
        const result = placeGeneratedResult(nodes, card("v" + i, 0, 0, 420, 236, "video"), "c" + i, links);
        assert.deepEqual(result.position, { x: i * 880, y: 1954 });
        assert.ok(free(result, nodes));
        nodes.push(result);
    }
});

test("同一配置十二条候选按五张折行，不横向拉长", () => {
    const nodes = [card("source", 0, 0)];
    const links: ReturnType<typeof e>[] = [];
    for (let i = 0; i < 12; i++) {
        const result = placeGeneratedResult(nodes, card("v" + i, 0, 0, 420, 236, "video"), "source", links);
        assert.ok(free(result, nodes));
        assert.equal(result.position.x, 526 + i % 5 * 484);
        assert.equal(result.position.y, -23 + Math.floor(i / 5) * 300);
        nodes.push(result);
        links.push(e("source", result.id));
    }
});

test("图片实际尺寸变大优先沿原左上角展开，缩小不打乱手工位置", () => {
    const upper = card("upper", 0, 0, 340, 240);
    const original = card("image", 0, 304, 340, 120, "image");
    const bigger = card("image", 0, 244, 340, 240, "image");
    const fixed = avoidResizedResultOverlap([upper, original], bigger);
    assert.deepEqual(fixed.position, original.position);
    assert.ok(free(fixed, [upper]));
    assert.equal(avoidResizedResultOverlap([upper, bigger], original), original);
});

test("并发同源候选沿第一条的横排继续，不会散落到另一行", () => {
    const source = card("source", 0, 0, 430, 190, "config");
    let nodes = [source];
    const links = [e(source.id, source.id)];
    for (let i = 0; i < 4; i++) {
        const result = placeGeneratedResult(nodes, card("video-" + i, 0, 0, 420, 236, "video"), source.id, links);
        assert.ok(free(result, nodes));
        if(i) {
            assert.equal(result.position.y, nodes[1].position.y);
            assert.ok(result.position.x >= nodes[nodes.length - 1].position.x + nodes[nodes.length - 1].width + 64);
        }
        nodes = [...nodes, result];
        links.push(e(source.id, result.id));
    }
});
