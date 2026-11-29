/**
 * multipart/form-data 解析（只给本地桥接用）。
 *
 * 为什么需要：画布按 OpenAI 习惯用 multipart 传视频请求（图片是文件），
 * 而 Muse2API 的 /v1/videos 只认 JSON。桥接里得先拆开、再把图片转成 dataURL，
 * 拼成它认识的 JSON。
 *
 * 不用 busboy 之类：这里只解析本机画布发来的请求，字段固定、体积可控，
 * 自己拆能少一层依赖和安装失败的可能。二进制安全（按 Buffer 切，不转字符串）。
 */

export type MultipartPart = {
    name: string;
    filename: string;
    contentType: string;
    data: Buffer;
};

const CRLF = Buffer.from("\r\n");

function readBoundary(contentType: string) {
    const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || "");
    const value = (match?.[1] || match?.[2] || "").trim();
    return value || "";
}

function parseHeaders(headerText: string) {
    let name = "";
    let filename = "";
    let contentType = "";
    for (const line of headerText.split("\r\n")) {
        const disposition = /^content-disposition:\s*(.+)$/i.exec(line);
        if (disposition) {
            name = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition[1])?.[1] || /(?:^|;)\s*name=([^;]+)/i.exec(disposition[1])?.[1]?.trim() || "";
            filename = /filename="([^"]*)"/i.exec(disposition[1])?.[1] || /filename=([^;]+)/i.exec(disposition[1])?.[1]?.trim() || "";
        }
        const type = /^content-type:\s*(.+)$/i.exec(line);
        if (type) contentType = type[1].trim();
    }
    return { name, filename, contentType };
}

export function parseMultipart(body: Buffer, contentType: string): MultipartPart[] {
    const boundary = readBoundary(contentType);
    if (!boundary) return [];
    const first = Buffer.from(`--${boundary}`);
    const delimiter = Buffer.from(`\r\n--${boundary}`);
    const parts: MultipartPart[] = [];
    let cursor = body.indexOf(first);
    if (cursor < 0) return [];
    cursor += first.length;
    while (cursor < body.length) {
        // 结束标记 --boundary--
        if (body[cursor] === 0x2d && body[cursor + 1] === 0x2d) break;
        if (body[cursor] === 0x0d && body[cursor + 1] === 0x0a) cursor += 2;
        const next = body.indexOf(delimiter, cursor);
        if (next < 0) break;
        let end = next;
        if (body[end - 2] === CRLF[0] && body[end - 1] === CRLF[1]) end -= 2;
        const segment = body.subarray(cursor, end);
        const split = segment.indexOf(Buffer.from("\r\n\r\n"));
        if (split >= 0) {
            const headers = parseHeaders(segment.subarray(0, split).toString("utf8"));
            if (headers.name) {
                parts.push({ ...headers, data: segment.subarray(split + 4) });
            }
        }
        cursor = next + delimiter.length;
    }
    return parts;
}

const MIME_BY_EXTENSION: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mp3: "audio/mpeg", wav: "audio/wav" };

export function guessMime(part: MultipartPart) {
    if (part.contentType && part.contentType !== "application/octet-stream") return part.contentType;
    const ext = /\.([a-z0-9]+)$/i.exec(part.filename)?.[1]?.toLowerCase() || "";
    return MIME_BY_EXTENSION[ext] || "application/octet-stream";
}

/** 图片/视频按内容去重：画布为了兼容不同接口会把同一张图用两个字段名各发一次。 */
export function toDataUrls(parts: MultipartPart[]) {
    const seen = new Set<string>();
    const urls: string[] = [];
    for (const part of parts) {
        const key = `${part.data.length}:${part.data.subarray(0, 24).toString("base64")}:${part.data.subarray(-16).toString("base64")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        urls.push(`data:${guessMime(part)};base64,${part.data.toString("base64")}`);
    }
    return urls;
}

/** 画布的视频请求 → Muse2API 的 VideoRequest（字段名不一样，挑着映射）。 */
export function videoRequestFromMultipart(parts: MultipartPart[], fallbackModel: string) {
    const fields = new Map<string, string>();
    for (const part of parts) {
        if (!part.filename) fields.set(part.name, part.data.toString("utf8"));
    }
    const images = parts.filter((part) => ["first_frame", "last_frame", "image[]", "images", "image"].includes(part.name) && part.filename);
    const videos = parts.filter((part) => ["video[]", "videos"].includes(part.name) && part.filename);
    const audios = parts.filter((part) => ["audio[]", "audios"].includes(part.name) && part.filename);
    const seconds = Number(fields.get("seconds") || "");
    const ratio = (fields.get("ratio") || "").trim();
    return {
        model: fields.get("model") || fallbackModel,
        prompt: fields.get("prompt") || "",
        ...(Number.isFinite(seconds) && seconds > 0 ? { duration: Math.round(seconds) } : {}),
        ...(fields.get("size") ? { size: fields.get("size") } : {}),
        ...(ratio && ratio !== "auto" ? { aspect_ratio: ratio } : {}),
        ...(fields.get("resolution_name") ? { resolution: fields.get("resolution_name") } : {}),
        ...(images.length ? { images: toDataUrls(images) } : {}),
        ...(videos.length ? { videos: toDataUrls(videos) } : {}),
        ...(audios.length ? { audios: toDataUrls(audios) } : {}),
    };
}
