
import { describe, expect, test } from "bun:test";
import { parseFaceAnalysis } from "./remake-face-prompt";

describe("遮挡分析容错", () => {
    test("模型只给 subjects（没写 summary）也能继续，不再整段卡住", () => {
        const raw = { subjects: [{ subject: "画面中央长黑发人物", kind: "other", detail: "面部被粉色贴纸覆盖，五官不可见" }] };
        const parsed = parseFaceAnalysis(raw);
        expect(parsed.subjects.length).toBe(1);
        expect(parsed.summary).toContain("粉色贴纸");
    });

    test("没有人物时给一句可用的默认摘要", () => {
        expect(parseFaceAnalysis({ subjects: [] }).summary).toContain("未见人物");
    });

    test("真正坏数据仍然拦住：缺 detail 或 kind 不认识", () => {
        expect(() => parseFaceAnalysis({ subjects: [{ subject: "A", kind: "other" }] })).toThrow();
        expect(() => parseFaceAnalysis({ subjects: [{ subject: "A", kind: "unknown-kind", detail: "x" }] })).toThrow();
        expect(() => parseFaceAnalysis(null)).toThrow();
    });
});
