/**
 * 旧版 Muse Canvas 清理。
 *
 * 早几个版本的安装包里带的是闭源的 MuseCanvas：它自己在 18610 起账号池、18611 起生成
 * 协议，安装时还会写开机自启。后来换成了 Muse2API（本程序自带），但客户机器上的
 * MuseCanvas 还留着，开机就把 18610 占了，新版通道只能换端口，画布又连不到旧端口，
 * 结果两边都像坏了——客户看到的就是「两个东西打架」。
 *
 * 这里只做三件事，全部可逆：
 *   1. 找出占着 18610/18611 的、确认是 MuseCanvas 的进程，停掉；
 *   2. 关掉它的开机自启（原值先备份到 logs/legacy-muse-autostart.json）；
 *   3. 把启动文件夹里的链接移到 logs/legacy-muse-backup/。
 * 不卸载、不删它的目录和账号数据，客户想恢复随时能自己开回来。
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export type LegacyProcess = {
    port: number;
    pid: number;
    name: string;
    command: string;
    /** 命令行/进程名能确认是 MuseCanvas；false 表示端口被别的程序占着，不许动 */
    legacy: boolean;
};

export type LegacyAutostart = { path: string; name: string; value: string };

export type LegacyMuseInfo = {
    /** 机器上有 MuseCanvas 的安装痕迹（目录、启动器、install.json） */
    found: boolean;
    /** 有进程正占着它的端口，且确认是它 */
    running: boolean;
    /** 安装位置（install.json 或启动器所在目录），给用户看的 */
    home: string;
    ports: number[];
    processes: LegacyProcess[];
    autostart: LegacyAutostart[];
};

export type LegacyCleanupResult = {
    ok: boolean;
    stopped: Array<{ pid: number; name: string; port: number }>;
    autostartRemoved: string[];
    startupLinksMoved: string[];
    /** 18610 是否已空出来（空出来才把新版通道接回去） */
    freed: boolean;
    message: string;
};

const LEGACY_RE = /muse[\s_-]*(canvas|covers|pool|protocol|agent)/i;

function run(exe: string, args: string[], timeoutMs = 20000) {
    return new Promise<{ code: number | null; out: string }>((done) => {
        execFile(exe, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
            const raw = (error as { code?: unknown } | null)?.code;
            const code = error ? (typeof raw === "number" ? raw : -1) : 0;
            done({ code, out: `${stdout || ""}${stderr || ""}` });
        });
    });
}

function portOpen(port: number) {
    return new Promise<boolean>((done) => {
        const socket = connect({ host: "127.0.0.1", port });
        let settled = false;
        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            socket.destroy();
            done(value);
        };
        socket.setTimeout(400);
        socket.once("connect", () => finish(true));
        socket.once("timeout", () => finish(false));
        socket.once("error", () => finish(false));
    });
}

