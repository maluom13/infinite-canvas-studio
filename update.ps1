param(
    [string]$Destination = '',
    [string]$Version = 'v0.24.75',
    [string]$FromZip = '',
    [switch]$Force,
    [switch]$NoStart,
    # 由画布后台调用时加这个：脚本会把自己重新拉成独立进程再干活
    [switch]$Background,
    # 内部用：已经转成独立进程了，避免无限自我重启
    [switch]$Detached
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# 没有控制台时，Start-Transcript 默认按 ASCII 落盘，中文会全变成问号。
# 先把输出编码定成 UTF-8，用户把 logs/update.log 发过来才能看懂。
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

# 一键更新时是画布在后台调用本脚本，没有控制台可看。把过程记下来，
# 出问题能查是卡在下载、解压还是覆盖。写入失败也不影响更新本身。
$transcriptOn = $false
try {
    $logDir = Join-Path $PSScriptRoot 'logs'
    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
    Start-Transcript -Path (Join-Path $logDir 'update.log') -Append -Force | Out-Null
    $transcriptOn = $true
} catch {
    # 有些受限环境不允许转录，忽略即可
}
$ProgressPreference = 'SilentlyContinue'

# Start-Transcript 在没有控制台时会把中文写成问号，而且改编码也不一定生效。
# 这里额外用 .NET 直接按 UTF-8 追加一份纯文本日志：logs/update.txt，
# 用户把文件发过来，下载失败、版本不符这类信息一眼能看懂。
$script:PlainLog = Join-Path $PSScriptRoot 'logs\update.txt'
# 日志按次追加，不清理的话会一直长。超过 300 KB 换一份 .old，保证最新这次完整。
try {
    if ((Test-Path -LiteralPath $script:PlainLog) -and ((Get-Item -LiteralPath $script:PlainLog).Length -gt 300KB)) {
        Move-Item -LiteralPath $script:PlainLog -Destination "$($script:PlainLog).old" -Force
    }
} catch { }
function Add-PlainLog([string]$level, [string]$text) {
    try {
        $dir = Split-Path -Parent $script:PlainLog
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $line = "{0} [{1}] {2}" -f (Get-Date).ToString('yyyy-MM-dd HH:mm:ss'), $level, $text
        [System.IO.File]::AppendAllText($script:PlainLog, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false)))
    } catch { }
}
function Write-Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan; Add-PlainLog 'STEP' $text }
function Write-Ok($text) { Write-Host "  [通过] $text" -ForegroundColor Green; Add-PlainLog 'OK' $text }
function Write-Warn2($text) { Write-Host "  [注意] $text" -ForegroundColor Yellow; Add-PlainLog 'WARN' $text }
function Write-Bad($text) { Write-Host "  [失败] $text" -ForegroundColor Red; Add-PlainLog 'FAIL' $text }

