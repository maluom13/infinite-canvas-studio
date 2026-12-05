import { buildCharacterLockPrompt, type CharacterCard } from "./character-lock-prompt";

/**
 * 把提示词里的 `@角色名` 展开成「角色锁定」段。
 *
 * 借鉴 dsh-infinite_canvas 的「@名称 自动携带实体设定」：写提示词时只打 @名，
 * 生成前把角色库里的描述和锁脸要求补进去，避免每次手动复制一大段。
 * 找不到同名角色卡时原样返回，不做任何猜测。
 */
export function expandCharacterMentions(prompt: string, cards: CharacterCard[]): { prompt: string; matched: string[] } {
    const text = prompt || "";
    if (!text || !cards.length) return { prompt: text, matched: [] };
    const matched: string[] = [];
    const blocks: string[] = [];
    let output = text;
    for (const card of cards) {
        const name = (card.name || "").trim();
        if (!name) continue;
        const mention = `@${name}`;
        if (!output.includes(mention)) continue;
        matched.push(name);
        output = output.split(mention).join(`「${name}」`);
        blocks.push(buildCharacterLockPrompt(card));
    }
    if (!blocks.length) return { prompt: text, matched: [] };
    return { prompt: `${output}\n\n${blocks.join("\n\n")}`, matched };
}
