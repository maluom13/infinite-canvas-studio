import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { runFfmpeg } from "./ffmpeg-run";

const run = promisify(execFile);

export function padToCanvas(width: number, height: number) {
    return `scale=${width}:${height}:flags=lanczos:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`;
}

type Stream = {
    codec_type: string;
    codec_name: string;
    width: number;
    height: number;
    sample_aspect_ratio?: string;
    pix_fmt: string;
    extradata_hash?: string;
    duration?: string;
    start_time?: string;
    nb_frames?: string;
    side_data_list?: { rotation?: number }[];
};

async function inspect(probe: string, file: string) {
    const { stdout } = await run(probe, [
        "-v", "error", "-show_data_hash", "sha256", "-show_entries",
        "stream=codec_type,codec_name,profile,level,width,height,sample_aspect_ratio,pix_fmt,field_order,time_base,r_frame_rate,avg_frame_rate,color_range,color_space,color_transfer,color_primaries,extradata_hash,duration,start_time,nb_frames:stream_side_data=rotation:format=format_name",
        "-of", "json", file,
    ]);
    const { streams, format } = JSON.parse(stdout) as { streams: Stream[]; format: { format_name: string } };
    const video = streams.find((stream) => stream.codec_type === "video");
    if (!video || !video.width || !video.height || video.side_data_list?.some((side) => side.rotation)) return null;
    const { duration, nb_frames, ...params } = video;
    const seconds = Number(duration);
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    // 只允许同一轨位、时基、帧率、色彩和编码参数的 MP4 直接拼接，片长和帧数可以不同。
    const copyable = format.format_name.split(",").includes("mp4") && streams[0] === video
        && video.codec_name === "h264" && video.pix_fmt === "yuv420p" && video.extradata_hash
        && Number(video.start_time) === 0 && Number(nb_frames) > 0 && (!video.sample_aspect_ratio || video.sample_aspect_ratio === "1:1");
    return {
        file: path.basename(file), seconds, frames: Number(nb_frames), width: video.width, height: video.height,
        hasAudio: streams.some((stream) => stream.codec_type === "audio"),
        signature: copyable ? JSON.stringify(params) : null,
    };
}

/** 仅用于完整片段硬切。临时文件名由桥接生成，不把用户提供的路径写入拼接清单。 */
export async function quickStitch(dir: string, files: string[], ffmpeg: string, probe: string) {
    const clips = [];
    for (const file of files) {
        const clip = await inspect(probe, file);
        if (!clip) return null;
        clips.push(clip);
    }
    const first = clips[0];
    const copy = first.signature && clips.every((clip) => clip.signature === first.signature);
    const audio = clips.some((clip) => clip.hasAudio);
    const args = ["-y", "-loglevel", "error", "-xerror"];
    const filters: string[] = [];
    const videoLabels: string[] = [];
    const audioLabels: string[] = [];
    if (copy) {
        // 用画面时长决定下段起点，避免 AAC 尾包填充在长片里逐段累积。
        const list = clips.map((clip) => `file '${clip.file}'\nduration ${clip.seconds}`).join("\n");
        await writeFile(path.join(dir, "quick.txt"), list);
        // 保持画面从零开始，不随第一段 AAC 的负时间戳后移。
        args.push("-copyts", "-f", "concat", "-safe", "1", "-i", "quick.txt");
    }
    const pad = padToCanvas(Math.ceil(first.width / 2) * 2, Math.ceil(first.height / 2) * 2);
    let input = copy ? 1 : 0;
    for (const [i, clip] of clips.entries()) {
        // 音轨单独解码一次，保留每个文件的起始补偿。缺音轨的位置补静音，不挪动后续对白。
        if (copy && clip.hasAudio) args.push("-vn");
        if (!copy || clip.hasAudio) args.push("-i", clip.file);
        if (!copy) {
            filters.push(`[${input}:v:0]${pad},setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
            videoLabels.push(`[v${i}]`);
        }
        if (audio) {
            const source = clip.hasAudio
                ? `[${input}:a:0]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,apad`
                : "anullsrc=r=48000:cl=stereo";
            const seconds = copy ? clip.seconds : Math.round(clip.seconds * 30) / 30;
            filters.push(`${source},atrim=duration=${seconds},asetpts=PTS-STARTPTS[a${i}]`);
            audioLabels.push(`[a${i}]`);
        }
        if (!copy || clip.hasAudio) input++;
    }
    if (!copy) filters.push(`${videoLabels.join("")}concat=n=${clips.length}:v=1:a=0[v]`);
    if (audio) filters.push(`${audioLabels.join("")}concat=n=${clips.length}:v=0:a=1[a]`);
    if (filters.length) {
        // 长分镜的滤镜图写入文件，避免超过 Windows 命令行长度。
        await writeFile(path.join(dir, "quick.filters"), filters.join(";\n"));
        args.push("-/filter_complex", "quick.filters");
    }
    if (copy) args.push("-map", "0:v:0", "-c:v", "copy");
    else args.push("-map", "[v]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p");
    if (audio) args.push("-map", "[a]", "-c:a", "aac", "-b:a", "192k");
    const output = path.join(dir, "quick.mp4");
    await runFfmpeg(ffmpeg, [...args, "-movflags", "+faststart", "quick.mp4"], { cwd: dir });
    const result = await inspect(probe, output);
    if (!result || result.hasAudio !== audio) return null;
    if (copy && result.frames !== clips.reduce((sum, clip) => sum + clip.frames, 0)) return null;
    return { output, width: result.width, height: result.height, seconds: result.seconds, mode: copy ? "copy" : "encode" };
}