# ---------------------------------------------------------------------------
# 0. 先脱离画布进程树
#
# 更新要杀掉画布的服务进程，而本脚本是画布启动的子进程。父进程被 taskkill 时，
# 共享同一控制台/作业对象的子进程会跟着退出 —— 日志就停在「停止正在运行的服务」，
# 文件没覆盖、服务也没起来。这里用 WMI 把自己重新拉一遍：新进程的父进程是
# WmiPrvSE，画布怎么死都影响不到它。WMI 不可用就退回当前进程继续跑（老行为）。
# ---------------------------------------------------------------------------
if ($Background -and -not $Detached) {
    $self = (Get-Process -Id $PID).Path
    if (-not $self) { $self = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe' }
    $childArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Destination', "`"$Destination`"", '-Force', '-Version', $Version, '-Detached')
    if ($NoStart) { $childArgs += '-NoStart' }
    if ($FromZip) { $childArgs += @('-FromZip', "`"$FromZip`"") }
    try {
        $spawned = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "$self $($childArgs -join ' ')" }
        if ($spawned.ReturnValue -eq 0) {
            Write-Host "更新已在后台继续（PID $($spawned.ProcessId)），窗口可以关掉。" -ForegroundColor Gray
            Add-PlainLog 'OK' "更新已转入独立进程 PID $($spawned.ProcessId)"
            exit 0
        }
    } catch { }
    Add-PlainLog 'WARN' '无法转独立进程（WMI 不可用），在当前进程里继续'
}

Write-Host ''
Write-Host "无限画布 · 一键更新到 $Version" -ForegroundColor White
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host '这个脚本只做一件事：把程序文件换成新版。' -ForegroundColor DarkGray
Write-Host '不会动你的配置（canvas.config.json）和数据目录，作品和登录态都保留。' -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# 1. 找到程序目录
# ---------------------------------------------------------------------------
Write-Step '确认程序目录'

if (-not $Destination) {
    # 优先问正在运行的服务：它自己知道程序在哪，比让人去找目录可靠
    $ports = @(3010)
    $cfgPath = Join-Path $PSScriptRoot 'canvas.config.json'
    if (Test-Path -LiteralPath $cfgPath) {
        try {
            $cfg = Get-Content -LiteralPath $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cfg.webPort) { $ports = @([int]$cfg.webPort) + $ports | Select-Object -Unique }
        } catch { }
    }
    foreach ($port in $ports) {
        try {
            $probe = Invoke-RestMethod -Uri "http://127.0.0.1:$port/muse/version" -TimeoutSec 5
            if ($probe.projectRoot -and (Test-Path -LiteralPath (Join-Path $probe.projectRoot 'VERSION'))) {
                $Destination = $probe.projectRoot
                Write-Ok "从运行中的服务读到程序目录：$Destination"
                break
            }
        } catch { }
    }
}
if (-not $Destination) {
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'VERSION')) { $Destination = $PSScriptRoot }
}
# 服务没在跑、脚本又是从网上下到 TEMP 里执行的（常态），只能自己找。
# 先试常见目录名，再扫非系统盘根下的一层子目录（只看 VERSION，不深扫，很快）。
if (-not $Destination) {
    Write-Host '  服务没在运行，正在本机查找程序目录…' -ForegroundColor Gray
    $found = @()
    # 必扫的名字（bootstrap 默认目录名等）
    $names = @('LingJingCanvas', 'InfiniteCanvas', 'infinite-canvas', '灵境画布', '无限画布')
    $roots = @()
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        if ($drive.Root -and (Test-Path -LiteralPath $drive.Root)) { $roots += $drive.Root }
    }
    # 程序默认装在非系统盘，先扫它们，避免扫描预算被 C 盘耗光
    $roots = @($roots | Where-Object { $_ -notmatch '^[Cc]:' }) + @($roots | Where-Object { $_ -match '^[Cc]:' })
    foreach ($root in $roots) {
        foreach ($name in $names) {
            $candidate = Join-Path $root $name
            if (Test-Path -LiteralPath (Join-Path $candidate 'VERSION')) { $found += $candidate }
        }
    }
    # 还没找到：浅递归找名字像本程序的目录（跳过系统和大目录，最多看 3000 个，找到即停）
    if (-not $found) {
        $skip = @('Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '$Recycle.Bin', 'System Volume Information', 'node_modules', '.git', 'AppData', 'Recovery', 'PerfLogs', 'MSOCache')
        $pattern = '(?i)canvas|lingjing|灵境|无限|画布'
        $budget = 3000
        $walker = {
            param($dir, $depth)
            if ($depth -gt 3 -or $script:found.Count -gt 0 -or $script:budget -le 0) { return }
            try {
                foreach ($child in (Get-ChildItem -LiteralPath $dir -Directory -ErrorAction SilentlyContinue)) {
                    $script:budget--
                    if ($script:budget -le 0 -or $script:found.Count -gt 0) { return }
                    if ($skip -contains $child.Name) { continue }
                    if (Test-Path -LiteralPath (Join-Path $child.FullName 'VERSION')) {
                        if ($child.Name -match $pattern) { $script:found += $child.FullName; return }
                    }
                    if ($child.Name -match $pattern -or $depth -lt 2) { & $walker $child.FullName ($depth + 1) }
                }
            } catch { }
        }
        $script:found = @()
        $script:budget = $budget
        foreach ($root in $roots) { & $walker $root 0 }
        $found = $script:found
    }
    # 必须强制成数组：只有一个结果时 Select-Object 会返回标量字符串，
    # 后面 $found[0] 就会取到第一个字符（曾因此把 "D:\..." 变成 "D"）。
    $found = @($found | Select-Object -Unique)
    if ($found.Count -eq 1) {
        $Destination = $found[0]
        Write-Ok "已找到程序目录：$Destination"
    } elseif ($found.Count -gt 1) {
        Write-Warn2 "找到多个可能是程序目录的位置："
        $found | ForEach-Object { Write-Host "    $_" -ForegroundColor Gray }
        # 优先带 canvas.config.json 的那个（真正的运行目录）
        $withConfig = $found | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'canvas.config.json') } | Select-Object -First 1
        $Destination = if ($withConfig) { $withConfig } else { $found[0] }
        Write-Ok "选用：$Destination"
        Write-Host '  如果不是这个目录，重跑时加 -Destination "正确路径"' -ForegroundColor Gray
    }
}
if (-not $Destination) {
    Write-Bad '找不到程序目录。'
    Write-Host ''
    Write-Host '  两种办法：' -ForegroundColor Gray
    Write-Host '   1) 先把画布打开（桌面「无限画布」），再运行本脚本——它会自己问运行中的服务' -ForegroundColor Gray
    Write-Host '   2) 直接指定目录，例如：' -ForegroundColor Gray
    Write-Host '      u.ps1 -Destination "D:\LingJingCanvas"' -ForegroundColor Gray
    Write-Host '  不知道装在哪：打开 桌面「无限画布」→ 画布右上角版本号弹窗里显示程序目录' -ForegroundColor Gray
    exit 1
}
$Destination = [System.IO.Path]::GetFullPath($Destination)

if (-not (Test-Path -LiteralPath (Join-Path $Destination 'VERSION'))) {
    Write-Bad "$Destination 不像是程序目录（里面没有 VERSION 文件）。"
    exit 1
}
if (Test-Path -LiteralPath (Join-Path $Destination '.git')) { throw '此目录为开发工作区，不允许用客户端安装包覆盖。请使用独立安装目录。' }
Write-Ok "程序目录：$Destination"

$current = (Get-Content -LiteralPath (Join-Path $Destination 'VERSION') -Raw).Trim()
Write-Host "  当前版本：$current    目标版本：$Version" -ForegroundColor Gray

if ($current -eq $Version -and -not $Force) {
    Write-Host ''
    Write-Ok "已经是 $Version，不需要更新。"
    Write-Host '  如果确实要重装同一版本，加 -Force 再运行。' -ForegroundColor Gray
    exit 0
}

# 程序文件已经是目标版本（常见于：上次更新已经把文件换好，但服务没重启；
# 或者用户点了「修复」）。这时再去下一遍 6 MB 完全没有意义 —— 正是「点了更新一直转圈」的来源。
# 直接跳到停服务 / 起服务，几秒钟就能把新文件跑起来。
$skipInstall = $false
if ($current -eq $Version -and $Force) {
    $skipInstall = $true
    Write-Ok "程序文件已经是 $Version，跳过下载与覆盖，只重启服务"
}

# ---------------------------------------------------------------------------
# 2. 下载
# ---------------------------------------------------------------------------
if (-not $skipInstall) {
Write-Step '下载新版文件'

$repo = 'maluom13/infinite-canvas-studio'
$asset = "lingjing-canvas-update-$Version.zip"
$releaseUrl = "https://github.com/$repo/releases/download/$Version/$asset"
$tagUrl = "https://github.com/$repo/archive/refs/tags/$Version.zip"
# 优先使用官方发布附件。客户端版标签归档也是预编译版。
$urls = @(
    @{ Url = $releaseUrl; Timeout = 35 },
    @{ Url = $tagUrl; Timeout = 35 }
)

$work = Join-Path $env:TEMP ("canvas-update-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work -Force | Out-Null
$zip = Join-Path $work 'release.zip'
$downloaded = $false

# 优先读取 Windows 系统代理（兼容 Clash / v2rayN / iKuuu 等任意自定义端口），再试环境变量和常见端口。
function Find-DownloadProxy {
    $candidates = @()
    try {
        $inet = Get-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings' -ErrorAction SilentlyContinue
        if ($inet -and $inet.ProxyEnable -eq 1 -and $inet.ProxyServer) {
            $rawProxy = [string]$inet.ProxyServer
            if ($rawProxy -match 'https=([^;]+)') { $rawProxy = $Matches[1] }
            elseif ($rawProxy -match 'http=([^;]+)') { $rawProxy = $Matches[1] }
            else { $rawProxy = ($rawProxy -split ';')[0] }
            $rawProxy = $rawProxy.Trim()
            if ($rawProxy) {
                if ($rawProxy -notmatch '^https?://') { $rawProxy = "http://$rawProxy" }
                $candidates += $rawProxy
            }
        }
    } catch { }
    foreach ($name in @('HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy')) {
        $value = [Environment]::GetEnvironmentVariable($name)
        if ($value) { $candidates += $value }
    }
    $candidates += @('http://127.0.0.1:7897', 'http://127.0.0.1:7890', 'http://127.0.0.1:10808', 'http://127.0.0.1:10809', 'http://127.0.0.1:1080')
    foreach ($candidate in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
        try {
            $request = [System.Net.HttpWebRequest]::Create('https://github.com/')
            $request.Proxy = New-Object System.Net.WebProxy($candidate)
            $request.Method = 'HEAD'
            $request.Timeout = 2500
            $response = $request.GetResponse()
            $response.Close()
            return $candidate
        } catch { }
    }
    return ''
}

$downloadProxy = ''
if (-not $FromZip) {
    Write-Host '  检测可用下载线路…' -NoNewline -ForegroundColor Gray
    $downloadProxy = Find-DownloadProxy
    if ($downloadProxy) {
        Write-Host " 走代理 $downloadProxy" -ForegroundColor Green
        Add-PlainLog 'OK' "下载使用代理：$downloadProxy"
    } else {
        Write-Host ' 直连' -ForegroundColor Gray
        Add-PlainLog 'WARN' '没有找到可用代理，按直连下载'
    }
}

if ($FromZip) {
    # 已经用 U 盘/聊天工具把 ZIP 传过来了，或者画布在打开版本弹窗时就提前下载好了，直接用，不联网
    if (-not (Test-Path -LiteralPath $FromZip)) {
        Write-Bad "指定的 ZIP 不存在：$FromZip"
        exit 1
    }
    $fromSize = (Get-Item -LiteralPath $FromZip).Length
    if ($fromSize -lt 200000) {
        Write-Warn2 "本地 ZIP 只有 $([math]::Round($fromSize/1KB)) KB，不像完整安装包，改用网络下载"
    } else {
        Copy-Item -LiteralPath $FromZip -Destination $zip -Force
        Write-Ok ("使用已下载的安装包（{0:N1} MB），跳过下载" -f ($fromSize / 1MB))
        $downloaded = $true
    }
}

$curlExe = (Get-Command curl.exe -ErrorAction SilentlyContinue).Source
$index = 0
foreach ($item in $urls) {
    if ($downloaded) { break }
    $index++
    $hostName = ([Uri]$item.Url).Host
    Write-Host ("  尝试 {0}/{1}  {2} ..." -f $index, $urls.Count, $hostName) -NoNewline -ForegroundColor Gray
    Add-PlainLog 'STEP' ("下载 {0}/{1}：{2}" -f $index, $urls.Count, $hostName)
    try {
        if ($curlExe) {
            $curlArgs = @('-fSL', '--silent', '--connect-timeout', '6', '--max-time', "$($item.Timeout)", '-o', $zip)
            # 访问 GitHub 时沿用探测到的代理
            if ($downloadProxy -and $hostName -eq 'github.com') { $curlArgs += @('--proxy', $downloadProxy) }
            $curlArgs += $item.Url
            & $curlExe @curlArgs 2>$null
            $ok = ($LASTEXITCODE -eq 0)
        } else {
            $ProgressPreference = 'SilentlyContinue'
            $params = @{ Uri = $item.Url; OutFile = $zip; TimeoutSec = $item.Timeout; UseBasicParsing = $true }
            if ($downloadProxy -and $hostName -eq 'github.com') { $params.Proxy = $downloadProxy }
            Invoke-WebRequest @params
            $ok = $true
        }
        if ($ok -and (Test-Path -LiteralPath $zip) -and ((Get-Item -LiteralPath $zip).Length -gt 200000)) {
            Write-Host ' 成功' -ForegroundColor Green
            $downloaded = $true
        } else {
            Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
            Write-Host ' 不通，换下一个' -ForegroundColor DarkGray
        }
    } catch {
        Remove-Item -LiteralPath $zip -Force -ErrorAction SilentlyContinue
        Write-Host ' 不通' -ForegroundColor DarkGray
    }
}

if (-not $downloaded) {
    Write-Bad '所有下载源都失败。'
    Write-Host ''
    Write-Host '  这说明这台机器访问不了 GitHub。可以：' -ForegroundColor Gray
    Write-Host '   1) 换网络（手机热点）后重跑本脚本' -ForegroundColor Gray
    Write-Host '   2) 在能上网的电脑下载后，用 U 盘/微信把 ZIP 传过来：' -ForegroundColor Gray
    Write-Host "      https://github.com/$repo/archive/refs/tags/$Version.zip" -ForegroundColor Gray
    Write-Host '   3) 把 ZIP 放到任意目录，然后运行：' -ForegroundColor Gray
    Write-Host "      .\update.ps1 -Destination `"$Destination`" -FromZip `"<ZIP 路径>`"" -ForegroundColor Gray
    if ($work -and (Test-Path -LiteralPath $work)) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
    exit 1
}
Write-Ok ("已下载 {0:N1} MB" -f ((Get-Item -LiteralPath $zip).Length / 1MB))
}

# ---------------------------------------------------------------------------
# 3. 解压并核对版本
# ---------------------------------------------------------------------------
if (-not $skipInstall) {
Write-Step '解压并核对版本'

$unpack = Join-Path $work 'unpack'
try {
    # Expand-Archive 在 PowerShell 5.1 里是逐文件走管道，779 个文件要 2 秒以上；
    # .NET 的 ZipFile 直接解，通常 1 秒内完成。
    Add-Type -AssemblyName System.IO.Compression.FileSystem -ErrorAction SilentlyContinue
    New-Item -ItemType Directory -Path $unpack -Force | Out-Null
    [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $unpack)
} catch {
    try {
        # .NET 解压失败（老系统缺程序集、目录已存在等）再退回系统命令
        if (Test-Path -LiteralPath $unpack) { Remove-Item -LiteralPath $unpack -Recurse -Force -ErrorAction SilentlyContinue }
        Expand-Archive -LiteralPath $zip -DestinationPath $unpack -Force
    } catch {
        Write-Bad "解压失败：$($_.Exception.Message)"
        exit 1
    }
}

$root = Get-ChildItem -LiteralPath $unpack -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'VERSION') } | Select-Object -First 1
if (-not $root) {
    Write-Bad '解压出来的内容里没有 VERSION 文件，包可能不完整。'
    exit 1
}
$newVersion = (Get-Content -LiteralPath (Join-Path $root.FullName 'VERSION') -Raw).Trim()
if ($newVersion -ne $Version) {
    Write-Bad "包里是 $newVersion，不是要更新的 $Version，已中止。"
    exit 1
}
if (Test-Path -LiteralPath (Join-Path $Destination 'client-files.json')) {
    & (Join-Path $Destination 'tools\verify-client.ps1') -Root $root.FullName
}
Write-Ok "包内版本核对一致：$newVersion"
}

