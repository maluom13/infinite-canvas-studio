import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { AgentAttachment } from "./types.js";

export type WrittenAgentAttachment = {
    path: string;
    name: string;
    type: string;
    isImage: boolean;
};

/** 把浏览器传来的 Data URL 写成一次 turn 可读取的临时文件。 */
export async function writeAgentAttachments(attachments: AgentAttachment[]): Promise<WrittenAgentAttachment[]> {
    const written: WrittenAgentAttachment[] = [];
    try {
        for (const [index, item] of attachments.entries()) {
            const parsed = parseDataUrl(item.dataUrl || "");
            if (!parsed) continue;
            const name = item.name?.trim() || `附件${index + 1}`;
            const type = (item.type || parsed.type || "application/octet-stream").split(";", 1)[0].toLowerCase();
            const extension = extensionFor(name, type);
            const file = path.join(os.tmpdir(), `infinite-canvas-${Date.now()}-${Math.random().toString(16).slice(2)}${extension}`);
            await fs.writeFile(file, parsed.bytes);
            written.push({ path: file, name, type, isImage: type.startsWith("image/") });
        }
        return written;
    } catch (error) {
        await removeAgentAttachments(written);
        throw error;
    }
}

export async function removeAgentAttachments(attachments: WrittenAgentAttachment[]) {
    await Promise.all(attachments.map((item) => fs.unlink(item.path).catch(() => undefined)));
}

export function attachmentFilePrompt(attachments: WrittenAgentAttachment[]) {
    const files = attachments.filter((item) => !item.isImage);
    if (!files.length) return "";
    const rows = files.map((item, index) => `${index + 1}. ${item.name}：${item.path}`).join("\n");
    return `\n\n本轮上传的文件已经临时保存到本机，可直接用工具读取。不要把文件名当成文件内容，先读取对应路径再回答：\n${rows}`;
}

function parseDataUrl(value: string): { type: string; bytes: Buffer } | null {
    const match = value.match(/^data:([^;,]*)(;base64)?,([\s\S]*)$/i);
    if (!match) return null;
    try {
        const type = match[1] || "application/octet-stream";
        const bytes = match[2]
            ? Buffer.from(match[3], "base64")
            : Buffer.from(decodeURIComponent(match[3]), "utf8");
        return bytes.length ? { type, bytes } : null;
    } catch {
        return null;
    }
}

function extensionFor(name: string, type: string) {
    const original = path.extname(name).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/.test(original)) return original;
    const byType: Record<string, string> = {
        "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif",
        "video/mp4": ".mp4", "video/quicktime": ".mov", "video/webm": ".webm", "video/3gpp": ".3gp",
        "application/pdf": ".pdf", "application/json": ".json", "text/plain": ".txt", "text/markdown": ".md",
        "text/csv": ".csv", "application/rtf": ".rtf", "application/msword": ".doc", "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    };
    return byType[type] || ".bin";
}
