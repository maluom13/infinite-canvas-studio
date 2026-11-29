import { describe, expect, test } from "bun:test";

import { applyVideoShot, findVideoShot, VIDEO_SHOTS, VIDEO_SHOT_ROTATION, videoShotLabel } from "../src/lib/video-shots";

describe("视频镜头", () => {
    test("不选镜头时提示词原样不动", () => {
        expect(applyVideoShot("一只猫在窗边", "auto").prompt).toBe("一只猫在窗边");
        expect(applyVideoShot("一只猫在窗边", "").prompt).toBe("一只猫在窗边");
        expect(applyVideoShot("一只猫在窗边", undefined).prompt).toBe("一只猫在窗边");
    });

    test("选中景时把摄影语言追加在原文后面", () => {
        const result = applyVideoShot("一只猫在窗边", "medium");
        expect(result.shot).toBe("medium");
        expect(result.prompt.startsWith("一只猫在窗边")).toBe(true);
        expect(result.prompt).toContain("镜头：中景");
        expect(result.prompt).toContain("medium shot");
    });

    test("多镜头轮换：连续生成依次取不同镜头", () => {
        const first = applyVideoShot("分镜", "rotate");
        const second = applyVideoShot("分镜", "rotate");
        const third = applyVideoShot("分镜", "rotate");
        expect(first.shot).toBe(VIDEO_SHOT_ROTATION[0]);
        expect(second.shot).toBe(VIDEO_SHOT_ROTATION[1]);
        expect(third.shot).toBe(VIDEO_SHOT_ROTATION[2]);
        expect(new Set([first.shot, second.shot, third.shot]).size).toBe(3);
    });

    test("未知镜头 id 当作自动，不乱改提示词", () => {
        const result = applyVideoShot("原文", "not-a-shot");
        expect(result.shot).toBe("auto");
        expect(result.prompt).toBe("原文");
    });

    test("镜头表完整：景别、角度、运镜都有，且每个都能查回标签", () => {
        const groups = new Set(VIDEO_SHOTS.map((shot) => shot.group));
        expect(groups.has("size")).toBe(true);
        expect(groups.has("angle")).toBe(true);
        expect(groups.has("move")).toBe(true);
        for (const shot of VIDEO_SHOTS) {
            expect(findVideoShot(shot.id)?.id).toBe(shot.id);
            expect(videoShotLabel(shot.id)).toBe(shot.label);
            expect(videoShotLabel(shot.id, "en-US")).toBe(shot.labelEn);
        }
        expect(videoShotLabel("rotate")).toBe("多镜头轮换");
        expect(videoShotLabel("rotate", "en-US")).toBe("Rotate shots");
        expect(videoShotLabel("auto")).toBe("自动");
    });
});