# ---------------------------------------------------------------------------
# 4. 停止服务
# ---------------------------------------------------------------------------
Write-Step '停止正在运行的服务'

# 不能直接调 Stop-InfiniteCanvas.ps1：它对 web 进程用 taskkill /T，
# 会连着把本更新进程一起杀掉（本进程是它的子进程），结果就是「下载完就没下文」。
# 这里只结束 web 主进程（不带 /T），本进程因此能活下来继续覆盖文件；
# agent 不是本进程的祖先，照常用 /T 连子进程一起收掉。
$stateDir = $env:CANVAS_DATA_ROOT
if (-not $stateDir) {
    $canvasConfig = Join-Path $Destination 'canvas.config.json'
    if (Test-Path -LiteralPath $canvasConfig) {
        try { $stateDir = (Get-Content -LiteralPath $canvasConfig -Raw -Encoding UTF8 | ConvertFrom-Json).stateDir } catch { }
    }
}
if (-not $stateDir) {
    if (Test-Path -LiteralPath 'D:\CodexData\.codex\infinite-canvas') { $stateDir = 'D:\CodexData\.codex\infinite-canvas' }
    else { $stateDir = Join-Path $env:LOCALAPPDATA 'InfiniteCanvas' }
}

$stopped = 0
foreach ($name in @('web', 'agent')) {
    $pidFile = Join-Path $stateDir "$name.pid"
    if (-not (Test-Path -LiteralPath $pidFile)) { continue }
    $servicePid = 0
    try { $servicePid = [int]((Get-Content -LiteralPath $pidFile -Raw).Trim()) } catch { }
    if ($servicePid -gt 0) {
        $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$servicePid" -ErrorAction SilentlyContinue
        # 只结束本程序目录下的进程，避免 PID 复用时误杀别的程序
        if ($proc -and $proc.CommandLine -and $proc.CommandLine.Contains($Destination)) {
            if ($name -eq 'web') { & taskkill.exe /PID $servicePid /F | Out-Null }
            else { & taskkill.exe /PID $servicePid /T /F | Out-Null }
            $stopped++
        }
    }
    Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
}
# pid 文件也可能不准：手动杀过进程、或启动脚本没写成功，都会剩下一个占着端口的旧服务。
# 以前只有「一个都没停掉」时才按端口找，结果 pid 文件指向 agent 时，web 老进程活得好好的，
# 覆盖完文件跑的还是旧代码 —— 这就是「更新了但版本号没变」的根因。现在每次都按端口兜底。
$webPort = 3010
$agentPort = 17381
$canvasConfig = Join-Path $Destination 'canvas.config.json'
if (Test-Path -LiteralPath $canvasConfig) {
    try {
        $cfg = Get-Content -LiteralPath $canvasConfig -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfg.webPort) { $webPort = [int]$cfg.webPort }
        if ($cfg.agentPort) { $agentPort = [int]$cfg.agentPort }
    } catch { }
}
foreach ($port in @($webPort, $agentPort)) {
    $conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $conn) { continue }
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)" -ErrorAction SilentlyContinue
    if (-not $proc -or -not $proc.CommandLine) { continue }
    # 命令行可能只有相对路径（例如从 web 目录里 node node_modules/vite/...），
    # 所以除了程序目录，还认 vite / canvas-agent 这两个特征，否则永远匹配不到。
    $belongs = $proc.CommandLine.Contains($Destination) -or ($port -eq $webPort -and $proc.CommandLine -match 'vite') -or ($port -eq $agentPort -and $proc.CommandLine -match 'canvas-agent')
    if (-not $belongs) { continue }
    if ($port -eq $webPort) { & taskkill.exe /PID $conn.OwningProcess /F | Out-Null }
    else { & taskkill.exe /PID $conn.OwningProcess /T /F | Out-Null }
    $stopped++
}

