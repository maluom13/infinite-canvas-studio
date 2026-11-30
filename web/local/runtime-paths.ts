import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 本机路径的唯一来源。
 *
 * 默认值保持原来的 D 盘布局，所以当前这台机器不需要改任何东西、行为完全不变；
 * 换一台机器时由启动脚本设置这几个环境变量覆盖，也不用改代码。
 *
 * - CANVAS_DATA_ROOT   画布数据目录（账号、日志、临时任务）
 * - CODEX_HOME         Codex 的 home
 * - CANVAS_PROJECT_ROOT 程序目录
 * - MUSE_INSTALL_CONFIG MuseCanvas 的 install.json
 * - CANVAS_TEMP        临时目录
 */
export const DATA_ROOT = process.env.CANVAS_DATA_ROOT || "D:/CodexData/.codex/infinite-canvas";
export const CODEX_HOME = process.env.CODEX_HOME || "D:/CodexData/.codex";
export const PROJECT_ROOT = process.env.CANVAS_PROJECT_ROOT || "D:/CodexOutputs/infinite-canvas";
export const TEMP_ROOT = process.env.CANVAS_TEMP || join(CODEX_HOME, "temp", "infinite-canvas");
export const MUSE_INSTALL_CONFIG = process.env.MUSE_INSTALL_CONFIG || "D:/CodexOutputs/MuseCanvasData/install.json";

/** 用户可编辑的配置文件位置：用来覆盖程序位置、端口、MuseCanvas 安装路径。 */
export const CANVAS_CONFIG_PATH = process.env.CANVAS_CONFIG || join(PROJECT_ROOT, "canvas.config.json");

/** 发布器、豆包、深度图等子目录都在数据目录下，统一走这里拼。 */
export const dataPath = (...segments: string[]) => join(DATA_ROOT, ...segments);
export const tempPath = (...segments: string[]) => join(TEMP_ROOT, ...segments);
export const projectPath = (...segments: string[]) => join(PROJECT_ROOT, ...segments);

/**
 * 视频工具（镜头拆分 / 深度 / 超分）要用的 Python 与 FFmpeg。
 *
 * 不能直接写 "python"：Windows 上的 python.exe 常是应用商店的转发器（WindowsApps），
 * 调用它只会退出码 9009，三个功能全部报「处理失败」——客户机器上这就是默认状态。
 * 顺序：环境变量 → tools/setup-video.ps1 写下的 video-tools.json → 专用 venv → 常见安装位置。
 */
type VideoTools = { python?: string; ffmpeg?: string; ffprobe?: string };
function readVideoTools(): VideoTools {
    try {
        return JSON.parse(readFileSync(dataPath("video-tools.json"), "utf8")) as VideoTools;
    } catch {
        return {};
    }
}
const videoTools = readVideoTools();
const firstExisting = (...candidates: Array<string | undefined>) =>
    candidates.find((item) => Boolean(item) && existsSync(item as string)) || "";
const localAppData = process.env.LOCALAPPDATA || "";
const programFiles = process.env.ProgramFiles || "C:\\Program Files";
const pythonCandidates = [
    process.env.CANVAS_PYTHON,
    videoTools.python,
    dataPath("venvs", "video", "Scripts", "python.exe"),
    join(localAppData, "Programs", "Python", "Python313", "python.exe"),
    join(localAppData, "Programs", "Python", "Python312", "python.exe"),
    join(localAppData, "Programs", "Python", "Python311", "python.exe"),
    join(localAppData, "Programs", "Python", "Python310", "python.exe"),
    join(programFiles, "Python313", "python.exe"),
    join(programFiles, "Python312", "python.exe"),
    join(programFiles, "Python311", "python.exe"),
];
const ffmpegCandidates = [
    process.env.CANVAS_FFMPEG,
    videoTools.ffmpeg,
    join(localAppData, "Microsoft", "WinGet", "Links", "ffmpeg.exe"),
    "C:\\ffmpeg\\bin\\ffmpeg.exe",
    projectPath("tools", "ffmpeg", "ffmpeg.exe"),
];
const ffprobeCandidates = [
    process.env.CANVAS_FFPROBE,
    videoTools.ffprobe,
    join(localAppData, "Microsoft", "WinGet", "Links", "ffprobe.exe"),
    "C:\\ffmpeg\\bin\\ffprobe.exe",
    projectPath("tools", "ffmpeg", "ffprobe.exe"),
];

export const PYTHON = firstExisting(...pythonCandidates) || process.env.CANVAS_PYTHON || "python";
export const FFMPEG = firstExisting(...ffmpegCandidates) || process.env.CANVAS_FFMPEG || "ffmpeg";
export const FFPROBE = firstExisting(...ffprobeCandidates) || process.env.CANVAS_FFPROBE || "ffprobe";
export const VIDEO_TOOL_PATHS = { python: PYTHON, ffmpeg: FFMPEG, ffprobe: FFPROBE };
