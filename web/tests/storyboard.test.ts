import { describe, expect, test } from "bun:test";

import { parseStoryboardMarkdown, shotToPrompt } from "@/lib/canvas/storyboard";

const TABLE = [
    "| # | 时长 | 景别 | 运镜 | 画面内容 | 台词/音效 |",
    "|---|------|------|------|----------|-----------|",
    "| 1 | 4s | 中景 | 固定 | 她站在雨里，抬头看天 | 雨声 |",
    "| 2 | 3s | 近景 | 缓推 | 雨水落进眼睛，她不躲 | 心跳 |",
    "| 3 | 5s | 全景 | 后拉 | 她转身走进雨幕 | 音乐起 |",
    "",
    "接法：1→2 视线接（抬头→眼睛）；2→3 动作接。",
].join("\n");

describe("分镜表解析", () => {
    test("按表头名字认列，不依赖列顺序", () => {
        const moved = [
            "| 画面内容 | 景别 | 时长 | 运镜 | # |",
            "|---|---|---|---|---|",
            "| 她站在雨里 | 中景 | 4s | 固定 | 1 |",
        ].join("\n");
        const shots = parseStoryboardMarkdown(moved);
        expect(shots.length).toBe(1);
        expect(shots[0].action).toBe("她站在雨里");
        expect(shots[0].shotSize).toBe("中景");
        expect(shots[0].duration).toBe("4s");
    });

    test("普通表格不误判：没有画面内容列就返回空", () => {
        const table = ["| a | b |", "|---|---|", "| 1 | 2 |"].join("\n");
        expect(parseStoryboardMarkdown(table).length).toBe(0);
    });

    test("跳过表头分隔行、忽略空行和表外文字", () => {
        const shots = parseStoryboardMarkdown(TABLE);
        expect(shots.length).toBe(3);
        expect(shots[2].action).toContain("转身走进雨幕");
        expect(shots[2].audio).toBe("音乐起");
    });

    test("没有编号列时用行号兜底", () => {
        const noIndex = ["| 景别 | 画面内容 |", "|---|---|", "| 特写 | 手指颤抖 |"].join("\n");
        expect(parseStoryboardMarkdown(noIndex)[0].index).toBe("1");
    });

    test("拼提示词：摄影语言在前，动作在后", () => {
        const [first] = parseStoryboardMarkdown(TABLE);
        expect(shotToPrompt(first)).toBe("中景，固定机位，4s。她站在雨里，抬头看天");
    });
});
