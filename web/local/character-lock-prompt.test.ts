import { expect, test } from "bun:test";

import { CHARACTER_REFERENCE_TIPS, buildCharacterLockPrompt } from "../src/lib/canvas/character-lock-prompt";

test("锁脸提示词带上角色名和固定特征，并要求逐字复用", () => {
    const prompt = buildCharacterLockPrompt({ name: "阿岚", description: "鹅蛋脸，单眼皮，左侧眉尾有痣，黑色齐肩发" });
    expect(prompt).toContain("阿岚");
    expect(prompt).toContain("左侧眉尾有痣");
    expect(prompt).toContain("逐字复用");
    expect(prompt).toContain("最高优先级");
    // 否定式锚定必须齐
    for (const banned of ["面部漂移", "换脸", "网红脸化", "过度磨皮"]) expect(prompt).toContain(banned);
});

test("没有填特征时也能用，不出现空的「固定特征」行", () => {
    const prompt = buildCharacterLockPrompt({ name: "", description: "" });
    expect(prompt).toContain("主角");
    expect(prompt).not.toContain("固定特征（逐字复用");
});

test("参考图分工按张数变化：单图只参考脸，多图分脸与造型", () => {
    const single = buildCharacterLockPrompt({ name: "A" }, 1);
    expect(single).toContain("只参考这张图的面部特征");
    const multi = buildCharacterLockPrompt({ name: "A" }, 3);
    expect(multi).toContain("第 1 张只提供面部特征");
    expect(multi).toContain("其余 2 张提供服装");
});

test("参考图拍摄建议覆盖关键要求", () => {
    for (const key of ["3/4", "均匀布光", "单人", "面部特写", "全身"]) expect(CHARACTER_REFERENCE_TIPS).toContain(key);
});
