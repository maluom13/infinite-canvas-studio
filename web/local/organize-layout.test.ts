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

test("漫剧按镜号聚合多个版本，角色共享，尾帧和配音归到引用镜头", () => {
    const { Config, Image, Video, Text, Audio } = CanvasNodeType;
    const nodes = [
        node("角色三视图", Config, 0, 0), node("角色", Image, 0, 0),
        node("10 新版", Config, 0, 0), node("新片", Video, 0, 0),
        node("02 叩桌", Config, 0, 0), node("第二镜", Video, 0, 0),
        node("10 旧版", Config, 0, 0), node("旧片", Video, 0, 0),
        node("台词", Text, 0, 0), node("配音02", Config, 0, 0), node("原声", Audio, 0, 0),
        node("尾帧", Image, 0, 0),
    ];
    const edges = [[0,1],[1,2],[1,4],[1,6],[2,3],[4,5],[6,7],[8,9],[9,10],[10,4],[5,11],[11,2]]
        .map(([i,j]) => link(nodes[i].id, nodes[j].id));
    const result = organizeLayout(nodes, edges, new Set<string>())!;
    const p = result.map(n => n.position);
    expect(p[4].y).toBeLessThan(p[2].y);
    expect(p[2].y).toBeLessThan(p[6].y);
    expect(p[2].x).toBe(p[4].x);
    expect(p[11].y).toBe(p[2].y);
    expect(p[10].y).toBe(p[4].y);
    expect(new Set(p.map(pos => JSON.stringify(pos))).size).toBe(nodes.length);
    expect(organizeLayout(result, edges, new Set<string>())).toEqual(result);
});

test("长漫剧按镜号分栏，同镜候选同行，连续整理位置不变", () => {
    const nodes: CanvasNodeData[] = [];
    const edges: CanvasConnection[] = [];
    for (let i = 1; i <= 40; i++) {
        const scene = "场景图分镜" + i, config = i + " 正片";
        nodes.push(node(scene, CanvasNodeType.Config, 0, 0), node(config, CanvasNodeType.Config, 0, 0));
        edges.push(link(scene, config));
        for (const suffix of ["原片", "候选"]) {
            nodes.push(node(config + suffix, CanvasNodeType.Video, 0, 0, 420, 260));
            edges.push(link(config, config + suffix));
        }
    }
    const result = organizeLayout(nodes, edges, new Set())!;
    const configs = result.filter(n => n.title.endsWith("正片"));
    expect(new Set(configs.map(n => n.position.x)).size).toBeGreaterThan(1);
    expect([...configs].sort((a,b) => a.position.x - b.position.x || a.position.y - b.position.y)).toEqual(configs);
    for (const [i, n] of result.entries()) {
        expect(n.position.y).toBe(configs[Math.floor(i / 4)].position.y);
        expect(result.slice(i + 1).some(b => n.position.x < b.position.x + b.width && b.position.x < n.position.x + n.width &&
            n.position.y < b.position.y + b.height && b.position.y < n.position.y + n.height)).toBe(false);
    }
    expect(organizeLayout(result, edges, new Set())).toEqual(result);
});

test("连续整理不会把远离原点的节点或纯散图网格移走", () => {
    const nodes = [node("a", CanvasNodeType.Image, -2500, 4100), node("b", CanvasNodeType.Image, -1600, 4500)];
    for (const edges of [[], [link("a", "b")]]) {
        const result = organizeLayout(nodes, edges, new Set())!;
        const centerX = (result[0].position.x + result[1].position.x + 340) / 2;
        expect(centerX).toBe(-1880);
        expect(organizeLayout(result, edges, new Set())).toEqual(result);
    }
});

