param([switch]$NoBrowser, [switch]$KeepLegacyMuse = $true, [switch]$CoreOnly, [switch]$SkipDoubaoSetup)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$client = Test-Path -LiteralPath (Join-Path $root 'client-files.json')

# 某些环境（同时跑着 Git Bash、或代理软件写入过）会在进程环境块里留下
# HTTPS_PROXY 和 https_proxy 两份。Windows 变量名不区分大小写，但 Start-Process
# 内部构造字典时按字面比较，会抛「已添加项，字典中的关键字重复」，前端就起不来。
# 这里收敛成大写唯一一份：代理照旧可用，启动不再失败。
try {
    $proxyKeys = [Environment]::GetEnvironmentVariables('Process').Keys | Where-Object { $_ -match '(?i)^(https?_proxy|no_proxy|all_proxy)$' }
    if ($proxyKeys.Count -gt 0) {
        $keep = @{}
        foreach ($key in $proxyKeys) {
            $upper = $key.ToUpperInvariant()
            if (-not $keep.ContainsKey($upper)) { $keep[$upper] = [Environment]::GetEnvironmentVariable($key, 'Process') }
            [Environment]::SetEnvironmentVariable($key, $null, 'Process')
        }
        foreach ($key in $keep.Keys) {
            [Environment]::SetEnvironmentVariable($key, $keep[$key], 'Process')
        }
    }
} catch {
    # 清理失败就继续，最坏情况是下面 Start-Process 报错，会照常提示
}

# ---------------------------------------------------------------------------
# 可选外部配置：与脚本同目录的 canvas.config.json
# 不写这个文件也能跑，下面每一项都有自动探测。
# ---------------------------------------------------------------------------
$configFile = Join-Path $root 'canvas.config.json'
$cfg = $null
if (Test-Path -LiteralPath $configFile) {
    $cfg = Get-Content -LiteralPath $configFile -Raw -Encoding UTF8 | ConvertFrom-Json
}

function Get-Cfg($name, $default) {
    if ($cfg -and $cfg.PSObject.Properties.Name -contains $name -and $cfg.$name) { return $cfg.$name }
    return $default
}

# ---------------------------------------------------------------------------
# 数据目录：优先配置，其次环境变量；老机器沿用原来的 D 盘位置，新机器落到本机用户目录
# ---------------------------------------------------------------------------
$state = Get-Cfg 'stateDir' $env:CANVAS_DATA_ROOT
if (-not $state) {
    $legacy = 'D:\CodexData\.codex\infinite-canvas'
    if (Test-Path -LiteralPath $legacy) { $state = $legacy }
    else { $state = Join-Path $env:LOCALAPPDATA 'InfiniteCanvas' }
}
$env:CANVAS_DATA_ROOT = $state

# Codex 的 home 与数据目录同级；老机器是 D:\CodexData\.codex，新机器放到数据目录下的 .codex
$codexHome = Get-Cfg 'codexHome' $env:CODEX_HOME
if (-not $codexHome) {
    $parent = Split-Path -Parent $state
    if ((Split-Path -Leaf $parent) -eq '.codex') { $codexHome = $parent }
    else { $codexHome = Join-Path $state '.codex' }
}
$env:CODEX_HOME = $codexHome

$tempDir = Get-Cfg 'tempDir' (Join-Path $state 'temp')
$env:TEMP = $tempDir
$env:TMP = $tempDir
$env:CANVAS_TEMP = $tempDir
$env:CANVAS_PROJECT_ROOT = $root
$env:CANVAS_AGENT_HOME = Join-Path $state 'agent'

