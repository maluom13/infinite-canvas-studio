import assert from "node:assert/strict";
import test from "node:test";
import { CanvasNodeType, type CanvasNodeData } from "../../types/canvas";
import { createVideoPosterQueue } from "./video-poster-queue";

function video(id: string, content = id, posterKey?: string): CanvasNodeData {
    return { id, type: CanvasNodeType.Video, title: id, position: { x: 0, y: 0 }, width: 420, height: 236, metadata: { content, posterKey } };
}
function index(nodes: CanvasNodeData[]) {
    return new Map(nodes.map(node => [node.id, node]));
}
const tick = () => new Promise<void>(resolve => queueMicrotask(resolve));

test("连续平移保留正在制作的封面，只继续处理最新可见列表，单轮不超过三条", async () => {
    const nodes = ["a", "b", "c", "d", "e"].map(id => video(id));
    const started: string[] = [];
    const signals: AbortSignal[] = [];
    let next!: () => void;
    const queue = createVideoPosterQueue(({ src }, signal) => new Promise<void>(resolve => {
        started.push(src);
        signals.push(signal);
        next = resolve;
    }));
    queue.update(nodes, index(nodes));
    for (let i = 0; i < 50; i++) queue.update(nodes.slice(2), index(nodes));
    assert.deepEqual(started, ["a"]);
    assert.equal(signals[0].aborted, false);
    next(); await tick();
    assert.deepEqual(started, ["a", "c"]);
    next(); await tick();
    next(); await tick();
    assert.deepEqual(started, ["a", "c", "d"]);
});

test("读取失败不阻塞其他视频，平移不重试，替换视频后重新取帧", async () => {
    const nodes = [video("a"), video("b"), video("c", "c", "已有封面")];
    const started: string[] = [];
    const fallback: ReadonlyMap<string, string>[] = [];
    const queue = createVideoPosterQueue(async ({ src }) => {
        started.push(src);
        if (src === "a") throw Error("模拟解码失败");
    }, state => fallback.push(state));
    queue.update(nodes, index(nodes));
    await tick();
    queue.update(nodes, index(nodes));
    assert.deepEqual(started, ["a", "b"]);
    assert.deepEqual(fallback, [new Map([["a", "a"]])]);
    nodes[0] = video("a", "new");
    queue.update(nodes, index(nodes));
    assert.deepEqual(started, ["a", "b", "new"]);
    assert.deepEqual(fallback, [new Map([["a", "a"]]), new Map()]);
});

test("取消旧视频的封面后，旧请求失败不能让新视频预读原片", async () => {
    const nodes = [video("a")];
    const fallback: ReadonlyMap<string, string>[] = [];
    const queue = createVideoPosterQueue(async ({ src }, signal) => {
        if (src === "a") await new Promise<void>((_, reject) => {
            signal.addEventListener("abort", () => reject(Error("已取消")), { once: true });
        });
    }, state => fallback.push(state));
    queue.update(nodes, index(nodes));
    nodes[0] = video("a", "new");
    queue.update(nodes, index(nodes));
    await tick();
    await tick();
    assert.deepEqual(fallback, []);
});

test("换素材、删除节点、已有封面或切换项目时取消旧任务，不串用同名节点", async () => {
    for (const replacement of [[video("a", "new")], [], [video("a", "a", "new-cover")], null]) {
        const nodes = [video("a"), video("b")];
        const signals: AbortSignal[] = [];
        let next!: () => void;
        const queue = createVideoPosterQueue((_, signal) => new Promise<void>(resolve => {
            signals.push(signal);
            next = resolve;
        }));
        queue.update(nodes, index(nodes));
        if (replacement) queue.update(replacement, index(replacement));
        else queue.stop();
        assert.equal(signals[0].aborted, true);
        next(); await tick();
        assert.equal(signals.length, replacement?.[0]?.metadata?.content === "new" ? 2 : 1);
        queue.stop();
    }
});
