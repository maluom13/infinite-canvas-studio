import assert from "node:assert/strict";
import test from "node:test";

import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "@/types/canvas";

import { assembleCinemaPrompt, buildCharacterTurnaroundPrompt, buildDirectorPlanPrompt, buildFilmNarration, buildSceneConceptPrompt, buildSegmentPrompts, buildSegmentShots, buildStoryKeyframePrompt, buildTurnaroundPrompts, buildTurnaroundPromptsFromPlan, buildVideoBgmProfile, detectFilmGenre, enrichDirectorShots, genreBgmKeyword, parseDirectorPlan, parseVideoBgmDirectorPlan, pickBestBgmTrack, pickRandomFilmPreset, resolvePoolConcurrency, runWithConcurrency } from "./auto-short-film";

if (typeof globalThis.localStorage === "undefined") {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
        get length() { return store.size; },
        clear: () => store.clear(),
        getItem: (key: string) => store.get(key) ?? null,
        key: (index: number) => [...store.keys()][index] ?? null,
        removeItem: (key: string) => void store.delete(key),
        setItem: (key: string, value: string) => void store.set(key, value),
    };
}
const { buildNodeGenerationContext } = await import("@/components/canvas/canvas-node-generation");

test("智能成片：角色三视图提示词包含主角/对手与主题", () => {
    const [hero, rival] = buildTurnaroundPrompts("雨夜天台双侠对决");
    assert.match(hero, /主角/);
    assert.match(hero, /雨夜天台双侠对决/);
    assert.match(rival, /对手/);
    assert.match(rival, /雨夜天台双侠对决/);
});

test("智能成片：分镜提示词支持 3/4/6/8 段且包含站位声明与时间轴", () => {
    for (const count of [3, 4, 6, 8]) {
        const prompts = buildSegmentPrompts("赛博机甲街头追逐", count);
        assert.equal(prompts.length, count);
        prompts.forEach((prompt) => {
            assert.ok(prompt.includes("【站位声明】"));
            assert.ok(prompt.includes("【时间轴分镜】"));
            assert.ok(prompt.includes("【声音设计】"));
        });
    }
});

test("智能成片：按题材自动分流（6 大题材）并支持手动指定", () => {
    assert.equal(detectFilmGenre("雨夜霓虹老街，白衣侦探与黑衣线人秘密接头"), "suspense");
    assert.equal(detectFilmGenre("竹林白衣剑客对决黑衣刺客"), "action");
    assert.equal(detectFilmGenre("冬日海边咖啡馆重逢"), "drama");
    assert.equal(detectFilmGenre("深宫烛火，年轻宰相与王爷对弈密旨"), "ancient");
    assert.equal(detectFilmGenre("太空空间站警报响起，两名宇航员争抢跃迁钥匙"), "scifi");
    assert.equal(detectFilmGenre("总裁办公室退婚反转打脸"), "twist");
    assert.equal(detectFilmGenre("随便写一句", "scifi"), "scifi");
    const suspenseShots = buildSegmentShots("雨夜霓虹老街，白衣侦探与黑衣线人秘密接头", 3);
    assert.equal(suspenseShots.length, 3);
    assert.ok(!suspenseShots[1].prompt.includes("对撞"));
    assert.match(suspenseShots[1].prompt, /过肩/);
    assert.match(buildFilmNarration("雨夜霓虹老街，白衣侦探与黑衣线人秘密接头"), /东西带来了吗/);
    assert.match(buildFilmNarration("深宫棋局密旨"), /这盘棋/);
    assert.match(buildFilmNarration("星际飞船跃迁"), /跃迁坐标/);
    assert.match(buildFilmNarration("总裁退婚反转"), /该离开的人是谁/);
    assert.equal(genreBgmKeyword("suspense"), "悬疑");
    assert.equal(genreBgmKeyword("ancient"), "古风");
    assert.equal(genreBgmKeyword("scifi"), "科幻");
    assert.equal(genreBgmKeyword("twist"), "反转");
    assert.equal(genreBgmKeyword("action"), "动作");
    assert.equal(genreBgmKeyword("drama"), "治愈");
});

