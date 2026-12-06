// qrcode 核心编码器没有对应的类型声明(官方 @types 只覆盖主入口),
// 这里声明最小可用形状,供 qr-encoder.ts 使用。
declare module "qrcode/lib/core/qrcode.js" {
    type QrModules = { size: number; get: (row: number, col: number) => number | boolean; data?: Uint8Array };
    const QRCode: {
        create(
            text: string | Array<{ data: string; mode?: string }>,
            options?: { errorCorrectionLevel?: "L" | "M" | "Q" | "H"; version?: number; maskPattern?: number },
        ): { modules: QrModules };
    };
    export default QRCode;
}