# ---------------------------------------------------------------------------
# Codex：优先用配置，其次系统里找；找不到只影响 Agent 对话，画布仍可打开
# ---------------------------------------------------------------------------
$codexPath = Get-Cfg 'codexPath' ''
if (-not $codexPath) {
    $codexCommand = Get-Command codex.exe -ErrorAction SilentlyContinue
    if ($codexCommand) { $codexPath = $codexCommand.Source }
    else {
        $codexPath = Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue | ForEach-Object {
            Join-Path $_.InstallLocation 'app\resources\codex.exe'
        } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
}
if ($codexPath) { $env:CANVAS_CODEX_EXECUTABLE = $codexPath }
else { Write-Warning 'Codex 未找到：画布能打开，但 Agent 对话不可用。' }

# ---------------------------------------------------------------------------
# Node：配置 > PATH > 常见安装位置
# ---------------------------------------------------------------------------
$node = Get-Cfg 'nodePath' ''
if (-not $node) {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($nodeCommand) { $node = $nodeCommand.Source }
}
if (-not $node) {
    $candidates = @(
        (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
    )
    $node = $candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
}
if (-not $node) { throw '找不到 Node.js。请先安装 Node.js 18 以上版本，再重新运行。' }

$agentPort = Get-Cfg 'agentPort' 17381
$webPort = Get-Cfg 'webPort' 3010
$env:PORT = "$agentPort"

New-Item -ItemType Directory -Force $state, (Join-Path $state 'logs'), $env:CANVAS_AGENT_HOME, $tempDir | Out-Null

function Test-Endpoint($url) {
    # 必须绕开系统代理：本机装了加速器时 HTTP_PROXY 指向 127.0.0.1:xxxxx，
    # Invoke-WebRequest 会连 127.0.0.1:3010 也走代理，结果服务明明起来了却判「启动失败」。
    try { return (Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2 -Proxy $null).StatusCode -eq 200 } catch { return $false }
}

# ---------------------------------------------------------------------------
# 旧版 Muse Canvas：老安装包带的是它，新版带的是 Muse2API，两者都抢 18610。
# 升级上来的机器上，旧版还在开机自启，结果新版起不来、画布连过去又是旧接口，
# 客户看到的就是「两个东西打架」。这里只处理一次：停掉占端口的旧版进程、
# 关掉它的开机自启，不卸载、不删它的目录和账号数据。想保留旧版：加 -KeepLegacyMuse
# ---------------------------------------------------------------------------
if (-not $CoreOnly) {
$museHome = Join-Path $root 'muse2api'
# 账号数据（accounts.json / .env / media）放画布数据目录，不放程序目录：
# 一键更新只覆盖程序文件，客户整目录重装也不该把 Muse 登录态冲掉。
$museDataHome = Join-Path $state 'muse2api'
$museDataEnv = Join-Path $museDataHome '.env'
$museDataAccounts = Join-Path $museDataHome 'data\accounts.json'
if (-not (Test-Path -LiteralPath $museDataHome)) { New-Item -ItemType Directory -Path $museDataHome -Force | Out-Null }

function Test-MuseAccounts([string]$file) {
    try {
        if (-not (Test-Path -LiteralPath $file)) { return $false }
        $data = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($data -is [array]) { return $data.Count -gt 0 }
        return @($data.accounts).Count -gt 0
    } catch { return $false }
}

if (-not (Test-Path -LiteralPath $museDataEnv) -or -not (Test-Path -LiteralPath $museDataAccounts)) {
    $sources = @(
        $museHome,
        (Join-Path (Split-Path -Parent $root) 'muse2api'),
        'D:\CodexOutputs\muse2api',
        'D:\muse2api'
    ) | Where-Object { $_ } | Select-Object -Unique
    # 优先搬「真的有账号」的那份，其次任何有 .env / data 的
    $chosen = $sources | Where-Object { Test-MuseAccounts (Join-Path $_ 'data\accounts.json') } | Select-Object -First 1
    if (-not $chosen) {
        $chosen = $sources | Where-Object { (Test-Path (Join-Path $_ '.env')) -or (Test-Path (Join-Path $_ 'data\accounts.json')) } | Select-Object -First 1
    }
    if ($chosen) {
        if (-not (Test-Path -LiteralPath $museDataEnv) -and (Test-Path (Join-Path $chosen '.env'))) {
            Copy-Item -LiteralPath (Join-Path $chosen '.env') -Destination $museDataEnv -Force
        }
        if (-not (Test-Path -LiteralPath $museDataAccounts) -and (Test-Path (Join-Path $chosen 'data'))) {
            Copy-Item -LiteralPath (Join-Path $chosen 'data') -Destination (Join-Path $museDataHome 'data') -Recurse -Force
        }
    }
}
if (-not (Test-Path -LiteralPath $museDataEnv)) {
    $alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
    $secret = -join (1..32 | ForEach-Object { $alphabet[(Get-Random -Maximum $alphabet.Length)] })
    [System.IO.File]::WriteAllLines($museDataEnv, @("MUSE2API_KEY=m2a_$secret", 'MUSE2API_HOST=127.0.0.1', 'MUSE2API_PORT=18610'), (New-Object System.Text.UTF8Encoding($false)))
}
$env:MUSE2API_HOME = $museDataHome
$museEnvFile = $museDataEnv
# 「启动 Muse.cmd」等手动入口读这个文件，确保它们也用同一份账号数据
try { [System.IO.File]::WriteAllText((Join-Path $museHome 'data-home.txt'), $museDataHome, (New-Object System.Text.UTF8Encoding($false))) } catch { }
$legacyMarker = Join-Path $state 'logs\legacy-muse-isolated.txt'

function Test-LegacyMuseProcess([int]$ProcId) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcId" -ErrorAction SilentlyContinue
    if (-not $p) { return $false }
    return ("$($p.Name) $($p.CommandLine)" -match '(?i)muse[\s_-]*(canvas|covers|pool|protocol|agent)')
}

function Test-LegacyMuseInstalled {
    foreach ($p in @(
        (Join-Path $root 'MuseCanvas'),
        (Join-Path (Split-Path -Parent $root) 'MuseCanvas'),
        'D:\CodexOutputs\MuseCanvas',
        'D:\CodexOutputs\MuseCanvasData',
        'D:\CodexOutputs\MuseCanvas-Launcher.ps1',
        (Join-Path $env:LOCALAPPDATA 'MuseCanvasData'),
        (Join-Path $env:LOCALAPPDATA 'MuseCanvas'),
        (Join-Path $env:ProgramData 'MuseCanvasData')
    )) {
        if ($p -and (Test-Path -LiteralPath $p)) { return $true }
    }
    return $false
}

if (-not $KeepLegacyMuse -and -not (Test-Path -LiteralPath $legacyMarker) -and (Test-LegacyMuseInstalled)) {
    $stoppedLegacy = 0
    foreach ($port in @(18610, 18611)) {
        try {
            $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($conn -and (Test-LegacyMuseProcess ([int]$conn.OwningProcess))) {
                & taskkill.exe /PID $conn.OwningProcess /T /F | Out-Null
                $stoppedLegacy++
            }
        } catch { }
    }

    $removedRun = 0
    foreach ($runPath in @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'
    )) {
        if (-not (Test-Path $runPath)) { continue }
        try {
            $item = Get-ItemProperty -Path $runPath
            foreach ($prop in $item.PSObject.Properties) {
                if ($prop.Name -like 'PS*') { continue }
                if ([string]$prop.Value -match '(?i)muse[\s_-]*(canvas|covers)') {
                    Remove-ItemProperty -Path $runPath -Name $prop.Name -Force -ErrorAction SilentlyContinue
                    $removedRun++
                }
            }
        } catch { }
    }

    $movedLinks = 0
    $startupDir = [Environment]::GetFolderPath('Startup')
    if ($startupDir -and (Test-Path -LiteralPath $startupDir)) {
        $backupDir = Join-Path $state 'logs\legacy-muse-backup'
        foreach ($file in (Get-ChildItem -LiteralPath $startupDir -Filter *.lnk -ErrorAction SilentlyContinue)) {
            if ($file.Name -match '(?i)muse') {
                if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }
                Move-Item -LiteralPath $file.FullName -Destination (Join-Path $backupDir $file.Name) -Force -ErrorAction SilentlyContinue
                $movedLinks++
            }
        }
    }

    # 旧版腾出 18610 后，把新版通道接回默认端口（以前被挤到 18612 之类）
    if ($stoppedLegacy -gt 0) {
        for ($i = 0; $i -lt 12; $i++) {
            $busy = $false
            try {
                $busy = [bool](Get-NetTCPConnection -LocalPort 18610 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1)
            } catch { }
            if (-not $busy) { break }
            Start-Sleep -Milliseconds 250
        }
        if ((Test-Path -LiteralPath $museEnvFile) -and -not $busy) {
            try {
                $envText = Get-Content -LiteralPath $museEnvFile -Raw
                if ($envText -match '(?m)^\s*MUSE2API_PORT\s*=') {
                    $envText = [regex]::Replace($envText, '(?m)^\s*MUSE2API_PORT\s*=.*$', 'MUSE2API_PORT=18610')
                } else {
                    $envText = $envText.TrimEnd() + "`r`nMUSE2API_PORT=18610`r`n"
                }
                [System.IO.File]::WriteAllText($museEnvFile, $envText, (New-Object System.Text.UTF8Encoding($false)))
            } catch { }
        }
    }

    $lines = @(
        "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') 旧版 Muse Canvas 隔离",
        "  停掉进程：$stoppedLegacy",
        "  关闭开机自启：$removedRun",
        "  移走启动项：$movedLinks"
    )
    try { [System.IO.File]::WriteAllLines((Join-Path $state 'logs\legacy-muse.txt'), $lines, (New-Object System.Text.UTF8Encoding($false))) } catch { }
    try { New-Item -ItemType File -Path $legacyMarker -Force | Out-Null } catch { }
    if ($stoppedLegacy -gt 0 -or $removedRun -gt 0) {
        Write-Host "   已停用旧版 Muse Canvas（进程 $stoppedLegacy、自启 $removedRun），新版通道接回 18610；它的文件和数据都没动。" -ForegroundColor Gray
    }
}

}
# 豆包通道：安装脚本准备的 Python 在配置里，传给前端进程用
$doubaoPython = Get-Cfg 'doubaoPython' ''
if ($doubaoPython -and (Test-Path -LiteralPath $doubaoPython)) { $env:DOUBAO_PYTHON = $doubaoPython }

