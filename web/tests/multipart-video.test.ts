import { describe, expect, test } from "bun:test";

import { guessMime, parseMultipart, toDataUrls, videoRequestFromMultipart } from "../local/multipart-video";

const BOUNDARY = "----canvasboundary123";

function buildBody(parts: { name: string; value?: string; filename?: string; type?: string; data?: Buffer }[]) {
    const chunks: Buffer[] = [];
    for (const part of parts) {
        const filename = part.filename ? `; filename="${part.filename}"` : "";
        const type = part.type ? `\r\nContent-Type: ${part.type}` : "";
        chunks.push(Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="${part.name}"${filename}${type}\r\n\r\n`));
        chunks.push(part.data || Buffer.from(part.value || ""));
        chunks.push(Buffer.from("\r\n"));
    }
    chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
    return Buffer.concat(chunks);
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80, 7)]);
const PNG_LAST = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(80, 9)]);

describe("multipart 视频请求", () => {
    test("拆出普通字段与文件（二进制不被截断）", () => {
        const body = buildBody([
            { name: "model", value: "muse-video" },
            { name: "prompt", value: "一只猫在海边散步" },
            { name: "seconds", value: "6" },
            { name: "ratio", value: "16:9" },
            { name: "resolution_name", value: "720p" },
            { name: "image[]", filename: "ref_1.png", type: "image/png", data: PNG },
        ]);
        const parts = parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`);
        expect(parts.length).toBe(6);
        expect(parts[5].name).toBe("image[]");
        expect(parts[5].data.equals(PNG)).toBe(true);
        const request = videoRequestFromMultipart(parts, "muse-video") as Record<string, unknown>;
        expect(request.prompt).toBe("一只猫在海边散步");
        expect(request.duration).toBe(6);
        expect(request.aspect_ratio).toBe("16:9");
        expect(request.resolution).toBe("720p");
        expect((request.images as string[]).length).toBe(1);
        expect((request.images as string[])[0].startsWith("data:image/png;base64,")).toBe(true);
    });

    test("首尾帧模式：同一张图用两个字段名发两次也只留一份，顺序不乱", () => {
        const body = buildBody([
            { name: "prompt", value: "从白天到夜晚" },
            { name: "first_frame", filename: "first.png", type: "image/png", data: PNG },
            { name: "images", filename: "first.png", type: "image/png", data: PNG },
            { name: "last_frame", filename: "last.png", type: "image/png", data: PNG_LAST },
            { name: "images", filename: "last.png", type: "image/png", data: PNG_LAST },
        ]);
        const parts = parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`);
        const urls = toDataUrls(parts.filter((part) => part.filename));
        expect(urls.length).toBe(2);
        expect(urls[0]).not.toBe(urls[1]);
    });

    test("没有 ratio 时不传 aspect_ratio（让 Muse 自己按图判断）", () => {
        const body = buildBody([{ name: "prompt", value: "x" }, { name: "ratio", value: "auto" }]);
        const request = videoRequestFromMultipart(parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`), "muse-video") as Record<string, unknown>;
        expect("aspect_ratio" in request).toBe(false);
        expect(request.model).toBe("muse-video");
    });

    test("没有 boundary 或内容为空时返回空数组，不抛错", () => {
        expect(parseMultipart(Buffer.from("x"), "multipart/form-data")).toEqual([]);
        expect(parseMultipart(Buffer.alloc(0), `multipart/form-data; boundary=${BOUNDARY}`)).toEqual([]);
    });

    test("按扩展名兜底识别类型", () => {
        expect(guessMime({ name: "image[]", filename: "a.jpg", contentType: "", data: Buffer.alloc(1) })).toBe("image/jpeg");
        expect(guessMime({ name: "image[]", filename: "a.bin", contentType: "application/octet-stream", data: Buffer.alloc(1) })).toBe("application/octet-stream");
    });
});
