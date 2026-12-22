import test from "node:test";
import assert from "node:assert/strict";
import { CanvasNodeType } from "@/types/canvas";
import { remakeNodes } from "./use-background-remake";
import type { RemakeJob } from "../../../local/remake-types";

function job(overrides: Partial<RemakeJob> = {}): RemakeJob {
    return {
        id: "remake-test",
        projectId: "project",
        sourceId: "source",
        prompt: "复刻原片",
        model: "muse-video",
        modelOption: "muse-video",
        ratio: "16:9",
        resolution: "1080p",
        size: "1920x1080",
        generateAudio: false,
        watermark: false,
        x: 0,
        y: 0,
        width: 320,
        height: 180,
        state: "paused",
        error: "Codex 遮挡分析失败，未提交 Muse。（ERROR: Reconnecting... 2/5）",
        segments: [
            { start: 0, end: 10, state: "pending" },
            { start: 10, end: 20, state: "pending" },
            { start: 20, end: 30, state: "pending" },
        ],
        createdAt: new Date().toISOString(),
        ...overrides,
    };
}

function resultNodes(value: RemakeJob) {
    return remakeNodes(value).nodes.filter((node) => node.type === CanvasNodeType.Video && node.id.endsWith("-result"));
}

test("暂停时只把当前失败片段标红，后续片段保持等待", () => {
    const nodes = resultNodes(job());
    assert.equal(nodes[0]?.metadata?.status, "error");
    assert.match(nodes[0]?.metadata?.errorDetails || "", /网络连接中断/);
    assert.equal(nodes[1]?.metadata?.status, "loading");
    assert.equal(nodes[1]?.metadata?.errorDetails, undefined);
    assert.equal(nodes[2]?.metadata?.status, "loading");
    assert.equal(nodes[2]?.metadata?.errorDetails, undefined);
});

test("已完成片段不受暂停错误影响，明确失败片段显示中文原因", () => {
    const nodes = resultNodes(job({ segments: [
        { start: 0, end: 10, state: "completed" },
        { start: 10, end: 20, state: "failed" },
        { start: 20, end: 30, state: "pending" },
    ], error: "fetch failed" }));
    assert.equal(nodes[0]?.metadata?.status, "success");
    assert.equal(nodes[1]?.metadata?.status, "error");
    assert.match(nodes[1]?.metadata?.errorDetails || "", /网络请求失败/);
    assert.equal(nodes[2]?.metadata?.status, "loading");
});