function powershell(script: string, timeoutMs = 20000) {
    return run("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], timeoutMs);
}

function parseJson<T>(text: string): T | null {
    const trimmed = text.trim();
    if (!trimmed) return null;
    // 有的机器会先在 stdout 打一行警告，从第一个 { 或 [ 起截
    const start = trimmed.search(/[[{]/);
    if (start < 0) return null;
    try {
        return JSON.parse(trimmed.slice(start)) as T;
    } catch {
        return null;
    }
}

/** MuseCanvas 可能装在任意磁盘：install.json 和启动器都算痕迹。 */
export function legacyHomes(): string[] {
    const homes: string[] = [];
    const seen = new Set<string>();
    const add = (dir: string) => {
        if (!dir) return;
        const key = dir.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        homes.push(dir);
    };
    const env = process.env.MUSE_INSTALL_CONFIG;
    if (env) add(resolve(env, ".."));
    for (const candidate of [
        // 老安装包把 MuseCanvas 解在程序目录里（或它旁边），目录名就一个 MuseCanvas
        resolve(projectRoot(), "MuseCanvas"),
        resolve(projectRoot(), "..", "MuseCanvas"),
        "D:\\CodexOutputs\\MuseCanvas",
        "D:\\CodexOutputs\\MuseCanvasData",
        resolve(process.env.LOCALAPPDATA || "", "MuseCanvasData"),
        resolve(process.env.LOCALAPPDATA || "", "MuseCanvas"),
        resolve(process.env.ProgramData || "", "MuseCanvasData"),
    ]) {
        if (candidate && existsSync(candidate)) add(candidate);
    }
    for (const launcher of ["D:\\CodexOutputs\\MuseCanvas-Launcher.ps1", resolve(process.env.LOCALAPPDATA || "", "MuseCanvas", "scripts", "Manage.ps1")]) {
        if (existsSync(launcher)) add(resolve(launcher, ".."));
    }
    return homes;
}

/** web/local 的上一级是 web，再上一级才是程序目录。 */
function projectRoot() {
    return process.env.CANVAS_PROJECT_ROOT || resolve(here, "..", "..");
}

function legacyPorts(homes: string[]): number[] {
    const ports = new Set<number>([18610, 18611]);
    for (const home of homes) {
        for (const name of ["install.json", resolve(home, "MuseCanvasData", "install.json")]) {
            try {
                const data = JSON.parse(readFileSync(name, "utf8")) as { ports?: { pool?: number; protocol?: number } };
                if (Number(data?.ports?.pool) > 0) ports.add(Number(data.ports?.pool));
                if (Number(data?.ports?.protocol) > 0) ports.add(Number(data.ports?.protocol));
            } catch {
                // 没有或读不出来就按默认端口算
            }
        }
    }
    return [...ports];
}

const LISTEN_SCRIPT = (ports: number[]) => `
$ErrorActionPreference = 'SilentlyContinue'
$ports = @(${ports.join(",")})
$rows = @()
foreach ($port in $ports) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    foreach ($conn in $conns) {
        $proc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $conn.OwningProcess)
        if ($proc) {
            $rows += [pscustomobject]@{ port = [int]$port; pid = [int]$conn.OwningProcess; name = [string]$proc.Name; command = [string]$proc.CommandLine }
        }
    }
}
@($rows) | ConvertTo-Json -Compress -Depth 4
`;

const AUTOSTART_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$rows = @()
foreach ($path in @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run')) {
    if (-not (Test-Path $path)) { continue }
    $item = Get-ItemProperty -Path $path
    foreach ($prop in $item.PSObject.Properties) {
        if ($prop.Name -like 'PS*') { continue }
        if ([string]$prop.Value -match '(?i)muse[\\s_-]*(canvas|covers)') {
            $rows += [pscustomobject]@{ path = $path; name = $prop.Name; value = [string]$prop.Value }
        }
    }
}
$startup = [Environment]::GetFolderPath('Startup')
if ($startup -and (Test-Path $startup)) {
    foreach ($file in (Get-ChildItem -LiteralPath $startup -Filter *.lnk)) {
        if ($file.Name -match '(?i)muse') {
            $rows += [pscustomobject]@{ path = 'startup'; name = $file.Name; value = $file.FullName }
        }
    }
}
@($rows) | ConvertTo-Json -Compress -Depth 4
`;

let cached: { at: number; info: LegacyMuseInfo } | null = null;

/** 探测旧版残留。会在短时间内缓存，避免面板每次轮询都起一次 PowerShell。 */
export async function detectLegacyMuse(cacheMs = 8000): Promise<LegacyMuseInfo> {
    if (cached && Date.now() - cached.at < cacheMs) return cached.info;

    const homes = legacyHomes();
    const ports = legacyPorts(homes);
    const found = homes.length > 0;

    let processes: LegacyProcess[] = [];
    try {
        const listed = parseJson<Array<{ port: number; pid: number; name?: string; command?: string }>>((await powershell(LISTEN_SCRIPT(ports))).out) || [];
        const seen = new Set<string>();
        processes = [];
        for (const item of Array.isArray(listed) ? listed : [listed]) {
            const pid = Number(item?.pid);
            if (!pid) continue;
            const key = `${pid}:${Number(item?.port)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const command = String(item?.command || "");
            const name = String(item?.name || "");
            processes.push({
                port: Number(item?.port) || 0,
                pid,
                name,
                command,
                legacy: LEGACY_RE.test(`${name} ${command}`),
            });
        }
    } catch {
        processes = [];
    }

    let autostart: LegacyAutostart[] = [];
    try {
        const listed = parseJson<LegacyAutostart[] | LegacyAutostart>((await powershell(AUTOSTART_SCRIPT)).out);
        autostart = (Array.isArray(listed) ? listed : listed ? [listed] : []).filter((item) => item && item.name);
    } catch {
        autostart = [];
    }

    const info: LegacyMuseInfo = {
        found,
        running: processes.some((item) => item.legacy),
        home: homes[0] || "",
        ports,
        processes,
        autostart,
    };
    cached = { at: Date.now(), info };
    return info;
}

/**
 * 停掉旧版、关掉自启。只有命令行/进程名确认是 MuseCanvas 的才动；端口被别的程序占着
 * 就原样报出来，让上层改用「换端口」那条路。
 */
export async function isolateLegacyMuse(logDir: string, options: { force?: boolean } = {}): Promise<LegacyCleanupResult> {
    const info = await detectLegacyMuse(options.force ? 0 : 8000);
    const result: LegacyCleanupResult = { ok: true, stopped: [], autostartRemoved: [], startupLinksMoved: [], freed: false, message: "" };

    const targets = info.processes.filter((item) => item.legacy);
    for (const target of targets) {
        const killed = await run("taskkill.exe", ["/PID", String(target.pid), "/T", "/F"], 10000);
        if (killed.code === 0 || /not found|找不到/i.test(killed.out)) {
            result.stopped.push({ pid: target.pid, name: target.name, port: target.port });
        }
    }

    // 先备份再删：客户想恢复旧版时，至少知道原来那条命令是什么
    if (info.autostart.length) {
        try {
            mkdirSync(logDir, { recursive: true });
            writeFileSync(resolve(logDir, "legacy-muse-autostart.json"), JSON.stringify(info.autostart, null, 2), "utf8");
        } catch {
            // 备份失败也继续：不移除的话冲突会一直在
        }
    }
    for (const item of info.autostart) {
        if (item.path === "startup") {
            try {
                const backup = resolve(logDir, "legacy-muse-backup");
                mkdirSync(backup, { recursive: true });
                renameSync(item.value, resolve(backup, item.name));
                result.startupLinksMoved.push(item.name);
            } catch {
                // 移不动就留着，下次启动还会再试
            }
            continue;
        }
        const regPath = item.path.replace(/^([A-Za-z]+):\\/, "$1\\");
        const removed = await run("reg.exe", ["delete", regPath, "/v", item.name, "/f"], 10000);
        if (removed.code === 0) result.autostartRemoved.push(`${item.path}\\${item.name}`);
    }

    // 端口是不是真的空出来了（进程退出需要一点时间）。只看 18610：
    // 新版 Muse2API 要接回这个默认端口，协议端口关不关都不影响它。
    for (let attempt = 0; attempt < 12; attempt += 1) {
        result.freed = !(await portOpen(18610));
        if (result.freed) break;
        await new Promise((wait) => setTimeout(wait, 250));
    }

    const blocked = info.processes.filter((item) => !item.legacy);
    if (!targets.length && !info.autostart.length) {
        result.ok = false;
        result.message = blocked.length
            ? `端口被别的程序占着（${blocked.map((item) => `${item.name || "未知进程"}:${item.port}`).join("、")}），不是旧版 Muse Canvas，没有动它。可以改用「换端口启动」。`
            : "没有发现旧版 Muse Canvas。可以直接「换端口启动」Muse 通道。";
    } else {
        const parts = [
            result.stopped.length ? `停掉 ${result.stopped.length} 个旧版进程` : "",
            result.autostartRemoved.length ? `关闭 ${result.autostartRemoved.length} 个开机自启` : "",
            result.startupLinksMoved.length ? `移走 ${result.startupLinksMoved.length} 个启动项` : "",
        ].filter(Boolean);
        result.message = parts.length ? `已${parts.join("、")}。旧版文件和数据都没动，想恢复可以自己打开它。` : "没有需要处理的旧版残留。";
    }
    cached = null;
    return result;
}