test("智能成片：七段式组装与配置节点引用两张三视图（+ 可选尾帧），参考图不被清空", () => {
    const hero: CanvasNodeData = {
        id: "hero-1",
        type: CanvasNodeType.Image,
        title: "主角·三视图",
        position: { x: 0, y: 0 },
        width: 300,
        height: 200,
        metadata: { content: "data:image/png;base64,AAA", mimeType: "image/png" },
    };
    const rival: CanvasNodeData = {
        id: "rival-1",
        type: CanvasNodeType.Image,
        title: "对手·三视图",
        position: { x: 0, y: 280 },
        width: 300,
        height: 200,
        metadata: { content: "data:image/png;base64,BBB", mimeType: "image/png" },
    };
    const shot = buildSegmentShots("雨夜霓虹老街秘密接头", 3)[0];
    const composer = assembleCinemaPrompt({
        shotPrompt: shot.prompt,
        scene: "雨夜霓虹老街秘密接头",
        genre: "suspense",
        ratio: "16:9",
        segmentIndex: 0,
        totalSegments: 3,
        heroNodeId: hero.id,
        rivalNodeId: rival.id,
    });
    assert.match(composer, /严格 16:9 横屏画幅/);
    assert.match(composer, /参考图分工/);
    assert.match(composer, /限制与禁止/);
    const cfg: CanvasNodeData = {
        id: "cfg-1",
        type: CanvasNodeType.Config,
        title: shot.title,
        position: { x: 400, y: 0 },
        width: 340,
        height: 240,
        metadata: { generationMode: "video", videoMode: "reference", composerContent: composer, prompt: composer },
    };
    const connections: CanvasConnection[] = [
        { id: "c1", fromNodeId: hero.id, toNodeId: cfg.id },
        { id: "c2", fromNodeId: rival.id, toNodeId: cfg.id },
    ];
    const ctx = buildNodeGenerationContext(cfg.id, [hero, rival, cfg], connections, composer);
    assert.equal(ctx.referenceImages.length, 2);
    assert.ok(!ctx.prompt.includes("@[node:"));
});

test("智能成片：电影导演规划 JSON 解析与角色设定注入", () => {
    const prompt = buildDirectorPlanPrompt("雨夜咖啡馆重逢", 3);
    assert.match(prompt, /共 3 段连续电影镜头/);
    const raw = "```json\n" + JSON.stringify({
        title: "雨夜重逢",
        style: "35mm胶片冷暖对比、窗外雨滴虚化",
        hero: "28岁女性，米白风衣，短发",
        rival: "30岁男性，深灰大衣，戴细框眼镜",
        shots: [
            { title: "镜1·雨夜远景", prompt: "【室外远景缓推】隔着挂满雨滴的咖啡馆落地窗，暖黄灯光映出窗边等待的米白风衣女子，远处街道霓虹闪烁。" },
            { title: "镜2·门铃过肩", prompt: "【过肩中近景】风铃轻响，深灰大衣男子推门收伞，两人视线在暖光中交汇，女子微微一怔。" },
            { title: "镜3·特写收束", prompt: "【极近特写→缓拉】两杯冒热气的黑咖啡并排放在木桌上，窗外雨势渐小，镜头缓慢后拉定格。" },
        ],
    }) + "\n```";
    const plan = parseDirectorPlan(raw, 3);
    assert.ok(plan);
    assert.equal(plan.shots.length, 3);
    const [heroPrompt, rivalPrompt] = buildTurnaroundPromptsFromPlan("雨夜咖啡馆重逢", plan);
    assert.match(heroPrompt, /米白风衣/);
    assert.match(rivalPrompt, /深灰大衣/);
});

test("智能成片：按视频内容与时长智能打分选曲（拒绝画风不搭曲目）", () => {
    const palaceProfile = buildVideoBgmProfile({
        premise: "雪夜紫禁城偏殿，红衣女谋士与玄袍权臣在烛火棋局前暗战密旨",
        genre: "ancient",
        totalDurationSec: 30,
    });
    assert.equal(palaceProfile.label, "古风权谋沉郁");
    const pickedPalace = pickBestBgmTrack(
        [
            { id: "1", title: "Chinese Dragon Dance Festival", durationMs: 120_000, proxyUrl: "/p/1", tags: ["happy", "dance"] },
            { id: "2", title: "Melancholic Guzheng & Bamboo Flute Underscore", durationMs: 95_000, proxyUrl: "/p/2", tags: ["chinese", "cinematic", "instrumental"] },
            { id: "3", title: "Short Bell SFX", durationMs: 6_000, proxyUrl: "/p/3", tags: ["chinese"] },
        ],
        palaceProfile,
    );
    assert.equal(pickedPalace?.id, "2");

    const parsedAi = parseVideoBgmDirectorPlan('```json\n{"label":"暗巷悬疑大提琴","query":"dark cello suspense","prefer":["cello","dark"],"avoid":["happy","dance"]}\n```');
    assert.ok(parsedAi);
    assert.equal(parsedAi.query, "dark cello suspense");
    assert.equal(parsedAi.label, "暗巷悬疑大提琴");
});

