import { spawn } from "node:child_process";
import { createReadStream, existsSync } from "node:fs";
import { appendFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Plugin } from "vite";

/**
 * 画布 → Guanmo Studio 的本地渲染桥。
 *
 * 画布的图片存在浏览器 IndexedDB 里，地址是 blob:，服务端拿不到，
 * 所以由前端把选中的画面压成 dataURL 一起 POST 过来；这里落盘成
 * examples/canvas-<id>/assets/frame-NN.jpg，写 config.json，再调
 * `node scripts/update.mjs <config.json> --final --out <mp4>` 渲染。
 *
 * 渲染很慢（1080p60 约 0.4 秒/帧，15 秒片子 5~6 分钟），所以是
 * 提交即返回的任务制：/guanmo/render → { id }，之后轮询
 * /guanmo/status 拿帧数，完成后 /guanmo/file 取 mp4。
 */

const STUDIO_DIR = process.env.CANVAS_GUANMO_DIR || "D:/CodexOutputs/guanmo-studio";
const MAX_IMAGES = 12;
const KEEP_PROJECTS = 8;

type JobState = "rendering" | "done" | "error";

type Job = {
    id: string;
    state: JobState;
    frames: number;
    total: number;
    file: string;
    error: string;
    startedAt: number;
};

const jobs = new Map<string, Job>();

/** 封面任务：只截一帧，渲完就放在内存里等前端来取。 */
const posters = new Map<string, string>();
const POSTER_LAYOUTS = ["tilt", "rail", "duotone", "stamp"] as const;
const posterDir = (id: string) => path.join(STUDIO_DIR, "examples", `poster-${id}`);
const captionDir = (id: string) => path.join(STUDIO_DIR, "examples", `caption-${id}`);
const CAPTION_STYLES = ["paper", "cinema"] as const;
const MAX_SCRIPT = 3000;

/** 图文卡组：一次出一组 PNG，渲完记下目录等前端按名字来取。 */
const cardsets = new Map<string, string>();
const MAX_CARDS = 9;

function studioReady() {
    return existsSync(path.join(STUDIO_DIR, "scripts", "update.mjs")) && existsSync(path.join(STUDIO_DIR, "node_modules"));
}

const projectDir = (id: string) => path.join(STUDIO_DIR, "examples", `canvas-${id}`);

async function readJson<T>(req: import("node:http").IncomingMessage): Promise<T> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const text = Buffer.concat(chunks).toString("utf8");
    if (!text) throw new Error("没有收到数据");
    return JSON.parse(text) as T;
}

function dataUrlToBuffer(value: string) {
    const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/i.exec(value || "");
    if (!match) return null;
    const kind = match[1].toLowerCase();
    const ext = kind.includes("png") ? "png" : kind.includes("webp") ? "webp" : "jpg";
    return { buffer: Buffer.from(match[2], "base64"), ext };
}

/** 画布里的音频节点是 wav（本地合成），但也留出 mp3/m4a 的口子。 */
function audioDataUrlToBuffer(value: string) {
    const match = /^data:audio\/([a-z0-9.+-]+);base64,(.+)$/i.exec(value || "");
    if (!match) return null;
    const kind = match[1].toLowerCase();
    const ext = kind.includes("wav")
        ? "wav"
        : kind.includes("mpeg") || kind.includes("mp3")
          ? "mp3"
          : kind.includes("m4a") || kind.includes("mp4")
            ? "m4a"
            : kind.includes("ogg")
              ? "ogg"
              : kind.includes("flac")
                ? "flac"
                : kind.includes("aac")
                  ? "aac"
                  : "wav";
    return { buffer: Buffer.from(match[2], "base64"), ext };
}

type CardSpec = { title?: string; sub?: string; image: string };

type ImageCard = { id: string; title: string; sub: string; tag: string; image: string; fit: "cover" };

const HERO_TEXT_CARD = {
    id: "hero",
    title: "画布",
    sub: "Canvas",
    tag: "CORE",
    color: "#748696",
    face: { palette: "sand", layout: "minimal", back: "type", material: "matte", light: 40, kicker: "灵境画布", summary: "所有画面从这里来", nameEn: "" },
};