function Start-CanvasClientService([string]$Service) {
    # 用独立窗口句柄启动短生命周期的进程，避免常驻服务占用安装器的输出管道。
    $launcher = New-Object System.Diagnostics.ProcessStartInfo
    $launcher.FileName = $node
    $launcher.WorkingDirectory = $root
    $launcher.Arguments = '"{0}" {1} {2}' -f (Join-Path $root 'tools\start-client.cjs'), $Service, ([int]$webPort)
    $launcher.UseShellExecute = $true
    $launcher.WindowStyle = 'Hidden'
    $proc = [Diagnostics.Process]::Start($launcher)
    try {
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) { throw "无法启动 $Service 服务，请检查日志。" }
    } finally { $proc.Dispose() }
}
if (-not (Test-Endpoint "http://127.0.0.1:$agentPort/health")) {
    if ($client) { Start-CanvasClientService agent } else {
    # 不重定向 stdout：Start-Process 的重定向句柄会随本脚本退出而关闭，导致 node 写日志时报错退出；改用 --debug 让日志落到文件
    $agent = Start-Process -FilePath $node -ArgumentList @("`"$root\canvas-agent\dist\index.js`"", '--debug') -WorkingDirectory $root -WindowStyle Hidden -PassThru
    $agent.Id | Set-Content (Join-Path $state 'agent.pid')
    }
}
if (-not (Test-Endpoint "http://127.0.0.1:$webPort")) {
    if ($client) {
        # 从旧版本升级时，执行的是旧更新器。由新版服务在监听成功后后台补齐依赖。
        $env:CANVAS_PREPARE_DOUBAO = if (!$CoreOnly -and !$SkipDoubaoSetup) { '1' } else { '0' }
        Start-CanvasClientService web
    } else {
    # 兜底自检：部分新装机器因 npm 漏装 optionalDependencies 原生包，Vite 会报
    # Cannot find module '../lightningcss.win32-x64-msvc.node'。启动前检查一次，缺失则自动补装。
    $webDir = Join-Path $root 'web'
    $nativeOk = $false
    Push-Location $webDir
    try {
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & $node -e "require('lightningcss'); require('@tailwindcss/oxide')" 2>$null
            if ($LASTEXITCODE -eq 0) { $nativeOk = $true }
        } finally { $ErrorActionPreference = $prevEap }
        if (-not $nativeOk) {
            Write-Host '   检测到前端原生样式依赖缺失，正在自动补装（约 15 秒）...' -ForegroundColor Yellow
            $npmCmd = Join-Path (Split-Path $node -Parent) 'npm.cmd'
            if (-not (Test-Path -LiteralPath $npmCmd)) { $npmCmd = 'npm.cmd' }
            $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
            $pkgs = @()
            foreach ($pair in @(
                @('lightningcss', "lightningcss-win32-$arch-msvc"),
                @('@tailwindcss/oxide', "@tailwindcss/oxide-win32-$arch-msvc")
            )) {
                $pkgJson = Join-Path $webDir "node_modules\$($pair[0])\package.json"
                if (Test-Path -LiteralPath $pkgJson) {
                    try {
                        $ver = (Get-Content -LiteralPath $pkgJson -Raw | ConvertFrom-Json).version
                        if ($ver) { $pkgs += "$($pair[1])@$ver" }
                    } catch { $pkgs += $pair[1] }
                }
            }
            if ($pkgs.Count -gt 0) {
                $prevEap2 = $ErrorActionPreference
                $ErrorActionPreference = 'Continue'
                try { & $npmCmd install --no-save --legacy-peer-deps --no-audit --no-fund @pkgs *> $null } finally { $ErrorActionPreference = $prevEap2 }
            }
        }
    } finally { Pop-Location }

    $web = Start-Process -FilePath $node -ArgumentList @("`"$root\web\node_modules\vite\bin\vite.js`"", '--host', '127.0.0.1', '--port', "$webPort", '--strictPort') -WorkingDirectory $webDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $state 'logs\web.log') -RedirectStandardError (Join-Path $state 'logs\web-error.log') -PassThru
    $web.Id | Set-Content (Join-Path $state 'web.pid')
    }
}
if (-not $CoreOnly) {
# 随包带的 Muse2API：装了就在后台一起拉起来，客户不用记着单独启动
$musePy = Join-Path $museHome 'venv\Scripts\python.exe'

# 一键更新只覆盖程序文件，不带 venv：从老版本升上来的机器上，muse2api 往往只有源码，
# 旧版 MuseCanvas 又被停用了，Muse 就整个用不了。这里缺运行环境就后台补齐，
# 不堵画布启动，也不用客户自己去点「一键安装」。
$museSetupScript = Join-Path $root 'tools\setup-muse.ps1'
$museVendorApp = Join-Path $root 'vendor\muse2api\app.py'
if (-not (Test-Path -LiteralPath $musePy) -and (Test-Path -LiteralPath $museVendorApp) -and (Test-Path -LiteralPath $museSetupScript)) {
    $setupLock = Join-Path $state 'logs\muse-setup.lock'
    $setupRunning = $false
    if (Test-Path -LiteralPath $setupLock) {
        try {
            $lockPid = [int]((Get-Content -LiteralPath $setupLock -Raw).Trim())
            if ($lockPid -gt 0 -and (Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) { $setupRunning = $true }
        } catch { }
    }
    if (-not $setupRunning) {
        try {
            $setupProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$museSetupScript`"", '-Destination', "`"$root`"", '-DataHome', "`"$museDataHome`"", '-Quiet'
            ) -WindowStyle Hidden -PassThru
            $setupProc.Id | Set-Content (Join-Path $state 'logs\muse-setup.lock')
            Write-Host '   正在后台准备 Muse 通道（首次约 1–2 分钟）。画布能先用豆包出图；准备好后到 Muse 面板点「重新检测」。' -ForegroundColor Gray
        } catch { }
    } else {
        Write-Host '   Muse 通道正在后台准备，稍等一会到 Muse 面板点「重新检测」。' -ForegroundColor Gray
    }
}

# 视频工具（镜头拆分 / 深度 / 超分 / 拆段复刻）要 Python + OpenCV + PySceneDetect + FFmpeg。
# 客户机器上这些通常没有，按钮点了就报错。第一次启动在后台装一次，装好写 video-tools.json，
# 之后画布直接读它，不再依赖系统 PATH 里的 python。
$videoToolsFile = Join-Path $state 'video-tools.json'
$videoSetupScript = Join-Path $root 'tools\setup-video.ps1'
if (-not (Test-Path -LiteralPath $videoToolsFile) -and (Test-Path -LiteralPath $videoSetupScript)) {
    $videoLock = Join-Path $state 'logs\video-setup.lock'
    $videoRunning = $false
    if (Test-Path -LiteralPath $videoLock) {
        try {
            $videoPid = [int]((Get-Content -LiteralPath $videoLock -Raw).Trim())
            if ($videoPid -gt 0 -and (Get-Process -Id $videoPid -ErrorAction SilentlyContinue)) { $videoRunning = $true }
        } catch { }
    }
    if (-not $videoRunning) {
        try {
            $videoProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$videoSetupScript`"", '-Destination', "`"$root`"", '-Quiet'
            ) -WindowStyle Hidden -PassThru
            $videoProc.Id | Set-Content (Join-Path $state 'logs\video-setup.lock')
            Write-Host '   正在后台准备视频处理组件（镜头拆分用到，首次约 1–3 分钟）。' -ForegroundColor Gray
        } catch { }
    }
}

# 语音输入：Chrome 的在线识别在国内连不上，启动时准备一次离线模型（约 42 MB）。
# 依赖视频工具那套 venv；没装好就等下次启动再补。
$asrModel = Join-Path $state 'asr\vosk-model-small-cn-0.22'
$asrScript = Join-Path $root 'tools\setup-asr.ps1'
$asrLock = Join-Path $state 'logs\asr-setup.lock'
if (-not (Test-Path -LiteralPath $asrModel) -and (Test-Path -LiteralPath $asrScript) -and (Test-Path -LiteralPath (Join-Path $state 'venvs\video\Scripts\python.exe'))) {
    $asrRunning = $false
    if (Test-Path -LiteralPath $asrLock) {
        try {
            $asrPid = [int]((Get-Content -LiteralPath $asrLock -Raw).Trim())
            if ($asrPid -gt 0 -and (Get-Process -Id $asrPid -ErrorAction SilentlyContinue)) { $asrRunning = $true }
        } catch { }
    }
    if (-not $asrRunning) {
        try {
            $asrProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
                '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$asrScript`"", '-Destination', "`"$root`"", '-Quiet'
            ) -WindowStyle Hidden -PassThru
            $asrProc.Id | Set-Content $asrLock
            Write-Host '   正在后台准备离线语音识别（首次约 1 分钟）。' -ForegroundColor Gray
        } catch { }
    }
}