# 等端口真的空出来再往下走：Start-InfiniteCanvas.ps1 发现 3010 还被占着就不会起新进程，
# 于是「更新完了但版本没变」。
for ($i = 0; $i -lt 20; $i++) {
    $busy = Get-NetTCPConnection -LocalPort $webPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $busy) { break }
    Start-Sleep -Milliseconds 500
}

Start-Sleep -Seconds 2
if ($stopped -gt 0) { Write-Ok "已停止 $stopped 个服务进程" } else { Write-Warn2 '没有找到在运行的服务，直接覆盖' }

# ---------------------------------------------------------------------------
# 5. 覆盖程序文件
# ---------------------------------------------------------------------------
Write-Step '覆盖程序文件'
if (-not $skipInstall) {

# /XF 只保留用户配置和入口批处理。
# update.ps1 必须一起覆盖：以前把它排除掉，导致更新器的修复永远到不了老用户机器上
# （脚本运行时已经整份读进内存，覆盖它不会影响当前这次更新）。
$rcArgs = @(
    $root.FullName, $Destination,
    '/E', '/MT:8', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
    '/XF', 'canvas.config.json', 'update.cmd'
)
# 不用 Start-Process：机器上同时存在 HTTPS_PROXY 与 https_proxy 时，
# Start-Process 重建环境块会抛“字典中已添加关键字”，导致复制根本没执行。
& robocopy.exe @rcArgs | Out-Null
$rcCode = $LASTEXITCODE
if ($rcCode -lt 8) {
    Write-Ok "已覆盖（robocopy 退出码 $rcCode）"
} else {
    Write-Bad "覆盖时有文件失败（robocopy 退出码 $rcCode）"
    exit 1
    Write-Host '  常见原因：文件正被占用。重启电脑后再跑一次通常就好了。' -ForegroundColor Gray
}

$after = (Get-Content -LiteralPath (Join-Path $Destination 'VERSION') -Raw).Trim()
if ($after -eq $Version) {
    Write-Ok "程序目录的 VERSION 已是 $after"
} else {
    Write-Warn2 "程序目录的 VERSION 是 $after，与目标 $Version 不一致"
}

}