/** 生成一份能直接渲染的 Guanmo 配置：六张正对镜头的牌 + 一张主角牌。 */
function buildConfig(cards: CardSpec[], assets: string[]) {
    const imageCards: ImageCard[] = cards.slice(0, MAX_IMAGES).map((card, index) => ({
        id: `item-${index + 1}`,
        title: (card.title || `画面 ${index + 1}`).slice(0, 6),
        sub: card.sub || `Frame ${String(index + 1).padStart(2, "0")}`,
        tag: "FRAME",
        image: `assets/${assets[index]}`,
        fit: "cover",
    }));

    // 牌流 7 张起：够 7 张就拿第 7 张当主角牌，否则补一张文字牌。
    const heroFromImage = imageCards.length >= 7;
    const allCards = heroFromImage ? imageCards : [...imageCards, HERO_TEXT_CARD];
    const featured = imageCards.slice(0, 6).map((card) => card.id);
    const hero = heroFromImage ? imageCards[6].id : HERO_TEXT_CARD.id;

    return {
        brand: { wordmark: "灵境画布", tagline: "画布直出 15 秒", font: "sans", paper: "#2f2c2a", ink: "#EEE7DA", back: "#242322" },
        theme: { accent: "#c4553f", stage: "warm", cardLook: "original" },
        background: { particles: false },
        audio: { music: { enabled: true, volume: 0.9 }, sfx: { enabled: true, volume: 1 } },
        hook: {
            kicker: "灵境画布 · 15 秒片",
            title: ["画面选好", "直接出片"],
            sub: `${imageCards.length} 张画面，一支能发的片`,
        },
        count: { big: `${imageCards.length} 张画面 · 15 秒`, sub: "按画布从左到右的顺序排成牌面" },
        featured,
        hero,
        cards: allCards,
        kit: {
            head: "从画布到成片",
            path: "canvas → guanmo",
            under: ["选中的画面", "自动排成牌面"],
            tiles: {
                title: "一支片要多久",
                items: [
                    { big: "15s", small: "成片", label: "成片" },
                    { big: "1080", small: "分辨率", label: "分辨率" },
                    { big: "6m", small: "渲染", label: "渲染" },
                ],
            },
            rows: [
                { title: "自动做的", kind: "chips", items: ["排牌面", "配乐", "音效"] },
                { title: "你只管", kind: "chips", items: ["选画面", "点按钮"] },
                { title: "产物", kind: "mono", items: ["film.mp4", "still.png", "audio.wav"] },
            ],
            typing: { title: "想改文案", sub: "改配置再跑", text: "config.json" },
        },
        payoff: "直接可发",
        end: { title: "灵境画布", sub: "画面选好，15 秒成片", url: "maluom13/infinite-canvas-studio" },
    };
}

/** 只留最近几套，别让 examples 一直长胖（名字带时间戳，按字典序就是按时间）。 */
async function pruneProjects(keepId: string) {
    try {
        const root = path.join(STUDIO_DIR, "examples");
        const names = (await readdir(root)).filter(
            (name) => name.startsWith("canvas-") || name.startsWith("poster-") || name.startsWith("caption-") || name.startsWith("cardset-"),
        );
        if (names.length <= KEEP_PROJECTS) return;
        const stale = names
            .filter(
                (name) =>
                    name !== `canvas-${keepId}` &&
                    name !== `poster-${keepId}` &&
                    name !== `caption-${keepId}` &&
                    name !== `cardset-${keepId}`,
            )
            .sort()
            .slice(0, names.length - KEEP_PROJECTS);
        await Promise.all(stale.map((name) => rm(path.join(root, name), { recursive: true, force: true })));
    } catch {
        /* 清理失败不影响这次出片 */
    }
}

