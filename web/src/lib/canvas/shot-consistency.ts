/**
 * 跨镜一致性：离线、确定性的画面比对，不花额度。
 *
 * 只用两样信号：
 *  - dHash（结构）：把画面缩到 9×8 灰度，比较相邻像素亮度高低，得到 64 位指纹。
 *    对机位、构图、人物姿态变化敏感，但对整体色调不敏感。
 *  - 色调直方图（tone）：HSV 里 H 分 12 桶 + 明度 8 桶，归一化后算 L1 距离。
 *    对打光/色温/场景基调变化敏感。
 *
 * 判定阈值是经验值（见下方 THRESHOLDS 注释），只用来"提醒人去看"，不是绝对结论。
 */

export type ShotSignature = { dhash: string; tone: number[]; aspect: number };

export const THRESHOLDS = {
    /** dHash 汉明距离占比；同一个人换机位通常 < 0.18，换人/换场景往往 > 0.3 */
    structure: 0.2,
    /** 色调直方图 L1 距离（0~2）；同一场光线下通常 < 0.25 */
    tone: 0.28,
};

const HUE_BINS = 12;
const VALUE_BINS = 8;

export async function computeShotSignature(source: Blob | string): Promise<ShotSignature> {
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    try {
        const image = await loadImage(url);
        const width = 9;
        const height = 8;
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("画不出缩略图");
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);

        // dHash
        const gray: number[] = [];
        for (let i = 0; i < width * height; i += 1) {
            gray.push(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
        }
        let bits = "";
        for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width - 1; x += 1) {
                bits += gray[y * width + x] > gray[y * width + x + 1] ? "1" : "0";
            }
        }

        // 色调直方图：单独再画一张稍大的图，保证色相统计稳定
        const toneCanvas = document.createElement("canvas");
        toneCanvas.width = 48;
        toneCanvas.height = 48;
        const toneContext = toneCanvas.getContext("2d", { willReadFrequently: true });
        if (!toneContext) throw new Error("画不出色调图");
        toneContext.drawImage(image, 0, 0, 48, 48);
        const toneData = toneContext.getImageData(0, 0, 48, 48).data;
        const tone = new Array(HUE_BINS + VALUE_BINS).fill(0);
        let counted = 0;
        for (let i = 0; i < toneData.length; i += 4) {
            const r = toneData[i] / 255;
            const g = toneData[i + 1] / 255;
            const b = toneData[i + 2] / 255;
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const delta = max - min;
            // 太黑或灰得没颜色的像素不参与色相统计，但仍计入明度
            if (max > 0.06 && delta > 0.02) {
                let hue = 0;
                if (max === r) hue = ((g - b) / delta) % 6;
                else if (max === g) hue = (b - r) / delta + 2;
                else hue = (r - g) / delta + 4;
                hue = ((hue * 60) + 360) % 360;
                tone[Math.min(HUE_BINS - 1, Math.floor((hue / 360) * HUE_BINS))] += 1;
            }
            tone[HUE_BINS + Math.min(VALUE_BINS - 1, Math.floor(max * VALUE_BINS))] += 1;
            counted += 1;
        }
        for (let i = 0; i < tone.length; i += 1) tone[i] = counted ? tone[i] / counted : 0;

        return { dhash: bits, tone, aspect: image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 0 };
    } finally {
        if (typeof source !== "string") URL.revokeObjectURL(url);
    }
}

function loadImage(url: string) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("画面读不出来"));
        image.src = url;
    });
}

export type ShotComparison = { structure: number; tone: number; verdict: "ok" | "warn" | "diff" };

export function compareShots(a: ShotSignature, b: ShotSignature): ShotComparison {
    let diff = 0;
    const length = Math.min(a.dhash.length, b.dhash.length);
    for (let i = 0; i < length; i += 1) if (a.dhash[i] !== b.dhash[i]) diff += 1;
    const structure = length ? diff / length : 0;
    let toneDiff = 0;
    for (let i = 0; i < a.tone.length; i += 1) toneDiff += Math.abs((a.tone[i] || 0) - (b.tone[i] || 0));
    const tone = toneDiff;
    const verdict = structure > THRESHOLDS.structure * 1.6 || tone > THRESHOLDS.tone * 1.6 ? "diff" : structure > THRESHOLDS.structure || tone > THRESHOLDS.tone ? "warn" : "ok";
    return { structure, tone, verdict };
}
