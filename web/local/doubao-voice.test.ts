import { expect, test } from "bun:test";
import { doubaoVoicePrompt } from "../src/lib/doubao-voice";
import { requestDoubaoVoice } from "../src/services/api/doubao";

test("豆包按角色和表演要求朗读，保留台词与换行", () => {
    const input = "孙女：奶奶，听！\n奶奶：是上课铃。";
    const prompt = doubaoVoicePrompt({ voice: "doubao-dialogue", speed: 0.9, instructions: "轻声说", input });
    for (const part of ["按角色区分声音", "0.9 倍", "轻声说", "背景音乐"]) expect(prompt).toContain(part);
    expect(prompt.endsWith("【台词】\n" + input)).toBe(true);
});

test("豆包只向本机配音入口发台词，文字回复和空音频不能当作成功", async () => {
    const original = globalThis.fetch;
    const request = () => requestDoubaoVoice("听。", "doubao-young", "", 1);
    try {
        globalThis.fetch = (async (url, init) => {
            expect(url).toBe("/doubao/v1/audio/speech");
            expect(JSON.parse(String(init?.body))).toEqual({ model: "doubao-voice", input: "听。", voice: "doubao-young", speed: 1, instructions: "" });
            return Response.json({ error: { message: "请先登录" } }, { status: 401 });
        }) as typeof fetch;
        await expect(request()).rejects.toThrow("请先登录");
        const headers = { "Content-Type": "audio/mpeg" };
        globalThis.fetch = (async () => new Response("", { headers })) as typeof fetch;
        await expect(request()).rejects.toThrow("音频为空");
        globalThis.fetch = (async () => new Response("abc", { headers })) as typeof fetch;
        expect((await request()).size).toBe(3);
    } finally {
        globalThis.fetch = original;
    }
});
