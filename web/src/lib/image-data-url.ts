/**
 * 把图片压成一张「够渲染用」的 JPEG dataURL。
 *
 * 为什么要压：画布的图存在浏览器里，服务端拿不到 blob: 地址，只能由前端
 * 把字节传过去。原图动辄 2K~4K，六张 base64 一起传要几十 MB，桥接落盘和
 * 后续 Chromium 读图都跟着变慢。Guanmo 的牌面在成片里只有几百像素宽，
 * 1280 宽、JPEG 0.86 肉眼看不出差别。
 */
export async function blobToRenderDataUrl(blob: Blob, maxWidth = 1280, quality = 0.86): Promise<string> {
    const bitmap = await createImageBitmap(blob);
    try {
        const scale = Math.min(1, maxWidth / bitmap.width);
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("浏览器不支持画布，无法处理这张图");
        context.drawImage(bitmap, 0, 0, width, height);
        return canvas.toDataURL("image/jpeg", quality);
    } finally {
        bitmap.close?.();
    }
}