test("两张参考图、配置、结果排成一条链，同一行从左到右", () => {
    const nodes = [
        node("ref1", CanvasNodeType.Image, 100, 0), node("ref2", CanvasNodeType.Image, 300, 20),
        node("cfg", CanvasNodeType.Config, 600, 80, 340, 140), node("out", CanvasNodeType.Image, 900, 0),
    ];
    const result = organizeLayout(nodes, [link("ref1", "cfg"), link("ref2", "cfg"), link("cfg", "out")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    const ys = ["ref1", "ref2", "cfg", "out"].map((id) => Math.round(at(id).position.y));
    expect(new Set(ys).size).toBe(1);
    const cfgX = at("cfg").position.x;
    expect(at("ref1").position.x).toBeLessThan(cfgX);
    expect(at("ref2").position.x).toBeLessThan(cfgX);
    expect(at("out").position.x).toBeGreaterThan(cfgX);
});

test("两条链分成两行，互不重叠", () => {
    const nodes = [
        node("a1", CanvasNodeType.Image, 100, 0), node("a2", CanvasNodeType.Image, 500, 0),
        node("b1", CanvasNodeType.Image, 100, 600), node("b2", CanvasNodeType.Image, 500, 600),
    ];
    const result = organizeLayout(nodes, [link("a1", "a2"), link("b1", "b2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(Math.round(at("a1").y)).toBe(Math.round(at("a2").y));
    expect(Math.round(at("b1").y)).toBe(Math.round(at("b2").y));
    expect(at("b1").y).toBeGreaterThan(at("a1").y + 200);
    expect(at("a2").x).toBeGreaterThan(at("a1").x);
});

test("流程与散图分别成行", () => {
    const nodes = [
        node("a1", CanvasNodeType.Image, 100, 0), node("a2", CanvasNodeType.Image, 400, 0),
        node("loose", CanvasNodeType.Image, 700, 0),
    ];
    const result = organizeLayout(nodes, [link("a1", "a2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(at("loose").y).toBeGreaterThanOrEqual(at("a1").y + 240);
    expect(at("loose").x).toBe(at("a1").x);
});

test("整块画布都没有连线时，仍然按网格整理", () => {
    const nodes = Array.from({ length: 8 }, (_, index) => node(`m${index}`, CanvasNodeType.Image, (index % 4) * 380, Math.floor(index / 4) * 700));
    const result = organizeLayout(nodes, [], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    expect(Math.round(at("m0").y)).toBe(Math.round(at("m5").y));
    expect(at("m1").x).toBeGreaterThan(at("m0").x);
    expect(at("m6").y).toBeGreaterThan(at("m0").y);
});

test("整理后整体不重叠", () => {
    const nodes = [
        node("a1", CanvasNodeType.Image, 0, 0), node("a2", CanvasNodeType.Image, 300, 0), node("ac", CanvasNodeType.Config, 600, 40, 340, 140),
        node("b1", CanvasNodeType.Image, 0, 500), node("b2", CanvasNodeType.Image, 300, 500),
        node("loose", CanvasNodeType.Image, 1200, 200),
    ];
    const result = organizeLayout(nodes, [link("a1", "ac"), link("ac", "a2"), link("b1", "b2")], new Set())!;
    for (let i = 0; i < result.length; i += 1) {
        for (let j = i + 1; j < result.length; j += 1) {
            const a = result[i], b = result[j];
            const overlap = a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y;
            expect(overlap).toBe(false);
        }
    }
});

test("一条源视频分叉成两条链时，分成两行且列对齐", () => {
    const nodes = [
        node("src", CanvasNodeType.Video, 0, 300, 200, 340),
        node("i1", CanvasNodeType.Image, 300, 100), node("c1", CanvasNodeType.Config, 600, 100, 240, 150), node("o1", CanvasNodeType.Video, 900, 100),
        node("i2", CanvasNodeType.Image, 300, 500), node("c2", CanvasNodeType.Config, 600, 500, 240, 150), node("o2", CanvasNodeType.Video, 900, 500),
    ];
    const result = organizeLayout(nodes, [link("src", "i1"), link("i1", "c1"), link("c1", "o1"), link("src", "i2"), link("i2", "c2"), link("c2", "o2")], new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    // 两条分支各一行
    expect(at("i1").y).toBeLessThan(at("i2").y - 100);
    // 同列 x 对齐（i1/i2、c1/c2、o1/o2）
    expect(Math.round(at("i1").x)).toBe(Math.round(at("i2").x));
    expect(Math.round(at("c1").x)).toBe(Math.round(at("c2").x));
    expect(Math.round(at("o1").x)).toBe(Math.round(at("o2").x));
    // 源视频在最左列
    expect(at("src").x).toBeLessThan(at("i1").x);
    expect(at("src").y + 340 / 2).toBe((at("i1").y + at("i2").y + 240) / 2);
});

test("一个配置挂 7 张参考图时，每行最多 5 张，多的折到下一行", () => {
    const nodes = Array.from({ length: 7 }, (_, index) => node(`r${index}`, CanvasNodeType.Image, index * 220, 0));
    nodes.push(node("cfg", CanvasNodeType.Config, 1600, 0, 240, 150), node("out", CanvasNodeType.Video, 1900, 0));
    const links = [...Array.from({ length: 7 }, (_, index) => link(`r${index}`, "cfg")), link("cfg", "out")];
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    const firstRow = ["r0", "r1", "r2", "r3", "r4"].map((id) => Math.round(at(id).y));
    expect(new Set(firstRow).size).toBe(1);
    // 第 6、7 张折到下一行
    expect(Math.round(at("r5").y)).toBe(Math.round(at("r6").y));
    expect(at("r5").y).not.toBe(firstRow[0]);
    // 配置和结果仍在第一行
    expect(Math.round(at("cfg").y)).toBe(firstRow[0]);
});

test("一个配置挂 7 条候选视频时，每行最多 5 条，不再堆成超长竖列", () => {
    const nodes = [node("src", CanvasNodeType.Image, 0, 0), node("cfg", CanvasNodeType.Config, 400, 0, 240, 150)];
    const links = [link("src", "cfg")];
    for (let index = 0; index < 7; index++) {
        nodes.push(node(`out${index}`, CanvasNodeType.Video, 800, index * 300, 240, 420));
        links.push(link("cfg", `out${index}`));
    }
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    const firstRow = ["out0", "out1", "out2", "out3", "out4"].map((id) => Math.round(at(id).position.y));
    expect(new Set(firstRow).size).toBe(1);
    expect(Math.round(at("out5").position.y)).toBe(Math.round(at("out6").position.y));
    expect(at("out5").position.y).toBeGreaterThan(at("out0").position.y + at("out0").height);
    expect(Math.round(at("out5").position.x)).toBe(Math.round(at("out0").position.x));
    for (let i = 0; i < result.length; i += 1) for (let j = i + 1; j < result.length; j += 1) {
        const a = result[i], b = result[j];
        expect(a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y).toBe(false);
    }
    expect(organizeLayout(result, links, new Set())).toEqual(result);
});

test("拆段复刻的首帧不会被甩出去：片段 → 首帧 → 配置 同一行", () => {
    const nodes = [
        node("src", CanvasNodeType.Video, 0, 0), node("clip", CanvasNodeType.Video, 250, 0),
        node("frame", CanvasNodeType.Image, 450, 0), node("cfg", CanvasNodeType.Config, 650, 0, 340, 150), node("out", CanvasNodeType.Video, 950, 0),
    ];
    const links = [link("src", "clip"), link("clip", "frame"), link("frame", "cfg"), link("clip", "cfg"), link("cfg", "out")];
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!.position;
    const ys = ["src", "clip", "frame", "cfg", "out"].map((id) => Math.round(at(id).y));
    expect(new Set(ys).size).toBe(1);
    expect(at("frame").x).toBeGreaterThan(at("clip").x);
    expect(at("cfg").x).toBeGreaterThan(at("frame").x);
});

test("配置连线先于首帧、且另有续接时，复刻仍完整占一行", () => {
    const nodes = ["clip", "cfg", "tail", "frame", "out", "next"].map((id) => node(id, CanvasNodeType.Video, 0, 0));
    const edges = [link("clip", "cfg"), link("clip", "tail"), link("clip", "frame"), link("frame", "cfg"), link("cfg", "out"), link("tail", "next")];
    const result = organizeLayout(nodes, edges, new Set())!;
    const pos = (id: string) => result.find((n) => n.id === id)!.position;
    expect(["frame", "cfg", "out"].map((id) => pos(id).y)).toEqual(Array(3).fill(pos("frame").y));
    expect(pos("clip").y).toBe((pos("frame").y + pos("tail").y) / 2);
    expect(pos("frame").x).toBeLessThan(pos("cfg").x);
    expect(pos("tail").y).toBeGreaterThan(pos("clip").y);
    expect(pos("next").y).toBe(pos("tail").y);
});

test("十一条分支每五排成块，第三块换到下一层，主文件仍在左侧居中", () => {
    const nodes = [node("src", CanvasNodeType.Video, 0, 0)];
    const links: CanvasConnection[] = [];
    for (let i = 0; i < 11; i++) {
        nodes.push(node("cfg" + i, CanvasNodeType.Config, 600, i * 300), node("out" + i, CanvasNodeType.Video, 1000, i * 300));
        links.push(link("src", "cfg" + i), link("cfg" + i, "out" + i));
    }
    const result = organizeLayout(nodes, links, new Set())!;
    const pos = (id: string) => result.find((item) => item.id === id)!.position;
    expect(pos("cfg5").x).toBeGreaterThan(pos("out0").x + 340);
    expect(pos("cfg10").y).toBeGreaterThan(pos("cfg4").y + 240);
    expect(pos("cfg10").x).toBe(pos("cfg0").x);
    expect(pos("src").y + 120).toBe((pos("out0").y + pos("out10").y + 240) / 2);
    expect(organizeLayout(result, links, new Set())).toEqual(result);
});

test("组内主文件高于两条分支时仍居中，组框包住全部节点", () => {
    const group = node("group", CanvasNodeType.Group, 200, 100);
    const src = node("main", CanvasNodeType.Video, 500, 400, 400, 900);
    const small = node("a", CanvasNodeType.Image, 0, 0, 160, 140);
    const large = node("b", CanvasNodeType.Image, 0, 0, 240, 300);
    for (const member of [src, small, large]) member.metadata = { groupId: group.id };
    const links = [link(src.id, small.id), link(src.id, large.id)];
    const selected = new Set([group.id]);
    const result = organizeLayout([group, src, small, large], links, selected)!;
    const [box, main, a, b] = result;
    expect(main.position.y + main.height / 2).toBe((a.position.y + b.position.y + b.height) / 2);
    expect(main.position.x + main.width).toBeLessThan(a.position.x);
    expect(a.position.x).toBe(b.position.x);
    expect(b.position.y - a.position.y).toBeLessThan(main.height);
    expect(box.position.y).toBeLessThan(main.position.y);
    expect(box.position.y + box.height).toBeGreaterThan(main.position.y + main.height);
    expect(organizeLayout(result, links, selected)).toEqual(result);
});

test("组框跟随组内流程，组外视频独立排列", () => {
    const group = node("group", CanvasNodeType.Group, 0, 0);
    const members = [node("a", CanvasNodeType.Config, 0, 0), node("b", CanvasNodeType.Video, 0, 0)];
    members.forEach((member) => { member.metadata = { groupId: group.id }; });
    const result = organizeLayout([group, ...members, node("v", CanvasNodeType.Video, 0, 0)], [link("a", "b"), link("b", "v")], new Set())!;
    const [box, a, b, v] = result;
    expect(a.position.x).toBeGreaterThan(box.position.x);
    expect(b.position.x + b.width).toBeLessThan(box.position.x + box.width);
    expect(v.position.x).toBeGreaterThan(box.position.x + box.width);
});

test("四组不同尺寸的复刻排成两层，保留各组连线方向", () => {
    const nodes: CanvasNodeData[] = [], links: CanvasConnection[] = [];
    for (let i = 0; i < 4; i++) {
        const src = node("s" + i, CanvasNodeType.Video, 0, 0, 180 + i * 80, 200);
        const cfg = node("c" + i, CanvasNodeType.Config, 0, 0, 340, 150 + i * 50);
        cfg.metadata = { backgroundRemakeId: "job" + i };
        nodes.push(src, cfg);
        links.push(link(src.id, cfg.id));
    }
    const result = organizeLayout(nodes, links, new Set())!;
    const [s0, c0, s1, , s2, , s3] = result;
    expect(s0.position.y).toBe(s1.position.y);
    expect(s1.position.x).toBeGreaterThan(c0.position.x + c0.width);
    expect(s2.position.x).toBe(s0.position.x);
    expect(s2.position.y).toBeGreaterThan(s0.position.y + s0.height);
    expect(s3.position.y).toBe(s2.position.y);
    expect(organizeLayout(result, links, new Set())).toEqual(result);
});

test("选中组的小数坐标避让能到达障碍右边界", () => {
    const group = node("g", CanvasNodeType.Group, 0, 0);
    const members = ["a", "b"].map((id) => ({ ...node(id, CanvasNodeType.Image, -226.7, 0, 200, 100), metadata: { groupId: "g" } }));
    const fixed = node("fixed", CanvasNodeType.Video, -99.9, 0, 20, 100);
    const result = organizeLayout([group, ...members, fixed], [], new Set(["g"]))!;
    expect(result[0].position.x).toBeGreaterThan(fixed.position.x + fixed.width);
    expect(result[3]).toEqual(fixed);
});

test("两条横向很长的复刻流程上下对齐", () => {
    const nodes = ["a", "b"].flatMap((id) => [
        node(id, CanvasNodeType.Video, 0, 0, 900, 180),
        { ...node(id + "c", CanvasNodeType.Config, 0, 0), metadata: { backgroundRemakeId: id } },
    ]);
    const result = organizeLayout(nodes, [link("a", "ac"), link("b", "bc")], new Set())!;
    expect(result[0].position.x).toBe(result[2].position.x);
    expect(result[2].position.y).toBeGreaterThan(result[0].position.y + result[0].height);
});

test("智能成片多角色共享参考图 + 尾帧 + 多条候选视频自动整理后列对齐且零重叠", () => {
    const nodes = [
        node("char1", CanvasNodeType.Image, 0, 0, 260, 200),
        node("char2", CanvasNodeType.Image, 0, 260, 260, 200),
        node("cfg1", CanvasNodeType.Config, 500, 0, 340, 180),
        node("cfg2", CanvasNodeType.Config, 500, 320, 340, 180),
        node("cfg3", CanvasNodeType.Config, 500, 640, 340, 180),
        node("tail1", CanvasNodeType.Image, 280, 360, 160, 100),
        node("v1a", CanvasNodeType.Video, 950, 0, 320, 200),
        node("v1b", CanvasNodeType.Video, 1300, 0, 320, 200),
        node("v2a", CanvasNodeType.Video, 950, 320, 320, 200),
        node("v3a", CanvasNodeType.Video, 950, 640, 320, 200),
    ];
    const links = [
        link("char1", "cfg1"), link("char2", "cfg1"),
        link("char1", "cfg2"), link("char2", "cfg2"), link("tail1", "cfg2"),
        link("char1", "cfg3"), link("char2", "cfg3"),
        link("cfg1", "v1a"), link("cfg1", "v1b"),
        link("cfg2", "v2a"),
        link("cfg3", "v3a"),
    ];
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    // 两位主角三视图纵向排在最左列
    expect(Math.round(at("char1").position.x)).toBe(Math.round(at("char2").position.x));
    expect(at("char2").position.y).toBeGreaterThan(at("char1").position.y + at("char1").height);
    // 三个分镜配置严格左对齐、从上到下
    expect(Math.round(at("cfg1").position.x)).toBe(Math.round(at("cfg2").position.x));
    expect(Math.round(at("cfg2").position.x)).toBe(Math.round(at("cfg3").position.x));
    expect(at("cfg1").position.y).toBeLessThan(at("cfg2").position.y);
    expect(at("cfg2").position.y).toBeLessThan(at("cfg3").position.y);
    // 同一段的 2 条候选视频横向并排在同一行
    expect(Math.round(at("v1a").position.y)).toBe(Math.round(at("v1b").position.y));
    expect(at("v1b").position.x).toBeGreaterThan(at("v1a").position.x + at("v1a").width);
    // 全局任意两节点零重叠
    for (let i = 0; i < result.length; i += 1) {
        for (let j = i + 1; j < result.length; j += 1) {
            const a = result[i], b = result[j];
            const overlap = a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y;
            expect(overlap).toBe(false);
        }
    }
});

test("共享原片的复刻分支会带上后续镜头链，不再把剩余节点横向堆到底部", () => {
    const T = CanvasNodeType;
    const nodes = [
        node("source-video", T.Video, 0, 0, 420, 240),
        node("source-image", T.Image, 0, 300, 260, 200),
        node("cfg-a", T.Config, 500, 300, 340, 180),
        node("cfg-b", T.Config, 500, 0, 340, 180),
        node("a-output", T.Video, 900, 0, 420, 240),
        node("a-frame", T.Image, 1300, 0, 340, 240),
        node("a-next-config", T.Config, 1700, 0, 340, 180),
        node("a-result", T.Video, 2100, 0, 420, 240),
        node("a-tail-1", T.Video, 2500, 0, 420, 240),
        node("a-tail-2", T.Video, 2900, 0, 420, 240),
        node("b-output", T.Video, 900, 300, 420, 240),
        node("b-frame", T.Image, 1300, 300, 340, 240),
        node("b-next-config", T.Config, 1700, 300, 340, 180),
        node("b-result", T.Video, 2100, 300, 420, 240),
        node("a-prompt", T.Text, 500, -300, 340, 180),
        node("b-prompt", T.Text, 500, 600, 340, 180),
    ];
    const links = [
        link("source-video", "cfg-a"), link("source-image", "cfg-a"), link("source-video", "cfg-b"), link("source-image", "cfg-b"),
        link("a-prompt", "cfg-a"), link("b-prompt", "cfg-b"),
        link("cfg-a", "a-output"), link("a-output", "cfg-b"), link("a-output", "a-frame"), link("a-frame", "a-next-config"), link("a-next-config", "a-result"), link("a-result", "a-tail-1"), link("a-tail-1", "a-tail-2"),
        link("cfg-b", "b-output"), link("b-output", "b-frame"), link("b-frame", "b-next-config"), link("b-next-config", "b-result"),
    ];
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    expect(at("cfg-a").position.x).toBe(at("cfg-b").position.x);
    expect(at("a-output").position.x).toBe(at("b-output").position.x);
    expect(at("a-result").position.x).toBe(at("b-result").position.x);
    expect(at("a-prompt").position.x).toBeLessThan(at("cfg-a").position.x);
    expect(at("b-prompt").position.x).toBeLessThan(at("cfg-b").position.x);
    expect(at("a-result").position.y).toBe(at("a-output").position.y);
    expect(at("b-result").position.y).toBe(at("b-output").position.y);
    expect(at("a-tail-1").position.y).toBeGreaterThan(at("a-output").position.y);
    expect(at("a-tail-2").position.y).toBe(at("a-tail-1").position.y);
    for (let i = 0; i < result.length; i += 1) for (let j = i + 1; j < result.length; j += 1) {
        const a = result[i], b = result[j];
        const overlap = a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y;
        expect(overlap).toBe(false);
    }
    expect(organizeLayout(result, links, new Set())).toEqual(result);
});

test("商品原图居中，同镜两个候选横排，另十张首帧独立排成两列", () => {
    const nodes = [node("source", CanvasNodeType.Image, 0, 0, 640, 628), node("product", CanvasNodeType.Image, 0, 0)];
    const edges = [link("source", "product")];
    for (let i = 0; i < 3; i++) {
        nodes.push(node("frame"+i, CanvasNodeType.Image, 0, 0, 140+i*50), node("cfg"+i, CanvasNodeType.Config, 0, 0),
            node("a"+i, CanvasNodeType.Video, 0, 0, 135+i*30, 420), node("b"+i, CanvasNodeType.Video, 0, 0));
        edges.push(link("product","frame"+i), link("frame"+i,"cfg"+i), link("cfg"+i,"a"+i), link("cfg"+i,"b"+i));
    }
    for (let i=0;i<10;i++) {
        nodes.push(node("new"+i, CanvasNodeType.Image, 0, 0));
        edges.push(link("product","new"+i));
    }
    const result = organizeLayout(nodes, edges, new Set())!;
    const at = (id:string) => result.find(n=>n.id===id)!.position;
    expect(at("source").y+314).toBe(at("product").y+120);
    expect(at("cfg0").x).toBe(at("cfg2").x);
    expect(at("b0").x).toBe(at("b2").x);
    expect(at("a2").y).toBe(at("b2").y);
    expect(at("new0").x).toBe(at("new4").x);
    expect(at("new5").y).toBe(at("new0").y);
    expect(at("new5").x).toBeGreaterThan(at("new0").x);
    expect(organizeLayout(result,edges,new Set())).toEqual(result);
});

test("183 节点商品画布：同源多批、六镜分两块、候选和失败节点同行",()=>{
    const T=CanvasNodeType;
    const nodes=[node("source",T.Image,0,0,640,628),node("ref",T.Image,0,0),node("music",T.Audio,0,0)];
    const edges=[link("source","ref")];
    for(let b=0;b<6;b++) for(const i of [3,1,5,4,6,2]){
        const k=b+"-"+i;
        const frame=node("f"+k,T.Image,90,i*10,130,242);
        const cfg=node("c"+k,T.Config,10,20,360,215);
        cfg.metadata={requiresProductFrame:true,productBatch:{id:String(b),index:i,total:6}};
        nodes.push(frame,cfg);
        edges.push(link("ref",frame.id),link(frame.id,cfg.id));
        for(const a of ["error","success","loading"] as const){
            const v=node(a+k,T.Video,0,0,a==="success"?240:145,a==="success"?426:257);
            v.metadata={status:a,content:a==="success"?"clip":undefined};
            nodes.push(v); edges.push(link(cfg.id,v.id));
        }
    }
    const result=organizeLayout(nodes,edges,new Set())!;
    expect(result).toHaveLength(183);
    const at=(id:string)=>result.find(n=>n.id===id)!;
    const mid=(id:string)=>at(id).position.y+at(id).height/2;
    expect(mid("source")).toBe(mid("ref"));
    expect(at("ref").position.x).toBeLessThan(at("f0-1").position.x);
    expect(at("f0-4").position.x).toBeGreaterThan(at("error0-1").position.x);
    expect(mid("f0-4")).toBe(mid("f0-1"));
    for(let b=0;b<6;b++) for(let i=1;i<=6;i++){
        const ids=["f","c","success","loading","error"].map(p=>p+b+"-"+i);
        expect(new Set(ids.map(mid)).size).toBe(1);
        for(let j=1;j<ids.length;j++) expect(at(ids[j]).position.x).toBeGreaterThan(at(ids[j-1]).position.x);
    }
    for(const [i,a] of result.entries()) for(const b of result.slice(i+1)){
        if(a.position.x<b.position.x+b.width && b.position.x<a.position.x+a.width &&
           a.position.y<b.position.y+b.height && b.position.y<a.position.y+a.height) throw Error(a.id+" overlaps "+b.id);
    }
    const blockStartIds = ["f0-1", "f0-4", "f1-1", "f1-4", "f2-1", "f2-4", "f3-1", "f3-4", "f4-1", "f4-4", "f5-1", "f5-4"];
    expect(new Set(blockStartIds.map((id) => Math.round(at(id).position.x))).size).toBe(3);
    expect(organizeLayout(result,edges,new Set())).toEqual(result);
});

test("旧商品组按镜号恢复顺序，保留组和外部节点",()=>{
    const T=CanvasNodeType;
    const nodes=[node("group",T.Group,0,0),node("outside",T.Image,9000,0),node("source",T.Image,0,0)];
    const edges:CanvasConnection[]=[];
    for(const i of [3,1,2]){
        const frame=node("f"+i,T.Image,10,0);
        frame.metadata={prompt:"商品摄影，第"+i+"/3镜"};
        nodes.push(frame,node("c"+i,T.Config,0,0),node("v"+i,T.Video,0,0));
        edges.push(link("source",frame.id),link(frame.id,"c"+i),link("c"+i,"v"+i));
    }
    for(const n of nodes.slice(2)) n.metadata={...n.metadata,groupId:"group"};
    const result=organizeLayout(nodes,edges,new Set(["group"]))!;
    const pos=(id:string)=>result.find(n=>n.id===id)!.position;
    expect(pos("c1").y).toBeLessThan(pos("c2").y);
    expect(pos("c2").y).toBeLessThan(pos("c3").y);
    expect(pos("source").y).toBe(pos("c2").y);
    expect(result[1]).toEqual(nodes[1]);
    expect(result.slice(2).every(n=>n.metadata?.groupId==="group")).toBe(true);
});

test("单张主素材挂载多条配置时自动分列，避免横向长线", () => {
    const T = CanvasNodeType;
    const source = node("source-image", T.Image, 0, 0, 640, 360);
    const nodes: CanvasNodeData[] = [source];
    const links: CanvasConnection[] = [];
    for (let i = 0; i < 13; i++) {
        const cfg = node(`cfg-${i}`, T.Config, 800, i * 300, 340, 180);
        const out = node(`out-${i}`, T.Video, 1200, i * 300, 420, 236);
        nodes.push(cfg, out);
        links.push(link(source.id, cfg.id), link(cfg.id, out.id));
    }
    const result = organizeLayout(nodes, links, new Set())!;
    const at = (id: string) => result.find((item) => item.id === id)!;
    // 13 条分支会拆成 3 列，同一列的配置保持严格对齐。
    expect(at("cfg-0").position.x).toBe(at("cfg-3").position.x);
    expect(at("cfg-3").position.x).toBe(at("cfg-6").position.x);
    expect(at("cfg-0").position.x).toBeLessThan(at("cfg-1").position.x);
    expect(at("cfg-1").position.x).toBeLessThan(at("cfg-2").position.x);
    // 结果跟在对应配置右侧，主素材仍在最左侧。
    expect(at("source-image").position.x).toBeLessThan(at("cfg-0").position.x);
    expect(at("out-0").position.x).toBeGreaterThan(at("cfg-0").position.x + at("cfg-0").width);
    // 分列后的主块明显小于把 13 条分支全部横铺的宽度，并且没有节点重叠。
    const right = Math.max(...result.map((n) => n.position.x + n.width));
    const left = Math.min(...result.map((n) => n.position.x));
    expect(right - left).toBeLessThan(6000);
    for (let i = 0; i < result.length; i += 1) for (let j = i + 1; j < result.length; j += 1) {
        const a = result[i], b = result[j];
        expect(a.position.x < b.position.x + b.width && a.position.x + a.width > b.position.x && a.position.y < b.position.y + b.height && a.position.y + a.height > b.position.y).toBe(false);
    }
    expect(organizeLayout(result, links, new Set())).toEqual(result);
});