/** 跑一个短任务（封面只截一帧，几秒），等它结束再返回。 */
function runOnce(script: string, args: string[], timeoutMs = 120000) {
    return new Promise<{ code: number; output: string }>((resolve) => {
        const child = spawn(process.execPath, [path.join(STUDIO_DIR, "scripts", script), ...args], {
            cwd: STUDIO_DIR,
            env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        });
        let output = "";
        const collect = (chunk: Buffer) => {
            output += chunk.toString("utf8");
            if (output.length > 20000) output = output.slice(-20000);
        };
        child.stdout.on("data", collect);
        child.stderr.on("data", collect);
        const timer = setTimeout(() => {
            try {
                child.kill();
            } catch {
                /* ignore */
            }
        }, timeoutMs);
        child.on("close", (code) => {
            clearTimeout(timer);
            resolve({ code: code ?? 1, output });
        });
        child.on("error", (error) => {
            clearTimeout(timer);
            resolve({ code: 1, output: error.message });
        });
    });
}

type RenderChild = import("node:child_process").ChildProcessWithoutNullStreams;

/** 两种渲染任务（牌面片 / 字幕片）都从 stdout 的「渲染 N/M 帧」里报进度。 */
function watchJob(job: Job, child: RenderChild, outPath: string, logPath: string) {
    let buffer = "";
    const consume = (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        void appendFile(logPath, text).catch(() => undefined);
        buffer += text;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";
        for (const line of lines) {
            const progress = /渲染\s+(\d+)\/(\d+)\s*帧/.exec(line);
            if (progress) {
                job.frames = Number(progress[1]);
                job.total = Number(progress[2]);
            }
            if (/成片已导出/.test(line)) job.frames = job.total || job.frames;
            if (/(Error|error:|Failed|failed)/.test(line) && !job.error) job.error = line.trim().slice(0, 300);
        }
    };
    child.stdout.on("data", consume);
    child.stderr.on("data", consume);

    child.on("close", (code) => {
        if (code === 0 && existsSync(outPath)) {
            job.state = "done";
            job.file = outPath;
            job.frames = job.total || job.frames;
            job.error = "";
        } else {
            job.state = "error";
            job.error = job.error || `渲染进程退出（代码 ${code}），日志见 ${logPath}`;
        }
    });
    child.on("error", (error) => {
        job.state = "error";
        job.error = error.message;
    });
}