# ---------------------------------------------------------------------------
# 5.2 同步 Muse2API 程序文件
# vendor\muse2api 会随版本更新，但运行目录 muse2api 只在首次安装 / 修复时被拷贝一次。
# 结果：Muse 的修复（比如 /v1/videos 接受 multipart）到不了客户机器，拆段复刻提交一直 422。
# 这里每次更新都同步一遍程序文件，只跳过 .env / data / venv / 日志。
# ---------------------------------------------------------------------------
$vendorMuse = Join-Path $Destination 'vendor\muse2api'
$runtimeMuse = Join-Path $Destination 'muse2api'
if ((Test-Path -LiteralPath (Join-Path $vendorMuse 'app.py')) -and (Test-Path -LiteralPath (Join-Path $runtimeMuse 'app.py'))) {
    # 先停掉 Muse，否则它内存里还是旧代码
    $musePidFile = Join-Path $stateDir 'muse.pid'
    if (Test-Path -LiteralPath $musePidFile) {
        $musePid = 0
        try { $musePid = [int]((Get-Content -LiteralPath $musePidFile -Raw).Trim()) } catch { }
        if ($musePid -gt 0) {
            $museProc = Get-CimInstance Win32_Process -Filter "ProcessId=$musePid" -ErrorAction SilentlyContinue
            if ($museProc -and $museProc.CommandLine -match 'uvicorn') {
                & taskkill.exe /PID $musePid /T /F | Out-Null
                Write-Ok '已停止 Muse 服务（程序文件有更新）'
            }
        }
    }
    & robocopy.exe $vendorMuse $runtimeMuse /E /NFL /NDL /NJH /NJS /NP /XF .env /XD data venv __pycache__ logs | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'Muse2API 程序文件同步失败' }
    Write-Ok 'Muse2API 程序文件已同步（数据与 venv 未动）'
}