test("智能成片：支持任意段数（如 12 段）、5s 紧凑双拍与 3 位以上多角色锁脸", () => {
    const shots12 = buildSegmentShots("雨夜老街三人密谋", 12, "suspense", 5);
    assert.equal(shots12.length, 12);
    assert.match(shots12[0].prompt, /0-2秒：/);
    assert.match(shots12[0].prompt, /2-5秒：/);
    assert.ok(!shots12[0].prompt.includes("6-10秒："));

    const assembled = assembleCinemaPrompt({
        shotPrompt: shots12[0].prompt,
        scene: "雨夜老街三人密谋",
        genre: "suspense",
        ratio: "16:9",
        segmentIndex: 0,
        totalSegments: 12,
        shotSeconds: 5,
        characterRefs: [
            { name: "主角", nodeId: "c1" },
            { name: "线人", nodeId: "c2" },
            { name: "幕后人", nodeId: "c3" },
        ],
    });
    assert.match(assembled, /5秒电影片段/);
    assert.match(assembled, /60 秒电影短片/);
    assert.ok(assembled.includes("@[node:c1]"));
    assert.ok(assembled.includes("@[node:c2]"));
    assert.ok(assembled.includes("@[node:c3]"));
});

test("智能成片：Muse 15 秒走一镜到底写法，不带秒级时间点并明写「恰好 15 秒」", () => {
    // 实测：Muse 只在提示词明写「恰好 15 秒（15 seconds）…一镜到底…不要生成 10 秒版本」且无分拍时间点时出 15 秒；
    // 带 0-3秒/3-6秒/6-10秒 分拍或「N 秒电影片段」「N 秒短片」会退回 10 秒。
    const shots = buildSegmentShots("雨夜老街三人密谋", 2, "suspense", 15);
    assert.equal(shots.length, 2);
    assert.match(shots[0].prompt, /一镜到底·15秒连续长镜头/);
    assert.ok(!/^\d+-\d+秒：/m.test(shots[0].prompt));
    assert.ok(!shots[0].prompt.includes("【时间轴分镜】"));

    const assembled = assembleCinemaPrompt({
        shotPrompt: shots[0].prompt,
        scene: "雨夜老街三人密谋",
        genre: "suspense",
        ratio: "16:9",
        segmentIndex: 0,
        totalSegments: 2,
        shotSeconds: 15,
        characterRefs: [{ name: "主角", nodeId: "c1" }],
    });
    assert.match(assembled, /请生成一个恰好 15 秒（15 seconds）的一镜到底视频，不要生成 10 秒版本/);
    assert.ok(!assembled.includes("秒电影片段"));
    assert.ok(!assembled.includes("秒电影短片"));
    assert.ok(!/^\d+-\d+秒：/m.test(assembled));
    assert.ok(assembled.includes("@[node:c1]"));

    const plan = buildDirectorPlanPrompt("雨夜老街秘密接头", 3, "suspense", 15);
    assert.ok(plan.includes("一镜到底"));
    assert.ok(plan.includes("起势：..."));
    assert.ok(!plan.includes("0-3秒：..."));

    const custom = buildSegmentShots("宋朝时期男主和女儿出去买菜顺便看戏", 2, "auto", 15, ["男主", "女儿"]);
    assert.ok(!/^\d+-\d+秒：/m.test(custom[0].prompt));
    assert.match(custom[0].prompt, /一镜到底·15秒连续长镜头/);
});

test("智能成片：画风锁、角色外貌定制与主场景参考图锁定", () => {
    const charPrompt = buildCharacterTurnaroundPrompt(
        "雨夜古城追凶",
        "苏晚",
        0,
        "suspense",
        "银发红瞳，穿暗紫短羽织，腰佩折扇",
        "anime2d",
    );
    assert.match(charPrompt, /日漫2D电影/);
    assert.match(charPrompt, /银发红瞳/);

    const scenePrompt = buildSceneConceptPrompt("水墨竹林古刹", "ancient", "ink", "16:9");
    assert.match(scenePrompt, /水墨/);
    assert.match(scenePrompt, /空镜/);
    assert.match(scenePrompt, /16:9/);

    const assembled = assembleCinemaPrompt({
        shotPrompt: "【中景缓推】两人隔案对视。",
        scene: "水墨竹林古刹",
        genre: "ancient",
        visualStyle: "anime3d",
        ratio: "16:9",
        segmentIndex: 0,
        totalSegments: 4,
        shotSeconds: 5,
        characterRefs: [{ name: "苏晚", nodeId: "c1" }],
        sceneRefNodeId: "scene-1",
    });
    assert.match(assembled, /国漫3D电影/);
    assert.ok(assembled.includes("@[node:scene-1]"));
});