function startRender(id: string) {
    const dir = projectDir(id);
    const outPath = path.join(dir, "film.mp4");
    const logPath = path.join(dir, "render.log");
    const job = jobs.get(id)!;
    const child = spawn(process.execPath, [path.join(STUDIO_DIR, "scripts", "update.mjs"), path.join(dir, "config.json"), "--final", "--out", outPath], {
        cwd: STUDIO_DIR,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    watchJob(job, child, outPath, logPath);
}

/** 字幕片：稿子与音频已经落盘成 spec.json，句子时间由 caption.mjs 从音频里算。 */
function startCaption(id: string) {
    const dir = captionDir(id);
    const outPath = path.join(STUDIO_DIR, "renders", `caption-${id}.mp4`);
    const logPath = path.join(dir, "render.log");
    const job = jobs.get(id)!;
    const child = spawn(process.execPath, [path.join(STUDIO_DIR, "scripts", "caption.mjs"), path.join(dir, "spec.json"), "--out", outPath, "--fps", "30"], {
        cwd: STUDIO_DIR,
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
    });
    watchJob(job, child, outPath, logPath);
}

export function guanmoBridge(): Plugin {
    return {
        name: "local-guanmo-bridge",
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const url = new URL(req.url || "", "http://127.0.0.1");
                if (!url.pathname.startsWith("/guanmo/")) return next();

                const sendJson = (status: number, body: unknown) => {
                    res.statusCode = status;
                    res.setHeader("Content-Type", "application/json; charset=utf-8");
                    res.setHeader("Cache-Control", "no-store");
                    res.end(JSON.stringify(body));
                };

                // 这套接口会把画布图片写成文件、还会起 Chromium，只给本机用。
                const host = String(req.headers.host || "");
                if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return sendJson(403, { error: { message: "仅允许本机访问" } });

                if (url.pathname === "/guanmo/health") return sendJson(200, { ready: studioReady(), studio: STUDIO_DIR });

                if (url.pathname === "/guanmo/file") {
                    const job = jobs.get(url.searchParams.get("id") || "");
                    if (!job || job.state !== "done" || !existsSync(job.file)) return sendJson(404, { error: { message: "成片还没好" } });
                    res.setHeader("Content-Type", "video/mp4");
                    res.setHeader("Cache-Control", "no-store");
                    createReadStream(job.file).pipe(res);
                    return;
                }

                if (url.pathname === "/guanmo/poster-file") {
                    const dir = posters.get(url.searchParams.get("id") || "");
                    const name = url.searchParams.get("name") || "";
                    if (!dir || !(POSTER_LAYOUTS as readonly string[]).includes(name)) return sendJson(404, { error: { message: "封面不存在" } });
                    const file = path.join(dir, `${name}.png`);
                    if (!existsSync(file)) return sendJson(404, { error: { message: "封面还没好" } });
                    res.setHeader("Content-Type", "image/png");
                    res.setHeader("Cache-Control", "no-store");
                    createReadStream(file).pipe(res);
                    return;
                }

                if (url.pathname === "/guanmo/cardset-file") {
                    const dir = cardsets.get(url.searchParams.get("id") || "");
                    const name = url.searchParams.get("name") || "";
                    if (!dir || !/^card-\d+\.png$/.test(name)) return sendJson(404, { error: { message: "卡片不存在" } });
                    const file = path.join(dir, name);
                    if (!existsSync(file)) return sendJson(404, { error: { message: "卡片还没好" } });
                    res.setHeader("Content-Type", "image/png");
                    res.setHeader("Cache-Control", "no-store");
                    createReadStream(file).pipe(res);
                    return;
                }

                if (req.method !== "POST") return sendJson(405, { error: { message: "method not allowed" } });

                if (url.pathname === "/guanmo/status") {
                    void (async () => {
                        try {
                            const body = await readJson<{ id?: string }>(req);
                            const job = jobs.get(String(body.id || ""));
                            if (!job) return sendJson(404, { error: { message: "任务不存在" } });
                            return sendJson(200, { state: job.state, frames: job.frames, total: job.total, error: job.error });
                        } catch (error) {
                            return sendJson(400, { error: { message: error instanceof Error ? error.message : "参数错误" } });
                        }
                    })();
                    return;
                }

                if (url.pathname === "/guanmo/poster") {
                    // 封面只截一帧，几秒就好，直接同步等结果，不用任务制。
                    void (async () => {
                        try {
                            if (!studioReady()) return sendJson(503, { error: { message: `没有找到 Guanmo Studio（${STUDIO_DIR}）` } });
                            const body = await readJson<{ image?: string; title?: string; subtitle?: string; kicker?: string; badge?: string }>(req);
                            const decoded = dataUrlToBuffer(String(body.image || ""));
                            if (!decoded) return sendJson(400, { error: { message: "没有收到封面用的图片" } });

                            const id = Date.now().toString(36);
                            const dir = posterDir(id);
                            await mkdir(path.join(dir, "assets"), { recursive: true });
                            const image = `cover.${decoded.ext}`;
                            await writeFile(path.join(dir, "assets", image), decoded.buffer);
                            await writeFile(
                                path.join(dir, "spec.json"),
                                JSON.stringify(
                                    {
                                        image: `assets/${image}`,
                                        title: String(body.title || "").slice(0, 40),
                                        subtitle: String(body.subtitle || "").slice(0, 60),
                                        kicker: String(body.kicker || "灵境画布").slice(0, 20),
                                        badge: String(body.badge || "15s").slice(0, 8),
                                        width: 1080,
                                        height: 1440,
                                        outDir: ".",
                                        layouts: POSTER_LAYOUTS,
                                    },
                                    null,
                                    2,
                                ),
                                "utf8",
                            );

                            const run = await runOnce("poster.mjs", [path.join(dir, "spec.json")]);
                            if (run.code !== 0) throw new Error(run.output.trim().split(/\r?\n/).filter(Boolean).pop() || "封面渲染失败");
                            const files = (POSTER_LAYOUTS as readonly string[]).filter((layout) => existsSync(path.join(dir, `${layout}.png`)));
                            if (!files.length) throw new Error("封面没有生成");
                            posters.set(id, dir);
                            void pruneProjects(id);
                            return sendJson(200, { id, files });
                        } catch (error) {
                            return sendJson(500, { error: { message: error instanceof Error ? error.message : "出封面失败" } });
                        }
                    })();
                    return;
                }

                if (url.pathname === "/guanmo/cardset") {
                    // 图文卡组：一组图 + 每张一句标题 → 同版式的 3:4 卡（封面/内容/收尾自动分角色）。
                    // 静态截图，9 张十来秒，同步等结果。
                    void (async () => {
                        try {
                            if (!studioReady()) return sendJson(503, { error: { message: `没有找到 Guanmo Studio（${STUDIO_DIR}）` } });
                            const body = await readJson<{ kicker?: string; brand?: string; cards?: Array<{ title?: string; body?: string; image?: string }> }>(req);
                            const cards = (body.cards || []).filter((card) => card && (card.title || card.image)).slice(0, MAX_CARDS);
                            if (cards.length < 2) return sendJson(400, { error: { message: "至少选 2 张图：第一张当封面，最后一张当收尾。" } });

                            const id = Date.now().toString(36);
                            const dir = path.join(STUDIO_DIR, "examples", `cardset-${id}`);
                            await mkdir(path.join(dir, "assets"), { recursive: true });
                            const specCards: Array<{ title: string; body: string; image?: string }> = [];
                            for (const [index, card] of cards.entries()) {
                                const entry: { title: string; body: string; image?: string } = {
                                    title: String(card.title || "").slice(0, 40),
                                    body: String(card.body || "").slice(0, 200),
                                };
                                if (card.image) {
                                    const decoded = dataUrlToBuffer(card.image);
                                    if (!decoded) throw new Error(`第 ${index + 1} 张图格式不认识`);
                                    const name = `card-${String(index + 1).padStart(2, "0")}.${decoded.ext}`;
                                    await writeFile(path.join(dir, "assets", name), decoded.buffer);
                                    entry.image = `assets/${name}`;
                                }
                                specCards.push(entry);
                            }
                            await writeFile(
                                path.join(dir, "spec.json"),
                                JSON.stringify(
                                    {
                                        kicker: String(body.kicker || "灵境画布").slice(0, 24),
                                        brand: "灵境画布",
                                        width: 1080,
                                        height: 1440,
                                        outDir: ".",
                                        end: true,
                                        cards: specCards,
                                    },
                                    null,
                                    2,
                                ),
                                "utf8",
                            );

                            const run = await runOnce("cardset.mjs", [path.join(dir, "spec.json")]);
                            if (run.code !== 0) throw new Error(run.output.trim().split(/\r?\n/).filter(Boolean).pop() || "卡组渲染失败");
                            const files = (await readdir(dir))
                                .filter((name) => /^card-\d+\.png$/.test(name))
                                .sort();
                            if (!files.length) throw new Error("没有生成卡片");
                            cardsets.set(id, dir);
                            void pruneProjects(id);
                            return sendJson(200, { id, files });
                        } catch (error) {
                            return sendJson(500, { error: { message: error instanceof Error ? error.message : "出图文失败" } });
                        }
                    })();
                    return;
                }

                if (url.pathname === "/guanmo/caption") {
                    // 字幕片：稿子 + 已经配好的音频 → 竖版逐句出字。时间从音频里算，所以要拿到整段音频。
                    void (async () => {
                        try {
                            if (!studioReady()) return sendJson(503, { error: { message: `没有找到 Guanmo Studio（${STUDIO_DIR}）` } });
                            if ([...jobs.values()].some((item) => item.state === "rendering")) return sendJson(409, { error: { message: "上一支还在渲染，等它出来再点。" } });

                            const body = await readJson<{ audio?: string; text?: string; style?: string; kicker?: string; timings?: Array<{ text?: string; start?: number; end?: number }> }>(req);
                            const timings = Array.isArray(body.timings)
                                ? body.timings
                                      .map((item) => ({ text: String(item.text || "").trim(), start: Number(item.start), end: Number(item.end) }))
                                      .filter((item) => item.text && Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
                                : [];
                            const text = (String(body.text || "").trim() || timings.map((item) => item.text).join("\n")).trim();
                            if (!text) return sendJson(400, { error: { message: "先给一段稿子：字幕是照着稿子出的。" } });
                            if (text.length > MAX_SCRIPT) return sendJson(400, { error: { message: `稿子太长了（${text.length} 字），先控制在 ${MAX_SCRIPT} 字以内。` } });
                            const decoded = audioDataUrlToBuffer(String(body.audio || ""));
                            if (!decoded) return sendJson(400, { error: { message: "没有收到配音音频，先给这段稿子配一条音。" } });
                            if (decoded.buffer.length > 48 * 1024 * 1024) return sendJson(413, { error: { message: "音频太大了（超过 48MB），先截短一点。" } });

                            const style = (CAPTION_STYLES as readonly string[]).includes(String(body.style)) ? String(body.style) : "paper";
                            const id = Date.now().toString(36);
                            const dir = captionDir(id);
                            await mkdir(dir, { recursive: true });
                            const audioName = `source.${decoded.ext}`;
                            await writeFile(path.join(dir, audioName), decoded.buffer);
                            await writeFile(
                                path.join(dir, "spec.json"),
                                JSON.stringify(
                                    {
                                        title: "口播字幕片",
                                        text,
                                        audio: audioName,
                                        style,
                                        kicker: String(body.kicker || "灵境画布 · 口播").slice(0, 24),
                                        brand: "灵境画布",
                                        width: 1080,
                                        height: 1920,
                                        fps: 30,
                                        tail: 0.6,
                                        ...(timings.length ? { timings } : {}),
                                    },
                                    null,
                                    2,
                                ),
                                "utf8",
                            );

                            jobs.set(id, { id, state: "rendering", frames: 0, total: 0, file: "", error: "", startedAt: Date.now() });
                            startCaption(id);
                            void pruneProjects(id);
                            return sendJson(200, { id, chars: text.length, style });
                        } catch (error) {
                            return sendJson(500, { error: { message: error instanceof Error ? error.message : "字幕片没能启动" } });
                        }
                    })();
                    return;
                }

                if (url.pathname !== "/guanmo/render") return sendJson(404, { error: { message: `未知接口 ${url.pathname}` } });

                void (async () => {
                    try {
                        if (!studioReady()) return sendJson(503, { error: { message: `没有找到 Guanmo Studio（${STUDIO_DIR}），装好之后再点。` } });
                        if ([...jobs.values()].some((item) => item.state === "rendering")) return sendJson(409, { error: { message: "上一支还在渲染，等它出来再点。" } });

                        const body = await readJson<{ cards?: CardSpec[] }>(req);
                        const cards = (body.cards || []).filter((card) => card && card.image).slice(0, MAX_IMAGES);
                        if (cards.length < 6) return sendJson(400, { error: { message: "至少选 6 张图：牌流正好六拍。" } });

                        const id = Date.now().toString(36);
                        const dir = projectDir(id);
                        await mkdir(path.join(dir, "assets"), { recursive: true });

                        const assets: string[] = [];
                        for (const [index, card] of cards.entries()) {
                            const decoded = dataUrlToBuffer(card.image);
                            if (!decoded) throw new Error(`第 ${index + 1} 张图格式不认识`);
                            const name = `frame-${String(index + 1).padStart(2, "0")}.${decoded.ext}`;
                            await writeFile(path.join(dir, "assets", name), decoded.buffer);
                            assets.push(name);
                        }

                        const config = buildConfig(cards, assets);
                        await writeFile(path.join(dir, "config.json"), JSON.stringify(config, null, 2), "utf8");

                        jobs.set(id, { id, state: "rendering", frames: 0, total: 0, file: "", error: "", startedAt: Date.now() });
                        startRender(id);
                        void pruneProjects(id);
                        return sendJson(200, { id, cards: cards.length });
                    } catch (error) {
                        return sendJson(500, { error: { message: error instanceof Error ? error.message : "启动渲染失败" } });
                    }
                })();
            });
        },
    };
}