# ---------------------------------------------------------------------------
# 5.1 重建 canvas-agent
# 更新包只带源码，不带 dist（构建产物不入库）。以前更新完只覆盖源码、不重建，
# 于是 canvas-agent 的修复永远到不了客户机器上——只有前端（web/local 插件）会生效。
# 这里用客户机自己的 Node 跑 tsc，不依赖 npm 是否在 PATH 里。
# ---------------------------------------------------------------------------
if (-not $skipInstall -and (Test-Path -LiteralPath (Join-Path $Destination 'client-files.json'))) {
    & (Join-Path $Destination 'tools\verify-client.ps1') -Root $Destination -KeepLocalLauncher
    Write-Ok '预编译客户端已校验，无需重新编译'
    # 正常更新由新版服务在启动时异步完成。显式不启动时在这里处理，避免遗漏。
    if ($NoStart) {
        Write-Step '检查豆包组件（缺少运行环境时会尝试安装 Python 3.12）'
        $data = $stateDir
        $configPath = Join-Path $Destination 'canvas.config.json'
        if (Test-Path -LiteralPath $configPath) {
            try {
                $configuredState = (Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json).stateDir
                if ($configuredState) { $data = $configuredState }
            } catch { }
        }
        try {
            & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File (Join-Path $Destination 'tools\setup-doubao.ps1') -State $data -Automatic -InstallPython
            if ($LASTEXITCODE -eq 0) { Write-Ok '豆包驱动检查通过' }
            else { Write-Warn2 '豆包组件尚未就绪，请检查网络和系统权限。下次正常启动画布时会自动检查。' }
        } catch { Write-Warn2 '无法启动豆包组件检查。下次正常启动画布时会自动检查。' }
    } else {
        Write-Ok '新版画布启动后会在后台自动检查豆包组件，缺少运行环境时会尝试安装 Python 3.12。'
    }
} elseif (-not $skipInstall) {
Write-Step '重建本地 Agent'

$agentRoot = Join-Path $Destination 'canvas-agent'
$agentDist = Join-Path $agentRoot 'dist\index.js'
$agentTsc = Join-Path $agentRoot 'node_modules\typescript\bin\tsc'
$nodeExe = ''
$configFile = Join-Path $Destination 'canvas.config.json'
if (Test-Path -LiteralPath $configFile) {
    try { $nodeExe = [string](Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json).nodePath } catch { $nodeExe = '' }
}
if (-not $nodeExe -or -not (Test-Path -LiteralPath $nodeExe)) {
    $nodeCmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($nodeCmd) { $nodeExe = $nodeCmd.Source }
}
if (-not (Test-Path -LiteralPath $agentTsc)) {
    Write-Warn2 '缺少 canvas-agent 的编译依赖（node_modules），跳过重建；Agent 异常时请在该目录执行 npm install 后重试'
} elseif (-not $nodeExe) {
    Write-Warn2 '没有找到 Node，跳过 Agent 重建；Agent 可能仍是旧逻辑'
} else {
    Push-Location $agentRoot
    try {
        & $nodeExe $agentTsc -p tsconfig.json 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $agentDist)) { Write-Ok 'Agent 已按新源码重建' }
        else { Write-Warn2 "Agent 重建失败（tsc 退出码 $LASTEXITCODE），启动后可能仍是旧逻辑" }
    } finally { Pop-Location }
}
}

