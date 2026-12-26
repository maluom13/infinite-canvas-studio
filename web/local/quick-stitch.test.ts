import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { runFfmpeg } from "./ffmpeg-run";
import { quickStitch } from "./quick-stitch";
import { FFMPEG, FFPROBE, TEMP_ROOT } from "./runtime-paths";

const mediaTest = test.skipIf([FFMPEG, FFPROBE].some((exe) => !existsSync(exe) && !Bun.which(exe)));

async function checkClips(secondSize: string, withAudio: boolean, mode: "copy" | "encode") {
    await mkdir(TEMP_ROOT, { recursive: true });
    const dir = await mkdtemp(path.join(TEMP_ROOT, "stitch-test-"));
    try {
        const files = ["in-0.mp4", "in-1.mp4"].map((name) => path.join(dir, name));
        const encode = ["-c:v", "libx264", "-pix_fmt", "yuv420p"];
        await runFfmpeg(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", "color=red:s=160x90:r=30:d=5", ...encode, files[0]]);
        const audio = withAudio ? ["-f", "lavfi", "-i", "sine=duration=10:sample_rate=44100", "-c:a", "aac"] : [];
        await runFfmpeg(FFMPEG, ["-v", "error", "-f", "lavfi", "-i", `color=blue:s=${secondSize}:r=30:d=10`, ...audio, ...encode, files[1]]);
        const result = await quickStitch(dir, files, FFMPEG, FFPROBE);
        expect(result).toMatchObject({ mode, seconds: 15, width: 160, height: 90 });
        const { stdout } = await runFfmpeg(FFPROBE, ["-v", "error", "-show_entries", "stream=codec_type,nb_frames,start_time,duration", "-of", "json", result!.output]);
        const { streams } = JSON.parse(stdout);
        expect(streams).toHaveLength(withAudio ? 2 : 1);
        expect(streams[0].nb_frames).toBe("450");
        for (const stream of streams) {
            expect(Number(stream.start_time)).toBe(0);
            expect(Number(stream.duration)).toBe(15);
        }
        await runFfmpeg(FFMPEG, ["-v", "error", "-xerror", "-i", result!.output, "-f", "null", "-"]);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

mediaTest("相同规格直拼保留全部画面，不给静音成片添加音轨", () => checkClips("160x90", false, "copy"));
mediaTest("前段静音、后段有声时也能直拼，声音不提前", () => checkClips("160x90", true, "copy"));
mediaTest("横竖混拼按第一段画幅统一，画面与声音等长", () => checkClips("90x160", true, "encode"));
