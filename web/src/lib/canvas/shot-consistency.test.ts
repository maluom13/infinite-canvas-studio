import { describe, expect, test } from "bun:test";
import { compareShots, THRESHOLDS, type ShotSignature } from "./shot-consistency";

const make = (bits: string, tone: number[]): ShotSignature => ({ dhash: bits, tone, aspect: 0.5625 });

describe("跨镜一致性判定", () => {
    test("结构色调都接近 → 一致", () => {
        const a = make("1010101010101010", [0.5, 0.3, 0.2]);
        const result = compareShots(a, a);
        expect(result.verdict).toBe("ok");
        expect(result.structure).toBe(0);
        expect(result.tone).toBe(0);
    });

    test("结构略变、色调稳 → 可疑", () => {
        const a = make("1010101010101010", [0.5, 0.3, 0.2]);
        const b = make("1010101001100110", [0.52, 0.28, 0.2]); // 结构差 25%，色调几乎不变
        const result = compareShots(a, b);
        expect(result.verdict).toBe("warn");
    });

    test("结构和色调同时大改 → 差异大", () => {
        const a = make("1111111111111111", [0.9, 0.05, 0.05]);
        const b = make("0000000000000000", [0.05, 0.9, 0.05]);
        expect(compareShots(a, b).verdict).toBe("diff");
    });

    test("阈值本身是有意义的正数", () => {
        expect(THRESHOLDS.structure).toBeGreaterThan(0);
        expect(THRESHOLDS.tone).toBeGreaterThan(0);
    });
});
