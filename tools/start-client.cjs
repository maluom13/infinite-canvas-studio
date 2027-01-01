// 断开服务与安装命令的标准输入输出。AI 捕获 PowerShell 输出时也能收到结束状态。
const { spawn } = require("node:child_process");
const { openSync, closeSync } = require("node:fs");
const { resolve } = require("node:path");
const root = resolve(__dirname, "..");
const [service, port] = process.argv.slice(2);
if (!["agent","web"].includes(service) || !process.env.CANVAS_DATA_ROOT) throw Error("启动参数错误");
const web = service === "web";
const args = web ? [resolve(root, "web/local/server.mjs"), "--host", "127.0.0.1", "--port",port,"--strictPort"] : [resolve(root,"canvas-agent/dist/index.js"), "--debug"];
const log = suffix => openSync(resolve(process.env.CANVAS_DATA_ROOT,"logs",service+suffix),"a");
const output=log(".log"), error=log("-error.log");
try {
    const child = spawn(process.execPath, args, {
        cwd: web ? resolve(root,"web") : root, detached: true, windowsHide: true, stdio: ["ignore",output,error]
    });
    child.once("spawn", () => { require("node:fs").writeFileSync(resolve(process.env.CANVAS_DATA_ROOT, service+".pid"), String(child.pid)); child.unref(); });
    child.once("error", e => { console.error(e.message); process.exitCode=1; });
} finally { closeSync(output); closeSync(error); }
