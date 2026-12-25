import test from "node:test";
import assert from "node:assert/strict";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import type { RemakeJob } from "../../../local/remake-types";
import { canvasTaskTitle, groupCanvasTasks } from "./canvas-tasks";

function video(id: string, metadata: CanvasNodeMetadata): CanvasNodeData {
    return { id, title: id, type: CanvasNodeType.Video, metadata, position: { x: 0, y: 0 }, width: 320, height: 180 };
}

test("自动引用前缀使用相连的分镜名，手动标题不被覆盖", () => {
    const config = { ...video("分镜 08", {}), type: CanvasNodeType.Config };
    const generated = video("【文本1】\n\n【文本1】 横屏", { status: "loading" });
    assert.equal(canvasTaskTitle(generated, [config]), "分镜 08");
    assert.equal(canvasTaskTitle(generated, []), "横屏");
    assert.equal(canvasTaskTitle(video("指定标题", {}), [config]), "指定标题");
});

test("已完成任务再多，也能看到未返回任务号的新视频及重跑中的旧节点", () => {
    const history = Array.from({ length: 35 }, (_, i) => video(String(i), { status: "success", videoTaskId: "task-" + i }));
    const previous = video("重跑", { status: "loading", videoTaskId: "old" });
    const fresh = video("新视频", { status: "loading" });
    const nodes = [previous, ...history, fresh];
    const tasks = groupCanvasTasks(nodes, []);
    assert.deepEqual(tasks.running, [{ node: fresh }, { node: previous }]);
    assert.equal(tasks.completed.length, 35);
    assert.deepEqual(tasks.completed[0], { node: history[34] });
    assert.equal(nodes[0], previous);
    assert.equal(nodes[nodes.length - 1], fresh);
});

test("同一节点获得任务号、等待额度、失败、完成时始终只占一行", () => {
    for (const [metadata, group] of [
        [{ status: "loading", videoTaskId: "id" }, "running"],
        [{ status: "loading", videoTaskId: "id", videoResumeDay: "明天" }, "paused"],
        [{ status: "error", videoTaskId: "id", videoResumeDay: "明天" }, "failed"],
        [{ status: "success", videoTaskId: "id" }, "completed"],
    ] as const) {
        const node = video("结果", metadata);
        const tasks = groupCanvasTasks([node], []);
        assert.deepEqual(tasks[group], [{ node }]);
        assert.equal(Object.values(tasks).flat().length, 1);
    }
});

test("普通素材不进任务历史，保留图片任务和没有任务号的失败节点", () => {
    const upload = video("上传", { status: "success", content: "local.mp4" });
    const image = { ...video("图片", { status: "success", images: [{ id: "i", status: "success", taskId: "img", content: "", naturalWidth: 1, naturalHeight: 1, bytes: 1, mimeType: "image/png" }] }), type: CanvasNodeType.Image };
    const failed = video("失败", { status: "error" });
    assert.deepEqual(groupCanvasTasks([upload, image, failed], []), {
        running: [], paused: [], failed: [{ node: failed }], completed: [{ node: image }],
    });
});

test("后台拆段和对应占位节点合并计数，后台记录尚未返回时保留可见节点", () => {
    const source = video("source", { status: "success" });
    const segment = video("remake-job-0-result", { status: "loading", backgroundRemakeId: "job" });
    const nodes = [source, segment, video("remake-job-1-result", { status: "loading", backgroundRemakeId: "job" })];
    const job = { id: "job", sourceId: source.id, state: "running", segments: [{ state: "polling" }, { state: "pending" }] } as RemakeJob;
    assert.equal(groupCanvasTasks(nodes, []).running.length, 2);
    assert.deepEqual(groupCanvasTasks(nodes, [job]).running, [{ job, source, segment }]);
    const paused = groupCanvasTasks(nodes, [{ ...job, state: "paused" }]);
    assert.equal(paused.running.length, 0);
    assert.equal(paused.paused.length, 1);
});
