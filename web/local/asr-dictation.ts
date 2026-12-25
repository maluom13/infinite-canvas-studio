import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { dataPath } from "./runtime-paths";

const python = dataPath("venvs", "asr", "Scripts", "python.exe");
const script = fileURLToPath(new URL("./asr_sensevoice.py", import.meta.url));
const model = dataPath("asr", "sensevoice-int8");

export function dictationInstalled() {
    return existsSync(python) && existsSync(script)
        && ["model.int8.onnx", "tokens.txt", "silero_vad.onnx"].every((name) => existsSync(path.join(model, name)));
}

/** 录音开始就加载模型。每个进程同时只收一条录音，重叠的请求仍可独立运行。 */
export function createDictation(timeoutMs: number) {
    type Pending = { resolve: (text: string) => void; reject: (error: Error) => void };
    type Worker = { child: ChildProcessWithoutNullStreams; timer?: NodeJS.Timeout; pending?: Pending };
    const workers = new Set<Worker>();

    function stop(worker: Worker, error = new Error("本地听写服务已关闭")) {
        if (!workers.delete(worker)) return;
        clearTimeout(worker.timer);
        worker.pending?.reject(error);
        worker.child.stdin.destroy();
        worker.child.kill();
    }

    function idle(worker: Worker) {
        clearTimeout(worker.timer);
        worker.pending = undefined;
        // 并行任务结束后只保留一个空闲模型，闲置时释放内存。
        if ([...workers].some((other) => other !== worker && !other.pending)) return stop(worker);
        worker.timer = setTimeout(() => stop(worker), timeoutMs);
        worker.timer.unref();
    }

    function acquire(): Worker {
        const available = [...workers].find((worker) => !worker.pending);
        if (available) return available;
        const child = spawn(python, ["-u", script, model, "--worker"], {
            windowsHide: true,
            env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
        });
        const worker: Worker = { child };
        workers.add(worker);
        child.stderr.resume();
        child.on("error", (error) => stop(worker, error));
        child.stdin.on("error", (error) => stop(worker, error));
        child.once("close", () => stop(worker, new Error("本地听写进程已退出")));
        createInterface({ input: child.stdout }).on("line", (line) => {
            if (!workers.has(worker) || !worker.pending) return;
            try {
                const data = JSON.parse(line);
                if (typeof data.text !== "string") return stop(worker, new Error("本地听写结果异常"));
                worker.pending.resolve(data.text);
                idle(worker);
            } catch {
                stop(worker, new Error("本地听写失败"));
            }
        });
        return worker;
    }

    return {
        warmup() {
            try {
                idle(acquire());
                return true;
            } catch {
                // 创建进程失败也不能阻止录音提交给原有引擎。
                return false;
            }
        },
        transcribe(wav: string) {
            return new Promise<string>((resolve, reject) => {
                const worker = acquire();
                clearTimeout(worker.timer);
                worker.pending = { resolve, reject };
                worker.timer = setTimeout(() => stop(worker, new Error("本地听写超时")), timeoutMs);
                worker.timer.unref();
                worker.child.stdin.write(JSON.stringify(wav) + "\n");
            });
        },
        close() { for (const worker of workers) stop(worker); },
    };
}
