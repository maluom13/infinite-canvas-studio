import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

import { dataPath, FFMPEG, PYTHON, tempPath } from "./runtime-paths";

/** 同目录的 Python 脚本，按当前文件位置解析，不依赖程序装在哪。 */
const here = (name: string) => fileURLToPath(new URL(`./${name}`, import.meta.url));

/**
 * 把 Python 的报错翻译成用户能照做的说明。
 *
 * 以前一律回「请检查视频文件及本机 FFmpeg」，但真正的原因常常是
 * 应用商店版 python.exe（退出码 9009）或缺少 scenedetect/opencv——客户按提示查视频永远查不出来。
 */
function explain(error: unknown, kind: "split" | "depth" | "upscale") {
    const raw = error instanceof Error ? error.message : String(error || "");
    const tail = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop() || "";
    if (tail.includes("原视频已达到")) return "原视频已达到目标尺寸，请选择更高分辨率。";
    if (/No module named 'scenedetect'/.test(raw)) return "缺少镜头拆分组件（scenedetect）。请运行程序目录的 install.cmd，或运行 tools\\setup-video.ps1 补齐。";
    if (/No module named 'cv2'/.test(raw)) return "缺少 OpenCV（cv2）。请运行 tools\\setup-video.ps1 补齐视频组件。";
    if (/No module named 'onnxruntime'/.test(raw)) return "缺少 onnxruntime。请运行 tools\\setup-video.ps1 补齐。";
    if (/No module named '(numpy|PIL|imageio)/.test(raw)) return "视频组件不完整。请运行 tools\\setup-video.ps1 重新安装。";
    if (/WinError 2|ENOENT|不是内部或外部命令/.test(raw) && /ffmpeg|ffprobe/i.test(raw)) return "没有找到 FFmpeg。请安装 FFmpeg 后重启画布，或运行 tools\\setup-video.ps1。";
    if (/无法读取视频|视频尺寸|模型|model\.onnx/.test(raw)) return tail.replace(/^RuntimeError:\s*/, "") || "视频或模型文件无法读取。";
    if (/^RuntimeError:/.test(tail)) return tail.replace(/^RuntimeError:\s*/, "");
    if (tail && !/^Traceback/.test(tail) && tail.length < 160) return tail;
    return kind === "split" ? "视频切分失败。请检查视频文件、FFmpeg 和 Python 组件。" : kind === "upscale" ? "超分失败，请检查显卡、磁盘空间和视频文件。" : "深度解析失败，请检查视频文件、模型和 Python 组件。";
}

export function depthBridge(): Plugin {
    return { name: "local-depth-video", configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
            const upscale = /^\/local-depth\/upscale\/(1k|2k|4k)(?:\/(natural|ai))?$/.exec(req.url || "");
            const segments = req.url === "/local-depth/segments";
            const split = req.url === "/local-depth/scenes" || segments;
            if (req.url !== "/local-depth/video" && !upscale && !split) return next();
            const host = req.headers.host || "";
            if (req.method !== "POST" || !/^(127\.0\.0\.1|localhost):\d+$/.test(host) || req.headers.origin !== `http://${host}` || req.headers["x-canvas-local"] !== "1" || req.headers["sec-fetch-site"] === "cross-site") { res.writeHead(403); res.end(); return; }
            let dir = "";
            const depthModel = dataPath("depth", "model.onnx");
            // 模型不随安装包发（近 100 MB）。缺了就直接说清楚，别等 Python 报错再笼统说「深度解析失败」。
            if (!split && !upscale && !existsSync(depthModel)) {
                res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ error: "深度模型没有安装。这台机器上缺少 depth\\model.onnx（约 95 MB），请让管理员补齐或改用其他功能。" }));
                return;
            }

            let child: ReturnType<typeof spawn> | undefined;
            try {
                dir = await mkdtemp(tempPath("depth-"));
                const input = path.join(dir, "source.video"), output = path.join(dir, split ? "scenes.json" : "depth.mp4");
                await pipeline(req, createWriteStream(input));
                if (res.destroyed) return;
                const args = split ? [here("split_scenes.py"), input, output, dir, ...(segments ? ["segments"] : [])] : upscale ? [here("upscale_video.py"), input, output, dir, upscale[1], upscale[2] || "natural"] : [here("depth_video.py"), input, output, dataPath("depth", "model.onnx"), FFMPEG];
                child = spawn(PYTHON, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, TEMP: dir, TMP: dir } });
                let error = ""; child.stderr?.on("data", (chunk) => { error += String(chunk); });
                const kill = () => { if (!res.writableEnded && child?.pid) spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); };
                res.on("close", kill);
                await new Promise<void>((resolve, reject) => { child!.once("error", reject); child!.once("exit", (code) => code === 0 ? resolve() : reject(new Error(error || "深度视频处理失败"))); });
                res.removeListener("close", kill);
                res.writeHead(200, { "Content-Type": split ? "application/json; charset=utf-8" : "video/mp4", "Cache-Control": "no-store" });
                await pipeline(createReadStream(output), res);
            } catch (error) {
                if (!res.headersSent && !res.destroyed) {
                    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
                    res.end(JSON.stringify({ error: explain(error, upscale ? "upscale" : split ? "split" : "depth") }));
                }
            } finally { if (dir) await rm(dir, { recursive: true, force: true }); }
        });
    } };
}
