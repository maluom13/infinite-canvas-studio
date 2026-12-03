import { describe, expect, test } from "bun:test";

import { imageModelFor, parseMultipart, videoModelFor } from "./flow-bridge";

/**
 * 这几条都是「画布传的东西」和「flow2api 要的东西」对不上的地方：
 * 画布给像素尺寸、秒数和模式，Flow 只认名字里的比例、时长和模式。
 */

describe("图片模型名按尺寸补比例", () => {
    test("横图补 landscape", () => {
        expect(imageModelFor("gemini-3.1-flash-image", "1536x864")).toBe("gemini-3.1-flash-image-landscape");
    });
    test("竖图补 portrait", () => {
        expect(imageModelFor("gemini-3.1-flash-image", "864x1536")).toBe("gemini-3.1-flash-image-portrait");
    });
    test("方图补 square", () => {
        expect(imageModelFor("gemini-3.1-flash-image", "1024x1024")).toBe("gemini-3.1-flash-image-square");
    });
    test("名字里已经有比例就不动", () => {
        expect(imageModelFor("gemini-3.1-flash-image-portrait", "1024x1024")).toBe("gemini-3.1-flash-image-portrait");
    });
});

describe("视频模型名按模式与时长拼", () => {
    test("纯文字按秒数", () => {
        expect(videoModelFor("veo-3.1-fast-8s-landscape", 4, 0, 0)).toBe("veo-3.1-fast-4s-landscape");
    });
    test("首尾帧转 i2v", () => {
        expect(videoModelFor("veo-3.1-fast-8s-landscape", 8, 2, 0)).toBe("veo-3.1-fast-i2v-8s-landscape");
    });
    test("多参考图转 r2v", () => {
        expect(videoModelFor("veo-3.1-quality-8s-portrait", 8, 0, 3)).toBe("veo-3.1-quality-r2v-8s-portrait");
    });
    test("omni 不改模式，只按时长", () => {
        expect(videoModelFor("omni-1.2-flash-8s-landscape", 15, 0, 1)).toBe("omni-1.2-flash-15s-landscape");
    });
    test("秒数超范围会被夹住", () => {
        expect(videoModelFor("veo-3.1-fast-8s-landscape", 20, 0, 0)).toBe("veo-3.1-fast-8s-landscape");
        expect(videoModelFor("omni-1.2-flash-8s-landscape", 1, 0, 0)).toBe("omni-1.2-flash-3s-landscape");
    });
});

describe("multipart 解析", () => {
    test("能同时取出字段与文件", () => {
        const boundary = "----test";
        const body = Buffer.from(
            [
                `--${boundary}`,
                'Content-Disposition: form-data; name="prompt"',
                "",
                "一只猫",
                `--${boundary}`,
                'Content-Disposition: form-data; name="first_frame"; filename="a.png"',
                "Content-Type: image/png",
                "",
                "PNGDATA",
                `--${boundary}--`,
                "",
            ].join("\r\n"),
            "utf8",
        );
        const parsed = parseMultipart(body, `multipart/form-data; boundary=${boundary}`);
        expect(parsed?.fields.prompt).toBe("一只猫");
        expect(parsed?.parts.length).toBe(1);
        expect(parsed?.parts[0].name).toBe("first_frame");
        expect(parsed?.parts[0].bytes.toString("utf8")).toBe("PNGDATA");
    });
});