# pip 升级大包（torch / scipy 这类）一旦中途被打断，会在 site-packages 里留下
# 「~ + 包名去掉首字母」的残留目录（实测 ~orch 白占 6.9GB）。
# 每次启动后台扫一遍：只删「正版包也存在」的残留，静默写日志，24 小时最多扫一次。
$pipCleanScript = Join-Path $root 'tools\clean-pip-remnants.ps1'
if (Test-Path -LiteralPath $pipCleanScript) {
    try {
        Start-Process -FilePath 'powershell.exe' -ArgumentList @(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$pipCleanScript`"", '-State', "`"$state`"", '-Apply', '-Quiet', '-ThrottleHours', '24'
        ) -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null
    } catch { }
}

# 端口以 .env 为准：18610 被别的程序占着时，画布会自动换到 18612 之类，
# 这里再写死 18610 就会启动到别人的端口上（起不来，或者干脆连到别人的服务）。
$musePort = 18610
if (Test-Path -LiteralPath $museEnvFile) {
    $musePortLine = Select-String -LiteralPath $museEnvFile -Pattern '^\s*MUSE2API_PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($musePortLine) { $musePort = [int]$musePortLine.Matches[0].Groups[1].Value }
}
$musePortBusy = $false
try { $musePortBusy = [bool](Get-NetTCPConnection -LocalPort $musePort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1) } catch { }
if ((Test-Path -LiteralPath $musePy) -and -not (Test-Endpoint "http://127.0.0.1:$musePort/healthz")) {
    if ($musePortBusy) {
        # 别偷偷连到别人的服务上：端口有人但不响应 Muse2API 的健康检查
        Write-Host "   $musePort 被别的程序占着，Muse 通道这次没启动。到画布顶部 Muse 面板点「停掉旧版，启用新通道」即可。" -ForegroundColor Yellow
    } else {
        try {
            $museProc = Start-Process -FilePath $musePy -ArgumentList @('-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', "$musePort") -WorkingDirectory $museHome -WindowStyle Hidden -PassThru
            $museProc.Id | Set-Content (Join-Path $state 'muse.pid')
        } catch { }
    }
}
}
for ($i = 0; $i -lt 200; $i++) {
    if ((Test-Endpoint "http://127.0.0.1:$agentPort/health") -and (Test-Endpoint "http://127.0.0.1:$webPort")) { break }
    # 服务一起来就能被探到，没必要每秒才看一次——更新后恢复的快慢主要差在这里
    Start-Sleep -Milliseconds 300
}
if (-not (Test-Endpoint "http://127.0.0.1:$webPort")) { throw "前端启动失败，请查看 $(Join-Path $state 'logs')" }
if (-not (Test-Endpoint "http://127.0.0.1:$agentPort/health")) { throw "画布 Agent 启动失败，请查看 $(Join-Path $state 'logs')" }

