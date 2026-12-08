/**
 * 模型 id → 人话。
 *
 * Flow 的模型 id 是 `veo-3.1-lite-8s-landscape` 这种，直接铺在下拉里又长又乱，
 * 用户还得在脑子里翻译一遍。这里只做**显示**层的翻译，值（value）保持原 id 不变，
 * 免得影响调用、配置导入导出和历史数据。
 */

const orientation = (value: string) => {
    if (value === "portrait") return "竖屏";
    if (value === "landscape") return "横屏";
    if (value === "square") return "方形";
    if (value === "four-three") return "4:3";
    if (value === "three-four") return "3:4";
    return value;
};

const tier = (value: string) => {
    const map: Record<string, string> = { lite: "Lite", fast: "Fast", quality: "Quality" };
    return map[value.toLowerCase()] || value;
};

export function prettyModelLabel(model: string): string {
    const text = (model || "").trim();
    if (!text) return "";

    const image = /^(gemini-3\.1-flash-(lite-)?image)-([a-z0-9-]+?)(?:-(2|4)k)?$/i.exec(text);
    if (image) {
        const name = image[2] ? "Nano Banana 2 Lite" : "Nano Banana 2.1";
        const size = image[4] ? ` · ${image[4]}K` : "";
        return `${name} · ${orientation(image[3])}${size}`;
    }

    const veo = /^veo-3\.1-(lite|fast|quality)-(\d+)s-(landscape|portrait)$/i.exec(text);
    if (veo) return `Veo 3.1 ${tier(veo[1])} · ${veo[2]}s · ${orientation(veo[3])}`;

    const omni = /^omni-(\d+(?:\.\d+)?)-flash-(\d+)s-(landscape|portrait)$/i.exec(text);
    if (omni) return `Omni ${omni[1]} Flash · ${omni[2]}s · ${orientation(omni[3])}`;

    return text;
}
