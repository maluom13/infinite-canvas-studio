/**
 * 本地桥接里的 ffmpeg 调用。
 *
 * 为什么要有这一层：前端服务进程偶尔会陷入一种状态 —— 直接 spawn ffmpeg 会立刻
 * 以退出码 5 静默失败（同样的二进制、同样的文件在服务外跑完全正常）。这时改成
 * 走 `cmd /c "<命令行>"` 包一层就能过。调用方不用关心走的是哪条路。
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export type RunOptions = { cwd?: string; maxBuffer?: number };

const quote = (value: string) => (/[\s"]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value);

function describe(error: unknown) {
    const err = error as { stderr?: string; stdout?: string; code?: number | string; signal?: string; message?: string };
    const detail = [err.stderr, err.stdout].map((item) => (item || "").trim()).filter(Boolean).join(" | ");
    return {
        code: err.code,
        text: detail || `无输出（退出码 ${err.code ?? "?"}，信号 ${err.signal || "-"}）`,
    };
}

/**
 * 跑 ffmpeg；直连失败且像是"进程起不来"时，自动退回 cmd 包装再试一次。
 */
export async function runFfmpeg(binary: string, args: string[], options: RunOptions = {}) {
    try {
        return await run(binary, args, { maxBuffer: 1024 * 1024 * 16, ...options });
    } catch (error) {
        const { code, text } = describe(error);
        const retryable = code === 5 || code === "EIO" || code === "ENOENT" || code === "EACCES";
        if (!retryable) throw new Error(`${text}（退出码 ${code ?? "?"}）`);
        const commandLine = [binary, ...args].map(quote).join(" ");
        try {
            return await run("cmd", ["/c", commandLine], { maxBuffer: 1024 * 1024 * 16, ...options });
        } catch (again) {
            const second = describe(again);
            throw new Error(`${text}；改用 cmd 包装仍失败：${second.text}（退出码 ${second.code ?? "?"}）`);
        }
    }
}
