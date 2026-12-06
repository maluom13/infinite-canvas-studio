import { describe, expect, test } from "bun:test";
import { parseFaceAnalysisText } from "./remake-face-prompt";

describe("遮挡分析输出解析（模型不守 JSON 的情况）", () => {
    test("整段就是 JSON", () => {
        const parsed = parseFaceAnalysisText('{"summary":"脸可见","subjects":[{"subject":"A","kind":"visible","detail":"清晰可见"}]}');
        expect(parsed.subjects[0].kind).toBe("visible");
    });

    test("```json 代码块包裹", () => {
        const parsed = parseFaceAnalysisText('好的：\n```json\n{"subjects":[{"subject":"A","kind":"mask","detail":"戴白色口罩"}]}\n```\n以上。');
        expect(parsed.subjects[0].kind).toBe("mask");
    });

    test("前后带解释文字，JSON 夹在中间", () => {
        const parsed = parseFaceAnalysisText('我的结论如下 {"subjects":[{"subject":"A","kind":"blur","detail":"面部打码"}]} 完毕');
        expect(parsed.subjects[0].kind).toBe("blur");
    });

    test("只有中文散文：不再报 Invalid JSON，转成保守条目", () => {
        const parsed = parseFaceAnalysisText("“我只需依据三张采样帧判断：面部被粉色卡通贴纸覆盖，五官不可见。”");
        expect(parsed.subjects.length).toBe(1);
        expect(parsed.subjects[0].kind).toBe("other");
        expect(parsed.summary).toContain("贴纸");
    });

    test("散文里明确说没有人物", () => {
        expect(parseFaceAnalysisText("三张采样帧中均未出现人物，只有街景。").subjects.length).toBe(0);
    });

    test("完全空白仍然拦住", () => {
        expect(() => parseFaceAnalysisText("   ")).toThrow();
    });
});