# ---------------------------------------------------------------------------
# 6. 刷新桌面快捷方式图标
# 老版本用的是 PowerShell 默认蓝色图标，桌面上旁边若还有别的软件（常见是橙色小机器人），
# 客户容易点错、点到别人的东西上去。这里把已有的快捷方式换成品牌图标。
# ---------------------------------------------------------------------------
Write-Step '刷新桌面快捷方式'
try {
    $icon = Join-Path $Destination 'assets\lingjing.ico'
    $stopIcon = Join-Path $Destination 'assets\lingjing-stop.ico'
    if (-not (Test-Path -LiteralPath $stopIcon)) { $stopIcon = $icon }
    if (Test-Path -LiteralPath $icon) {
        $shell = New-Object -ComObject WScript.Shell
        $desktops = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ }
        $fixed = 0
        foreach ($desk in $desktops) {
            $mainLnk = Join-Path $desk '无限画布.lnk'
            if (Test-Path -LiteralPath $mainLnk) {
                $lnk = $shell.CreateShortcut($mainLnk)
                $lnk.IconLocation = "$icon,0"
                $lnk.Description = '灵境画布 · AI 内容生产与自动发布'
                $lnk.Save()
                $fixed++
            }
            $stopLnk = Join-Path $desk '无限画布 - 停止.lnk'
            if (Test-Path -LiteralPath $stopLnk) {
                $lnk = $shell.CreateShortcut($stopLnk)
                $lnk.IconLocation = "$stopIcon,0"
                $lnk.Save()
                $fixed++
            }
        }
        if ($fixed -gt 0) { Write-Ok "已更新 $fixed 个桌面快捷方式的图标" }
        else { Write-Host '  桌面没有找到快捷方式，跳过（不影响使用）' -ForegroundColor Gray }
    } else {
        Write-Host '  包里没有图标文件，保留原来的图标' -ForegroundColor Gray
    }
} catch {
    Write-Warn2 "刷新图标失败：$($_.Exception.Message)。不影响使用。"
}