test("智能成片：自定义剧情（如宋朝父女买菜看戏）严禁硬套咖啡馆/深宫下棋，按真实剧情与角色名拆镜", () => {
    assert.equal(detectFilmGenre("宋朝时期男主和女儿出去买菜顺便看戏"), "ancient");
    const shots = buildSegmentShots("宋朝时期男主和女儿出去买菜顺便看戏", 2, "auto", 6, ["男主", "女儿"]);
    assert.equal(shots.length, 2);
    assert.match(shots[0].prompt, /男主/);
    assert.match(shots[0].prompt, /女儿/);
    assert.match(shots[0].prompt, /买菜/);
    assert.match(shots[1].prompt, /看戏/);
    assert.match(shots[0].prompt, /0-3秒：/);
    assert.match(shots[0].prompt, /3-6秒：/);
    assert.ok(!shots[0].prompt.includes("6-10秒："));
    assert.ok(!shots[0].prompt.includes("咖啡"));
    assert.ok(!shots[0].prompt.includes("棋子"));
});

test("智能成片：随机灵感一键成片配置完整且避免连续重复", () => {
    const first = pickRandomFilmPreset();
    assert.ok(first.title.length >= 2);
    assert.ok(first.premise.length >= 15);
    assert.ok(first.characters.length >= 2);
    const second = pickRandomFilmPreset(first.premise);
    assert.notEqual(second.premise, first.premise);
});

test("多 Muse 账号并发调度：按就绪账号数自动扩缩容并严格控制并发上限", async () => {
    assert.equal(resolvePoolConcurrency(1, "muse-video"), 1);
    assert.equal(resolvePoolConcurrency(4, "muse-video"), 4);
    assert.equal(resolvePoolConcurrency(12, "muse-image"), 8);
    assert.equal(resolvePoolConcurrency(4, "doubao-video"), 2);

    let active = 0;
    let maxActive = 0;
    const seen: number[] = [];
    await runWithConcurrency([1, 2, 3, 4, 5, 6], 3, async (item) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 15));
        seen.push(item);
        active -= 1;
    });
    assert.equal(seen.length, 6);
    assert.ok(maxActive >= 2 && maxActive <= 3);
});

test("导演分镜看板：自动补齐差异化景别/角度/运镜并生成单帧电影首帧提示词", () => {
    const raw = buildSegmentShots("雨夜天台加密盒交接", 3, "suspense", 6, ["女特工", "线人"]);
    const enriched = enrichDirectorShots(raw);
    assert.equal(enriched[0].beatRole, "开场钩子");
    assert.equal(enriched[2].beatRole, "余韵留白");
    assert.notEqual(enriched[0].shotScale, enriched[1].shotScale);

    const kf3d = buildStoryKeyframePrompt({
        shot: enriched[0],
        index: 0,
        total: 3,
        premise: "雨夜天台加密盒交接",
        genreChoice: "suspense",
        visualStyle: "anime3d",
        ratio: "16:9",
        characterNames: ["女特工", "线人"],
    });
    assert.match(kf3d, /单帧电影分镜剧照/);
    assert.match(kf3d, /严禁平视正面大特写/);
});
test("商品视频使用本镜首帧，新旧商品配置均携带图片，删除连线不会误选其他图片", () => {
    const frame: CanvasNodeData = {id:"kf", type:CanvasNodeType.Image, title:"首帧", position:{x:0,y:0}, width:100,height:100,metadata:{content:"data:image/png;base64,AAA",mimeType:"image/png"}};
    const motion = "以输入首帧直接起拍";
    for (const prompt of [motion, "首帧：@[node:kf]\n"+motion]) {
        const cfg: CanvasNodeData = {...frame,id:"cfg",type:CanvasNodeType.Config,metadata:{videoMode:"frames",composerContent:prompt}};
        const ctx = buildNodeGenerationContext(cfg.id,[frame,cfg],[{id:"e",fromNodeId:frame.id,toNodeId:cfg.id}],prompt);
        assert.deepEqual(ctx.referenceImages.map(i=>i.id),["kf"]);
        assert.ok(!ctx.prompt.includes("@[node:"));
        assert.equal(buildNodeGenerationContext(cfg.id,[frame,cfg],[],prompt).referenceImages.length,0);
    }
});
