/**
 * 角色锁定提示词。
 *
 * 现实前提：Muse 的参考图对「锁脸」帮助有限，没有任何提示词能强制平台锁脸
 * （masonmosen/muse-video-prompt-skill 的 consistency.md 实测结论一致）。
 * 提示词能做的是三件事，按有效性排序：
 *   1. 角色描述逐字复用——每次改写描述是变脸第一诱因；
 *   2. 把参考图分工写清楚——只参考脸，别让它连服装背景一起抄；
 *   3. 强锁脸指令 + 否定式锚定，降低漂移概率。
 * 真要锁死，得走换模型（Seedance omni-reference）或生成后本地换脸，画布这一层做不到。
 */

export type CharacterCard = { name: string; description?: string };

/** 参考图怎么拍：拍不好，提示词再强也没用。 */
export const CHARACTER_REFERENCE_TIPS = "参考图决定上限：正面或 3/4 全脸、均匀布光、中性表情、单人、无遮挡、别戴墨镜。至少两张——一张面部特写（放第 1 张）加一张全身像（服装造型）。";

export function buildCharacterLockPrompt(card: CharacterCard, imageCount = 1): string {
    const name = (card.name || "").trim() || "主角";
    const detail = (card.description || "").trim();
    const lines = [
        `【人物锁定】画面里的人物是「${name}」，全片只能是同一个人。`,
    ];
    if (detail) lines.push(`固定特征（逐字复用，禁止改写）：${detail}`);
    lines.push("面部要求：脸型、五官比例、眉眼间距、鼻唇比例、脸部轮廓、肤色与发际线必须与参考图一致，以参考图的人脸身份为最高优先级。");
    lines.push(imageCount > 1
        ? `参考图分工：第 1 张只提供面部特征（脸型、五官、肤色），不参考它的服装、发型与背景；其余 ${imageCount - 1} 张提供服装、发型、场景与光线。`
        : "参考图分工：只参考这张图的面部特征（脸型、五官、肤色），服装与场景按提示词另写。");
    lines.push("禁止：面部漂移、换脸、网红脸化、眼睛大小改变、脸型变宽或变长、年龄变化、过度磨皮；不要为了好看改五官。");
    return lines.join("\n");
}