# ---------------------------------------------------------------------------
# 7. 启动
# ---------------------------------------------------------------------------
if (-not $NoStart) {
    Write-Step '启动'
    $startScript = Join-Path $Destination 'Start-InfiniteCanvas.ps1'
    if (Test-Path -LiteralPath $startScript) {
        try {
            # 不要同步等它：启动脚本要拉 web / agent / Muse，慢的时候能拖几分钟，
            # 卡在这里更新日志就停在「启动」，界面以为失败。发出去，下面按 /update/status 判结果。
            $started = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$startScript`"", '-NoBrowser') -WindowStyle Hidden -PassThru
            Add-PlainLog 'OK' "已请求启动服务（PID $($started.Id)）"
        } catch {
            Write-Warn2 "自动启动失败：$($_.Exception.Message)。请点桌面「无限画布」启动。"
        }
    } else {
        Write-Warn2 '没找到启动脚本，请点桌面「无限画布」'
    }

    # 启动后确认跑起来的确实是新版本。
    # 只换了文件、旧进程还在时，页面看起来还是旧的——这是「更新了但没生效」最常见的原因，
    # 必须在这里说清楚，而不是让用户自己去猜。
    $probePort = if ($webPort) { $webPort } else { 3010 }
    $running = ''
    for ($i = 0; $i -lt 45; $i++) {
        Start-Sleep -Seconds 1
        try {
            $status = Invoke-RestMethod -Uri "http://127.0.0.1:$probePort/update/status" -TimeoutSec 3
            if ($status.bootVersion) { $running = [string]$status.bootVersion; break }
        } catch { }
    }
    if ($running -eq $Version) {
        Write-Ok "服务已重启，当前运行 $running"
    } elseif ($running) {
        Write-Warn2 "文件已是 $Version，但运行中的进程还是 $running。请再点一次更新，或手动重启程序。"
    } else {
        Write-Warn2 "更新完成，但服务没有响应，请点桌面「无限画布」启动。"
    }
}

if ($work -and (Test-Path -LiteralPath $work)) {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host "更新完成：$current → $Version" -ForegroundColor White
Add-PlainLog 'OK' "更新完成：$current → $Version"
Write-Host '  验证：浏览器打开 http://127.0.0.1:3010/muse/version' -ForegroundColor Gray
Write-Host "  看 version 是不是 $Version" -ForegroundColor Gray
Write-Host '  你的配置和作品都没有动过。' -ForegroundColor Gray
Write-Host ''

if ($transcriptOn) { try { Stop-Transcript | Out-Null } catch { } }
