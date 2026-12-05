import { expect, test } from "bun:test";

import { expandCharacterMentions } from "../src/lib/canvas/character-mentions";

const cards = [{ name: "陈拾", description: "黑短发，左眉有疤，蓝色夹克" }];

test("提示词里的 @角色名 会展开成角色锁定段，并把 @ 去掉", () => {
    const { prompt, matched } = expandCharacterMentions("@陈拾 站在雨里回头", cards);
    expect(matched).toEqual(["陈拾"]);
    expect(prompt).toContain("「陈拾」");
    expect(prompt).toContain("站在雨里回头");
    expect(prompt).toContain("【人物锁定】画面里的人物是「陈拾」");
    expect(prompt).toContain("黑短发，左眉有疤，蓝色夹克");
    expect(prompt.includes("@陈拾")).toBe(false);
});

test("没有 @ 或没有匹配的角色卡时原样返回", () => {
    expect(expandCharacterMentions("普通提示词", cards).prompt).toBe("普通提示词");
    expect(expandCharacterMentions("@不存在的人 站在雨里", cards)).toEqual({ prompt: "@不存在的人 站在雨里", matched: [] });
    expect(expandCharacterMentions("@陈拾", []).prompt).toBe("@陈拾");
});

test("同一角色出现多次只补一段锁定，不会重复堆", () => {
    const { prompt } = expandCharacterMentions("@陈拾 走过去，@陈拾 回头", cards);
    expect(prompt.split("【人物锁定】").length - 1).toBe(1);
    expect(prompt).toContain("走过");
    expect(prompt.split("「陈拾」").length - 1).toBeGreaterThanOrEqual(2);
});