if ($client) {
    $status = Invoke-RestMethod -Uri "http://127.0.0.1:$webPort/update/status" -Proxy $null
    $version = (Get-Content -LiteralPath (Join-Path $root 'VERSION') -Raw).Trim()
    if ($status.bootVersion -ne $version -or $status.projectRoot -ne $root) { throw '当前端口仍在运行其他版本或目录的画布，未迁移任何旧文件。请关闭旧画布后再次启动。' }
    if ((Test-Path -LiteralPath (Join-Path $root 'web\src')) -or (Test-Path -LiteralPath (Join-Path $root 'canvas-agent\src'))) {
        try {
            & (Join-Path $root 'tools\verify-client.ps1') -Root $root -KeepLocalLauncher
            & (Join-Path $root 'tools\complete-client-migration.ps1') -Root $root
        } catch { Write-Warning "保留旧开发文件，未完成归档。$($_.Exception.Message)" }
    }
}

if (-not $NoBrowser) {
    $agentConfig = Get-Content (Join-Path $state 'agent\canvas-agent.json') -Raw | ConvertFrom-Json
    $url = "http://127.0.0.1:$webPort/canvas?mode=recent#agentUrl=" + [uri]::EscapeDataString($agentConfig.url) + '&agentToken=' + [uri]::EscapeDataString($agentConfig.token)

    $chrome = Get-Cfg 'chromePath' ''
    if (-not $chrome) {
        $chromeCandidates = @(
            (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')
        )
        $chrome = $chromeCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
    if (-not $chrome) { throw '找不到 Chrome 或 Edge，请先安装其中一个浏览器。' }

    # 画布专用浏览器配置：历史画布都存在这里，换掉会看起来像“画布全没了”
    $canvasProfile = Get-Cfg 'canvasProfile' ''
    if (-not $canvasProfile) {
        $knownProfile = 'D:\CodexOutputs\MuseCanvasData\browser-profiles\canvas'
        if (Test-Path -LiteralPath $knownProfile) { $canvasProfile = $knownProfile }
        else { $canvasProfile = Join-Path $state 'browser-profile' }
    }
    Start-Process -FilePath $chrome -ArgumentList @("--user-data-dir=`"$canvasProfile`"", '--no-first-run', '--no-default-browser-check', "`"$url`"")
}

$versionFile = Join-Path $root 'VERSION'
$productVersion = ''
if (Test-Path -LiteralPath $versionFile) { $productVersion = (Get-Content -LiteralPath $versionFile -Raw).Trim() }
if ($productVersion) { Write-Output "Infinite Canvas $productVersion is running: http://127.0.0.1:$webPort" }
else { Write-Output "Infinite Canvas is running: http://127.0.0.1:$webPort" }
