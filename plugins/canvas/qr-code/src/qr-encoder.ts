// 二维码编码器:基于成熟库 qrcode 的核心编码器(仅编码,不含 PNG/CLI 依赖),
// 打包时被 esbuild 内联进插件产物,离线可用。输出二维布尔矩阵 true=黑点。
import QRCode from "qrcode/lib/core/qrcode.js";

export type QrMatrix = { size: number; get: (r: number, c: number) => boolean };

// 生成二维码矩阵;纠错等级 M(兼顾容量与容错)。内容过长会抛错。
export function encodeQr(text: string): QrMatrix {
    const qr = QRCode.create(text || " ", { errorCorrectionLevel: "M" });
    const modules = qr.modules;
    const size = modules.size;
    return { size, get: (r, c) => modules.get(r, c) === 1 };
}
