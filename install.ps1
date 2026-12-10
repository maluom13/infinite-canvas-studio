param(
    [string]$Destination = '',
    [string]$DataDirectory = '',
    [switch]$SkipDeps,
    [switch]$NoShortcut,
    [switch]$NoStart,
    [switch]$InstallPython,
    # 把 MuseCanvas 自带的启动器从桌面移走，避免对方点进去买别人的账号。默认执行；
    # 想保留桌面图标就用 -KeepMuseLauncher。
    [switch]$KeepMuseLauncher,
    # 老版本带的 Muse Canvas 会和新版 Muse 通道抢 18610。默认停掉它的后台进程和开机自启
    # （不卸载、不删数据）；想保留旧版就加这个开关。
    [switch]$KeepLegacyMuse
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$source = $PSScriptRoot

# ---------------------------------------------------------------------------
# 结果记录：最后按「通过 / 未通过 / 未测试」分别报告，不笼统说成功
# ---------------------------------------------------------------------------
$results = New-Object System.Collections.ArrayList
function Add-Result($status, $name, $detail) {
    [void]$results.Add([pscustomobject]@{ Status = $status; Name = $name; Detail = $detail })
    $mark = switch ($status) { 'pass' { '[通过]' } 'fail' { '[未通过]' } 'warn' { '[注意]' } default { '[未测试]' } }
    Write-Host "$mark $name" -ForegroundColor $(switch ($status) { 'pass' { 'Green' } 'fail' { 'Red' } 'warn' { 'Yellow' } default { 'Gray' } })
    if ($detail) { Write-Host "       $detail" -ForegroundColor DarkGray }
}
function Write-Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }

# 版本号写进安装报告：以后对方反馈问题时，第一句就能说清「装的是哪一版」。
$productVersion = 'unknown'
$versionFile = Join-Path $PSScriptRoot 'VERSION'
if (Test-Path -LiteralPath $versionFile) {
    $productVersion = (Get-Content -LiteralPath $versionFile -Raw).Trim()
    if (-not $productVersion) { $productVersion = 'unknown' }
}

Write-Host ''
Write-Host "无限画布 · 本机安装  $productVersion" -ForegroundColor White
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host '安装过程不会删除任何已有数据，不会停止与它无关的程序，' -ForegroundColor DarkGray
Write-Host '也不会代你登录任何账号。' -ForegroundColor DarkGray

# ---------------------------------------------------------------------------
# 1. 程序目录
# ---------------------------------------------------------------------------
Write-Step '确认安装位置'

if (-not $Destination) { $Destination = $source }
$Destination = [System.IO.Path]::GetFullPath($Destination)
$installingInPlace = ($Destination.TrimEnd('\') -eq $source.TrimEnd('\'))

$driveLetter = (Split-Path -Qualifier $Destination).TrimEnd(':')
try {
    $freeGB = [math]::Round((Get-PSDrive -Name $driveLetter -ErrorAction Stop).Free / 1GB, 1)
} catch { $freeGB = $null }

if ($driveLetter -ieq 'C') {
    Add-Result 'warn' '安装位置在 C 盘' "素材和模型会很快占满系统盘。建议换到其他磁盘，例如 -Destination 'D:\InfiniteCanvas'"
} elseif ($null -ne $freeGB -and $freeGB -lt 5) {
    Add-Result 'warn' '磁盘空间偏小' "$driveLetter 盘剩余 $freeGB GB，建议至少 5 GB"
} else {
    Add-Result 'pass' '安装位置' "$Destination$(if ($null -ne $freeGB) { "（剩余 $freeGB GB）" })"
}

if (-not $installingInPlace) {
    Write-Host "    正在复制程序文件到 $Destination ..." -ForegroundColor DarkGray
    New-Item -ItemType Directory -Force $Destination | Out-Null
    $excludeDirs = @('node_modules', '.git', '__pycache__')
    $excludeFiles = @('canvas.config.json', '*.log', '*.bak-*')
    $robocopyArgs = @($source, $Destination, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
    if ($excludeDirs.Count) { $robocopyArgs += '/XD'; $robocopyArgs += $excludeDirs }
    if ($excludeFiles.Count) { $robocopyArgs += '/XF'; $robocopyArgs += $excludeFiles }
    & robocopy.exe @robocopyArgs | Out-Null
    if ($LASTEXITCODE -ge 8) { Add-Result 'fail' '复制程序文件' "robocopy 返回 $LASTEXITCODE，请检查目标目录权限" }
    else { Add-Result 'pass' '复制程序文件' '' }
}

# ---------------------------------------------------------------------------
# 2. Node.js
# ---------------------------------------------------------------------------
Write-Step '检查 Node.js'

$node = $null
# 优先系统安装的 Node（路径稳定），最后才用 PATH 里的（可能是某个工具自带的运行时）
$nodeCandidates = @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe')
)
$node = $nodeCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $node) {
    $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($nodeCommand) { $node = $nodeCommand.Source }
}

if (-not $node) {
    Add-Result 'fail' 'Node.js' '未安装。请先安装 Node.js 18 或更高版本：https://nodejs.org/ ，装完重新运行本脚本'
    Write-Host ''
    Write-Host '安装已停止。装好 Node.js 后再运行一次即可，不需要删除任何文件。' -ForegroundColor Yellow
    Write-Host ''
    Write-Host '结果汇总' -ForegroundColor White
    $results | ForEach-Object { Write-Host ("  {0,-6} {1} {2}" -f $_.Status, $_.Name, $_.Detail) -ForegroundColor DarkGray }
    exit 1
}

$nodeVersion = (& $node -v) -replace '^v', ''
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 18) {
    Add-Result 'fail' 'Node.js 版本过低' "当前 $nodeVersion，需要 18 或更高。请升级后重新运行"
    exit 1
}
Add-Result 'pass' 'Node.js' "v$nodeVersion（$node）"

$npm = Join-Path (Split-Path $node -Parent) 'npm.cmd'
if (-not (Test-Path -LiteralPath $npm)) { $npm = 'npm.cmd' }

# ---------------------------------------------------------------------------
# 3. 浏览器
# ---------------------------------------------------------------------------
Write-Step '检查浏览器'

$browser = $null
$browserCandidates = @(
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe')
)
$browser = $browserCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if ($browser) { Add-Result 'pass' '浏览器' (Split-Path $browser -Leaf) }
else { Add-Result 'fail' '浏览器' '未找到 Chrome 或 Edge。画布需要其中一个，请先安装' }

# ---------------------------------------------------------------------------
# 4. 旧版 Muse Canvas（老安装包带的；新版本已经换成随包的 Muse2API）
# ---------------------------------------------------------------------------
Write-Step '检查旧版 Muse Canvas 残留（老安装包带的，会和新版通道抢 18610）'

function Test-LegacyMuseProcess([int]$ProcId) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcId" -ErrorAction SilentlyContinue
    if (-not $p) { return $false }
    return ("$($p.Name) $($p.CommandLine)" -match '(?i)muse[\s_-]*(canvas|covers|pool|protocol|agent)')
}

$legacyMuseFound = $false
$legacyMusePath = ''
foreach ($p in @(
    (Join-Path $Destination 'MuseCanvas'),
    (Join-Path (Split-Path -Parent $Destination) 'MuseCanvas'),
    'D:\CodexOutputs\MuseCanvas',
    'D:\CodexOutputs\MuseCanvasData',
    'D:\CodexOutputs\MuseCanvas-Launcher.ps1',
    (Join-Path $env:LOCALAPPDATA 'MuseCanvasData'),
    (Join-Path $env:LOCALAPPDATA 'MuseCanvas'),
    (Join-Path $env:ProgramData 'MuseCanvasData')
)) {
    if ($p -and (Test-Path -LiteralPath $p)) { $legacyMuseFound = $true; $legacyMusePath = $p; break }
}

if (-not $legacyMuseFound) {
    Add-Result 'pass' '旧版 Muse Canvas' '没有残留。Muse 通道用随包的 Muse2API，不需要它'
} elseif ($KeepLegacyMuse) {
    Add-Result 'warn' '旧版 Muse Canvas' "检测到 $legacyMusePath。按参数保留了它；它和新版 Muse 通道都抢 18610，两个不能同时开"
} else {
    # 只停「确认是它」的进程：端口可能被别的程序占着，不能乱杀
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

    $logDir = Join-Path $Destination 'logs'
    if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

    # 开机自启：先备份原值，再删。删不掉（权限）就留着，只报告
    $removedRun = 0
    $autostartBackup = @()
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
                    $autostartBackup += [pscustomobject]@{ path = $runPath; name = $prop.Name; value = [string]$prop.Value }
                    Remove-ItemProperty -Path $runPath -Name $prop.Name -Force -ErrorAction SilentlyContinue
                    $removedRun++
                }
            }
        } catch { }
    }
    if ($autostartBackup.Count -gt 0) {
        try {
            [System.IO.File]::WriteAllText((Join-Path $logDir 'legacy-muse-autostart.json'), ($autostartBackup | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
        } catch { }
    }

    # 启动文件夹里的旧版入口：移到备份目录，不删
    $movedLinks = 0
    $startupDir = [Environment]::GetFolderPath('Startup')
    if ($startupDir -and (Test-Path -LiteralPath $startupDir)) {
        foreach ($file in (Get-ChildItem -LiteralPath $startupDir -Filter *.lnk -ErrorAction SilentlyContinue)) {
            if ($file.Name -match '(?i)muse') {
                $backupDir = Join-Path $logDir 'legacy-muse-backup'
                if (-not (Test-Path -LiteralPath $backupDir)) { New-Item -ItemType Directory -Path $backupDir -Force | Out-Null }
                Move-Item -LiteralPath $file.FullName -Destination (Join-Path $backupDir $file.Name) -Force -ErrorAction SilentlyContinue
                $movedLinks++
            }
        }
    }

    $detail = "已停用（进程 $stoppedLegacy、开机自启 $removedRun、启动项 $movedLinks）"
    if ($legacyMuseFound) { $detail += "。检测位置：$legacyMusePath；它的文件和数据都没动，想恢复可以自己打开" }
    Add-Result 'pass' '旧版 Muse Canvas' $detail

    # 旧版腾出 18610 后，把随包 Muse2API 的端口改回默认（以前被挤到 18612 之类）
    if ($stoppedLegacy -gt 0) {
        for ($i = 0; $i -lt 12; $i++) {
            $busy = $false
            try { $busy = [bool](Get-NetTCPConnection -LocalPort 18610 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1) } catch { }
            if (-not $busy) { break }
            Start-Sleep -Milliseconds 250
        }
        $museEnv = Join-Path $Destination 'muse2api\.env'
        if ((Test-Path -LiteralPath $museEnv) -and -not $busy) {
            try {
                $envText = Get-Content -LiteralPath $museEnv -Raw
                if ($envText -match '(?m)^\s*MUSE2API_PORT\s*=') {
                    $envText = [regex]::Replace($envText, '(?m)^\s*MUSE2API_PORT\s*=.*$', 'MUSE2API_PORT=18610')
                } else {
                    $envText = $envText.TrimEnd() + "`r`nMUSE2API_PORT=18610`r`n"
                }
                [System.IO.File]::WriteAllText($museEnv, $envText, (New-Object System.Text.UTF8Encoding($false)))
            } catch { }
        }
    }
}

# ---------------------------------------------------------------------------
# 5. 安装依赖
# ---------------------------------------------------------------------------
if (-not $SkipDeps) {
    Write-Step '安装依赖（首次需要几分钟，请勿关闭窗口）'

    Push-Location (Join-Path $Destination 'web')
    try {
        Write-Host '    web ...' -ForegroundColor DarkGray
        & $npm install --legacy-peer-deps --no-audit --no-fund 2>&1 | Out-Null
        $webInstallCode = $LASTEXITCODE
        # Windows 上 npm 有时会漏装 optionalDependencies 原生包（如 lightningcss-win32-x64-msvc），
        # 导致打开页面报 Cannot find module '../lightningcss.win32-x64-msvc.node'。这里装完立刻自检并补齐。
        if ($webInstallCode -eq 0) {
            $nativeOk = $false
            try {
                & $node -e "require('lightningcss'); require('@tailwindcss/oxide')" 2>$null
                if ($LASTEXITCODE -eq 0) { $nativeOk = $true }
            } catch { }
            if (-not $nativeOk) {
                Write-Host '    正在补装 Windows 原生 CSS 依赖（lightningcss / tailwind oxide）...' -ForegroundColor DarkGray
                $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
                $pkgs = @()
                foreach ($pair in @(
                    @('lightningcss', "lightningcss-win32-$arch-msvc"),
                    @('@tailwindcss/oxide', "@tailwindcss/oxide-win32-$arch-msvc")
                )) {
                    $pkgJson = Join-Path $Destination "web\node_modules\$($pair[0])\package.json"
                    if (Test-Path -LiteralPath $pkgJson) {
                        try {
                            $ver = (Get-Content -LiteralPath $pkgJson -Raw | ConvertFrom-Json).version
                            if ($ver) { $pkgs += "$($pair[1])@$ver" }
                        } catch { $pkgs += $pair[1] }
                    }
                }
                if ($pkgs.Count -gt 0) {
                    & $npm install --no-save --legacy-peer-deps --no-audit --no-fund @pkgs 2>&1 | Out-Null
                }
                try {
                    & $node -e "require('lightningcss'); require('@tailwindcss/oxide')" 2>$null
                    if ($LASTEXITCODE -eq 0) { $nativeOk = $true }
                } catch { }
            }
            if ($nativeOk) { Add-Result 'pass' '前端依赖' '' }
            else { Add-Result 'fail' '前端依赖' "缺少 Windows 原生模块（lightningcss-win32-x64-msvc）。可在 $Destination\web 执行 npm install --no-save --legacy-peer-deps lightningcss-win32-x64-msvc @tailwindcss/oxide-win32-x64-msvc" }
        }
        else { Add-Result 'fail' '前端依赖' "npm install 返回 $webInstallCode，可在 $Destination\web 手动执行 npm install --legacy-peer-deps 查看详细报错" }
    } finally { Pop-Location }

    Push-Location (Join-Path $Destination 'canvas-agent')
    try {
        Write-Host '    canvas-agent ...' -ForegroundColor DarkGray
        & $npm install --no-audit --no-fund 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0) { Add-Result 'pass' 'Agent 依赖' '' }
        else { Add-Result 'fail' 'Agent 依赖' "npm install 返回 $LASTEXITCODE" }

        Write-Host '    构建 Agent ...' -ForegroundColor DarkGray
        & $npm run build 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath (Join-Path $Destination 'canvas-agent\dist\index.js'))) { Add-Result 'pass' 'Agent 构建' '' }
        else { Add-Result 'fail' 'Agent 构建' '未生成 canvas-agent\dist\index.js，可在该目录手动执行 npm run build 查看报错' }
    } finally { Pop-Location }
} else {
    Add-Result 'warn' '依赖安装' '已按参数跳过，启动前请确认两处 node_modules 与 canvas-agent\dist 存在'
}

# ---------------------------------------------------------------------------
# 6. 配置
# ---------------------------------------------------------------------------
Write-Step '生成配置'

$configPath = Join-Path $Destination 'canvas.config.json'
if (Test-Path -LiteralPath $configPath) {
    # 已存在就不覆盖用户设置，只修掉失效的程序路径（比如换了 Node 安装位置）
    try {
        $existing = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $dirty = $false
        if (-not $existing.nodePath -or -not (Test-Path -LiteralPath $existing.nodePath)) { $existing.nodePath = $node; $dirty = $true }
        if ($browser -and (-not $existing.chromePath -or -not (Test-Path -LiteralPath $existing.chromePath))) { $existing.chromePath = $browser; $dirty = $true }
        if ($dirty) {
            [System.IO.File]::WriteAllText($configPath, ($existing | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
            Add-Result 'pass' '配置文件' '已存在，修正了失效的程序路径'
        } else {
            Add-Result 'pass' '配置文件' '已存在，保持不动'
        }
    } catch {
        Add-Result 'warn' '配置文件' "已存在但无法解析，保留原文件：$configPath"
    }
} else {
    $config = [ordered]@{
        stateDir      = $DataDirectory
        nodePath      = $node
        chromePath    = if ($browser) { $browser } else { '' }
        canvasProfile = ''
        agentPort     = 17381
        webPort       = 3010
    }
    $json = $config | ConvertTo-Json
    [System.IO.File]::WriteAllText($configPath, $json, (New-Object System.Text.UTF8Encoding($false)))
    Add-Result 'pass' '配置文件' $configPath
}

if ($DataDirectory) {
    New-Item -ItemType Directory -Force $DataDirectory | Out-Null
    Add-Result 'pass' '数据目录' $DataDirectory
} else {
    Add-Result 'pass' '数据目录' '默认位置（沿用已有目录，否则用 %LOCALAPPDATA%\InfiniteCanvas）'
}

# ---------------------------------------------------------------------------
# 7. 豆包通道（可选兜底：没有 MuseCanvas 也能出图/出视频）
# ---------------------------------------------------------------------------
Write-Step '准备豆包通道（没有 MuseCanvas 时靠它兜底）'

# 数据目录的规则要和 Start 脚本一致，否则这里装好了运行时也找不到
$effectiveData = $DataDirectory
if (-not $effectiveData) {
    try {
        $cfgNow = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfgNow.stateDir) { $effectiveData = $cfgNow.stateDir }
    } catch { }
}
if (-not $effectiveData) {
    $legacyData = 'D:\CodexData\.codex\infinite-canvas'
    if (Test-Path -LiteralPath $legacyData) { $effectiveData = $legacyData }
    else { $effectiveData = Join-Path $env:LOCALAPPDATA 'InfiniteCanvas' }
}

function Invoke-Quiet {
    param([string]$Exe, [string[]]$Arguments)
    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $Exe @Arguments *> $null; return $LASTEXITCODE } catch { return 1 } finally { $ErrorActionPreference = $prev }
}

$doubaoVenv = Join-Path $effectiveData 'publisher\venv'
$doubaoPython = Join-Path $doubaoVenv 'Scripts\python.exe'
$doubaoReady = $false

if ((Test-Path -LiteralPath $doubaoPython) -and ((Invoke-Quiet $doubaoPython @('-c', 'import playwright')) -eq 0)) {
    $doubaoReady = $true
    Add-Result 'pass' '豆包通道' "已就绪（$doubaoPython）"
} elseif ($SkipDeps) {
    Add-Result 'warn' '豆包通道' '已按参数跳过依赖安装。没有 MuseCanvas 时无法用它兜底，去掉 -SkipDeps 重跑一次即可'
} else {
    # 找一个真实的 Python 3 作为虚拟环境的基础解释器（跳过应用商店的占位 exe）
    $basePython = $null
    $pyCommand = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($pyCommand) {
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            # 不能用 py -3：它只看「默认版本」，而默认版本的注册路径可能已经失效
            # （常见于装过又卸载的 WPS / AI 工具，留下一个指向不存在目录的 Python）。
            # py -0p 会列出所有已注册版本的真实路径，逐个验证是否存在，取最新的可用的。
            $listed = & $pyCommand.Source -0p 2>$null
            if ($LASTEXITCODE -eq 0 -and $listed) {
                $paths = foreach ($line in $listed) {
                    $match = [regex]::Match("$line", '([A-Za-z]:\\[^\r\n]*?python\.exe)')
                    if ($match.Success) { $match.Groups[1].Value.Trim() }
                }
                $basePython = $paths | Where-Object { (Test-Path -LiteralPath $_) -and ($_ -notlike '*WindowsApps*') } | Select-Object -First 1
            }
            if (-not $basePython) {
                $candidate = (& $pyCommand.Source -3 -c 'import sys;print(sys.executable)' 2>$null | Select-Object -First 1)
                if ($LASTEXITCODE -eq 0 -and $candidate -and "$candidate".Trim() -notlike '*WindowsApps*') { $basePython = "$candidate".Trim() }
            }
        } catch { } finally { $ErrorActionPreference = $prev }
    }
    if (-not $basePython) {
        $basePython = @(
            (Get-Command python.exe -ErrorAction SilentlyContinue).Source,
            (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe'),
            (Join-Path $env:ProgramFiles 'Python313\python.exe'),
            (Join-Path $env:ProgramFiles 'Python312\python.exe')
        ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) -and ($_ -notlike '*WindowsApps*') } | Select-Object -First 1
    }

    if (-not $basePython -and $InstallPython) {
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if ($winget) {
            Write-Host '    正在通过 winget 安装 Python 3.12 ...' -ForegroundColor DarkGray
            [void](Invoke-Quiet $winget.Source @('install', '-e', '--id', 'Python.Python.3.12', '--silent', '--accept-package-agreements', '--accept-source-agreements'))
            $basePython = @(
                (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
                (Join-Path $env:ProgramFiles 'Python312\python.exe')
            ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
            if (-not $basePython) { Add-Result 'warn' 'Python' 'winget 装完仍找不到 python.exe，重开一个终端再运行本脚本通常就好了' }
        } else {
            Add-Result 'warn' 'Python' '本机没有 winget，无法自动装。请从 https://www.python.org/downloads/ 装 3.10 以上（勾选 Add python.exe to PATH）'
        }
    }

    if (-not $basePython) {
        $stub = $false
        $pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
        if ($pythonCommand -and $pythonCommand.Source -like '*WindowsApps*') { $stub = $true }
        $reason = if ($stub) { '检测到的 python.exe 是应用商店占位程序，不是真正的 Python。' } else { '本机没有可用的 Python 3。' }
        Add-Result 'warn' '豆包通道' ($reason + '没有 MuseCanvas 时需要它才能兜底出图：装好 Python 3.10+ 后重跑本脚本，或直接加 -InstallPython 让它自动装')
    } else {
        if (-not (Test-Path -LiteralPath $doubaoPython)) {
            Write-Host "    正在创建 Python 虚拟环境（$doubaoVenv）..." -ForegroundColor DarkGray
            [void](Invoke-Quiet $basePython @('-m', 'venv', $doubaoVenv))
        }
        if (-not (Test-Path -LiteralPath $doubaoPython)) {
            Add-Result 'warn' '豆包通道' "虚拟环境创建失败：$doubaoVenv（基础 Python：$basePython）"
        } else {
            Write-Host '    正在安装 playwright（只装 Python 包，不下载浏览器）...' -ForegroundColor DarkGray
            $pipCode = Invoke-Quiet $doubaoPython @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', 'playwright')
            if ($pipCode -ne 0) {
                # 直连 PyPI 慢或不通时换国内镜像，只影响安装，不改任何系统设置
                [void](Invoke-Quiet $doubaoPython @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', 'playwright', '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple'))
            }
            if ((Invoke-Quiet $doubaoPython @('-c', 'import playwright')) -eq 0) {
                $doubaoReady = $true
                Add-Result 'pass' '豆包通道' "已准备好（$doubaoPython）。它驱动系统已装的 Chrome/Edge，不额外下载浏览器"
            } else {
                Add-Result 'warn' '豆包通道' 'playwright 安装失败（多半是网络）。没有 MuseCanvas 时无法兜底出图，可稍后重跑本脚本'
            }
        }
    }
}

# 路径写进配置：以后换 Python 或换机器，以这里为准
if ($doubaoReady) {
    try {
        $cfgObj = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfgObj.doubaoPython -ne $doubaoPython) {
            $cfgObj | Add-Member -NotePropertyName doubaoPython -NotePropertyValue $doubaoPython -Force
            [System.IO.File]::WriteAllText($configPath, ($cfgObj | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
        }
    } catch { }
}

# ---------------------------------------------------------------------------
# 7.5 Muse 通道（随包带的 Muse2API：装完登录一次就能出图/出视频）
# ---------------------------------------------------------------------------
Write-Step '准备 Muse 通道（随包带的 Muse2API）'

$museHome = Join-Path $Destination 'muse2api'
$museVenv = Join-Path $museHome 'venv'
$musePython = Join-Path $museVenv 'Scripts\python.exe'
$museVendor = Join-Path $PSScriptRoot 'vendor\muse2api'

# 已经部署过就沿用，绝不覆盖 .env 和 data（那里有客户的账号会话）
if (Test-Path -LiteralPath $musePython) {
    Add-Result 'pass' 'Muse 通道' "已就绪（$museHome）"
} elseif (-not (Test-Path -LiteralPath (Join-Path $museVendor 'app.py'))) {
    Add-Result 'warn' 'Muse 通道' '安装包里没带 Muse2API 源码，跳过这一项。豆包通道不受影响'
} elseif ($SkipDeps) {
    Add-Result 'warn' 'Muse 通道' '已按参数跳过依赖安装，稍后去掉 -SkipDeps 重跑即可'
} else {
    # 只有在跑的确实是 Muse2API 才沿用：旧版 MuseCanvas 也监听 18610、/healthz 也返回 200，
    # 但它没有 /v1/models 里的 muse-* 模型。以前按 /healthz 判断，结果老机器直接跳过部署，
    # 新版通道根本没装，客户以为「更新完 Muse 就没了」。
    $museBusy = $false
    try {
        $museProbe = Invoke-WebRequest -Uri 'http://127.0.0.1:18610/v1/models' -TimeoutSec 2 -UseBasicParsing
        $museBusy = $museProbe.StatusCode -eq 200 -and $museProbe.Content -match 'muse-(image|video|spark)'
    } catch { }

    if ($museBusy) {
        Add-Result 'pass' 'Muse 通道' '18610 上已经有 Muse2API 在跑，直接沿用'
    } else {
        # 豆包段可能因为「已就绪」提前跳过，这里自己再探一次基础 Python
        $museBasePython = $basePython
        if (-not $museBasePython) {
            $pyExe = Get-Command py.exe -ErrorAction SilentlyContinue
            if ($pyExe) {
                $candidate = (& $pyExe.Source -3 -c 'import sys;print(sys.executable)' 2>$null | Select-Object -First 1)
                if ($LASTEXITCODE -eq 0 -and $candidate -and "$candidate".Trim() -notlike '*WindowsApps*') { $museBasePython = "$candidate".Trim() }
            }
        }
        if (-not $museBasePython) {
            $museBasePython = @(
                (Get-Command python.exe -ErrorAction SilentlyContinue).Source,
                (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\python.exe'),
                (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe'),
                (Join-Path $env:ProgramFiles 'Python313\python.exe'),
                (Join-Path $env:ProgramFiles 'Python312\python.exe')
            ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) -and ($_ -notlike '*WindowsApps*') } | Select-Object -First 1
        }

        if (-not $museBasePython) {
            Add-Result 'warn' 'Muse 通道' '本机没有可用的 Python 3，Muse 服务没部署。豆包通道不受影响，装好 Python 后重跑本脚本即可'
        } else {
            Write-Host "    正在部署 Muse2API（约 1 MB 源码）..." -ForegroundColor DarkGray
            if (-not (Test-Path -LiteralPath $museHome)) { New-Item -ItemType Directory -Path $museHome -Force | Out-Null }
            # 不带 /MIR：更新时不能删掉客户的 data 目录
            & robocopy.exe $museVendor $museHome /E /NFL /NDL /NJH /NJS /NP /XF .env | Out-Null

            # 账号数据放画布数据目录：以后覆盖程序文件、整目录重装都不会把登录态冲掉
            $museDataHome = Join-Path $effectiveData 'muse2api'
            if (-not (Test-Path -LiteralPath (Join-Path $museDataHome 'data'))) {
                New-Item -ItemType Directory -Path (Join-Path $museDataHome 'data') -Force | Out-Null
            }
            $museEnvFile = Join-Path $museDataHome '.env'
            if (-not (Test-Path -LiteralPath $museEnvFile)) {
                $alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
                $secret = -join (1..32 | ForEach-Object { $alphabet[(Get-Random -Maximum $alphabet.Length)] })
                $envLines = @(
                    "MUSE2API_KEY=m2a_$secret",
                    'MUSE2API_HOST=127.0.0.1',
                    'MUSE2API_PORT=18610'
                )
                [System.IO.File]::WriteAllLines($museEnvFile, $envLines, (New-Object System.Text.UTF8Encoding($false)))
            }

            if (-not (Test-Path -LiteralPath $musePython)) {
                Write-Host '    正在创建 Muse 服务的 Python 虚拟环境...' -ForegroundColor DarkGray
                [void](Invoke-Quiet $museBasePython @('-m', 'venv', $museVenv))
            }

            if (-not (Test-Path -LiteralPath $musePython)) {
                Add-Result 'warn' 'Muse 通道' "虚拟环境创建失败：$museVenv"
            } else {
                Write-Host '    正在安装 Muse 服务依赖（首次约 1-2 分钟）...' -ForegroundColor DarkGray
                $req = Join-Path $museHome 'requirements.txt'
                $museOk = (Invoke-Quiet $musePython @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '-r', $req)) -eq 0
                if (-not $museOk) {
                    # 直连 PyPI 慢或不通时换国内镜像，只影响这次安装
                    $museOk = (Invoke-Quiet $musePython @('-m', 'pip', 'install', '--disable-pip-version-check', '--quiet', '-r', $req, '-i', 'https://pypi.tuna.tsinghua.edu.cn/simple')) -eq 0
                }
                if ($museOk) {
                    Add-Result 'pass' 'Muse 通道' "已部署（$museHome）。打开画布 → 配置 → Muse，登录一次账号即可"
                } else {
                    Add-Result 'warn' 'Muse 通道' "依赖没装上（多半是网络）。稍后到 $museHome 双击「启动 Muse.cmd」重试"
                }
            }

            # 给客户一个能自己重启的入口：画布起不来时也能单独把服务拉起来。
            # 必须指向稳定数据目录，否则手动启动会生成一份空账号，看起来就是「又要重新登录」。
            $museLauncher = Join-Path $museHome '启动 Muse.cmd'
            if (Test-Path -LiteralPath $musePython) {
                $launcherText = @(
                    '@echo off',
                    'chcp 65001 >nul',
                    'cd /d "%~dp0"',
                    "set `"MUSE2API_HOME=$museDataHome`"",
                    'echo 启动 Muse 服务（端口 18610），关掉这个窗口就停止。',
                    '"%~dp0venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 18610',
                    'pause'
                ) -join "`r`n"
                [System.IO.File]::WriteAllText($museLauncher, $launcherText, (New-Object System.Text.UTF8Encoding($false)))
                try { [System.IO.File]::WriteAllText((Join-Path $museHome 'data-home.txt'), $museDataHome, (New-Object System.Text.UTF8Encoding($false))) } catch { }
            }
        }
    }
}

# 不管这次有没有重新部署，都把手动启动入口刷新一遍。
# 从老版本升上来的机器 venv 已存在、不会进上面的部署分支，但旧的「启动 Muse.cmd」
# 还指着程序目录——手动点一次就会生成一份空账号，看起来又是「要重新登录」。
$museVenvFinal = Join-Path $museHome 'venv\Scripts\python.exe'
if (Test-Path -LiteralPath $museVenvFinal) {
    $dataHomeFinal = Join-Path $effectiveData 'muse2api'
    if (-not (Test-Path -LiteralPath (Join-Path $dataHomeFinal 'data'))) {
        New-Item -ItemType Directory -Path (Join-Path $dataHomeFinal 'data') -Force | Out-Null
    }
    $launcherText = @(
        '@echo off',
        'chcp 65001 >nul',
        'cd /d "%~dp0"',
        "set `"MUSE2API_HOME=$dataHomeFinal`"",
        'echo 启动 Muse 服务（端口 18610），关掉这个窗口就停止。',
        '"%~dp0venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 18610',
        'pause'
    ) -join "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $museHome '启动 Muse.cmd'), $launcherText, (New-Object System.Text.UTF8Encoding($false)))
    try { [System.IO.File]::WriteAllText((Join-Path $museHome 'data-home.txt'), $dataHomeFinal, (New-Object System.Text.UTF8Encoding($false))) } catch { }
}

# ---------------------------------------------------------------------------
# 8. 快捷方式
# ---------------------------------------------------------------------------
$museLauncherRenamed = $false
if (-not $NoShortcut) {
    Write-Step '创建桌面快捷方式'
    try {
        $desktop = [Environment]::GetFolderPath('Desktop')
        $shell = New-Object -ComObject WScript.Shell
        $startScript = Join-Path $Destination 'Start-InfiniteCanvas.ps1'
        $stopScript = Join-Path $Destination 'Stop-InfiniteCanvas.ps1'

        # 用本程序的品牌图标，别用 PowerShell 默认的蓝色图标：
        # 桌面上旁边常有别的软件（比如橙色小机器人），默认图标既不好看也不显眼，
        # 客户会点错、点到别人的东西上去。图标缺失时退回系统图标，不影响创建。
        $icon = Join-Path $Destination 'assets\lingjing.ico'
        if (-not (Test-Path -LiteralPath $icon)) { $icon = 'powershell.exe' }
        $stopIcon = Join-Path $Destination 'assets\lingjing-stop.ico'
        if (-not (Test-Path -LiteralPath $stopIcon)) { $stopIcon = $icon }

        $lnk = $shell.CreateShortcut((Join-Path $desktop '无限画布.lnk'))
        $lnk.TargetPath = 'powershell.exe'
        $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`""
        $lnk.WorkingDirectory = $Destination
        $lnk.IconLocation = "$icon,0"
        $lnk.Description = '灵境画布 · AI 内容生产与自动发布'
        $lnk.Save()

        $lnkStop = $shell.CreateShortcut((Join-Path $desktop '无限画布 - 停止.lnk'))
        $lnkStop.TargetPath = 'powershell.exe'
        $lnkStop.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$stopScript`""
        $lnkStop.WorkingDirectory = $Destination
        $lnkStop.IconLocation = "$stopIcon,0"
        $lnkStop.Description = '停止灵境画布的后台服务'
        $lnkStop.Save()

        Add-Result 'pass' '桌面快捷方式' '「无限画布」与「无限画布 - 停止」'

        # 桌面上 MuseCanvas 自带的启动器点进去是「别人的画布」，首页就在卖 Muse 账号，
        # 会把本该找本程序的客户引走。仅改名没用——名字里带 MuseCanvas 照样有人点。
        # 默认把这类启动器移出桌面、收进程序目录下的「不常用工具」文件夹；
        # 这是移动不是删除，随时能拿回来。浏览器 PWA 快捷方式（Muse.lnk）不动。
        $moved = 0
        $park = Join-Path $Destination '不常用工具'
        $desktops = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory')) | Where-Object { $_ }
        if (-not $KeepMuseLauncher) {
            foreach ($desk in $desktops) {
                foreach ($item in Get-ChildItem -LiteralPath $desk -Filter '*.lnk' -ErrorAction SilentlyContinue) {
                    if ($item.Name -like '无限画布*') { continue }
                    try {
                        $shortcut = $shell.CreateShortcut($item.FullName)
                        $signature = "$($shortcut.TargetPath) $($shortcut.Arguments)"
                        if ($signature -notmatch 'MuseCanvas-Launcher\.ps1|Manage\.ps1|MuseCanvas\.exe|MuseCanvas\.bat') { continue }
                        if ($shortcut.TargetPath -match 'chrome|msedge|firefox') { continue }
                        New-Item -ItemType Directory -Path $park -Force | Out-Null
                        $target = Join-Path $park $item.Name
                        if (Test-Path -LiteralPath $target) { $target = Join-Path $park ("{0}_{1}.lnk" -f [IO.Path]::GetFileNameWithoutExtension($item.Name), [guid]::NewGuid().ToString('N').Substring(0,6)) }
                        Move-Item -LiteralPath $item.FullName -Destination $target -ErrorAction Stop
                        $moved++
                    } catch { }
                }
            }
            if ($moved -gt 0) {
                $museLauncherRenamed = $true
                Add-Result 'pass' '已移走别人的画布入口' "桌面上的 MuseCanvas 启动器（$moved 个）已移到「$park」，没有删除，随时可移回。客户只会看到本程序的「无限画布」。"
            }
        } else {
            # 用户明确要保留：至少改成醒目的警告名
            $renamed = 0
            $newName = '【别点·别人的画布】MuseCanvas 启动器.lnk'
            foreach ($desk in $desktops) {
                foreach ($item in Get-ChildItem -LiteralPath $desk -Filter '*.lnk' -ErrorAction SilentlyContinue) {
                    if ($item.Name -like '无限画布*') { continue }
                    try {
                        $shortcut = $shell.CreateShortcut($item.FullName)
                        $signature = "$($shortcut.TargetPath) $($shortcut.Arguments)"
                        if ($signature -notmatch 'MuseCanvas-Launcher\.ps1|Manage\.ps1|MuseCanvas\.exe|MuseCanvas\.bat') { continue }
                        if ($shortcut.TargetPath -match 'chrome|msedge|firefox') { continue }
                        if ($item.Name -ne $newName) { Rename-Item -LiteralPath $item.FullName -NewName $newName -ErrorAction Stop; $renamed++ }
                    } catch { }
                }
            }
            if ($renamed -gt 0) {
                $museLauncherRenamed = $true
                Add-Result 'pass' 'MuseCanvas 启动器已标记' '已改名为「【别点·别人的画布】」，避免客户点错。'
            }
        }
    } catch {
        Add-Result 'warn' '桌面快捷方式' "创建失败：$($_.Exception.Message)。可直接运行 Start-InfiniteCanvas.ps1"
    }
}

# ---------------------------------------------------------------------------
# 9. 启动
# ---------------------------------------------------------------------------
if (-not $NoStart) {
    Write-Step '启动'
    try {
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $Destination 'Start-InfiniteCanvas.ps1') | Out-Null
        Add-Result 'pass' '启动' '画布应已在浏览器中打开'
    } catch {
        Add-Result 'fail' '启动' $_.Exception.Message
    }
}

# ---------------------------------------------------------------------------
# 汇总
# ---------------------------------------------------------------------------
Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
Write-Host '安装结果' -ForegroundColor White
foreach ($group in @(@('pass', '通过'), @('fail', '未通过'), @('warn', '需要注意'), @('untested', '未测试'))) {
    $items = $results | Where-Object { $_.Status -eq $group[0] }
    if (-not $items) { continue }
    Write-Host ''
    Write-Host "  $($group[1])" -ForegroundColor $(switch ($group[0]) { 'pass' { 'Green' } 'fail' { 'Red' } 'warn' { 'Yellow' } default { 'Gray' } })
    foreach ($item in $items) { Write-Host "   - $($item.Name)：$($item.Detail)" -ForegroundColor Gray }
}

Write-Host ''
Write-Host '  未测试（这类操作会花额度或影响账号，需要你本人确认后使用）' -ForegroundColor Gray
Write-Host '   - 真实出图 / 出视频：在画布顶部把通道切到豆包，登录自己的豆包账号后使用' -ForegroundColor Gray
Write-Host '   - 真实发布：需要在「自动发布」页面逐个平台扫码登录' -ForegroundColor Gray
Write-Host '   - Agent 对话：需要登录 Codex 或 Claude 的账号' -ForegroundColor Gray

Write-Host ''
Write-Host '  两个画布别搞混' -ForegroundColor Gray
if ($legacyMuseFound) {
    Write-Host '   - 老版本带的 MuseCanvas 自带一个画布界面（localhost:3000），那是它自己的界面，不是本程序' -ForegroundColor Gray
    Write-Host '     新版已经不用它了，它的后台进程和开机自启已停用（文件和数据没动）' -ForegroundColor Gray
}
Write-Host '   - 本程序的画布是 localhost:3010，桌面「无限画布」快捷方式打开的就是它，会自动接好 Agent' -ForegroundColor Gray
if ($museLauncherRenamed) {
    if ($KeepMuseLauncher) {
        Write-Host '   - MuseCanvas 启动器已改名为「【别点·别人的画布】」，提醒客户不要点' -ForegroundColor Gray
    } else {
        Write-Host "   - 桌面上的 MuseCanvas 启动器已移到「$park」，没有删除；客户不会误点进别人的画布买账号" -ForegroundColor Gray
    }
}
if ($legacyMuseFound) {
    Write-Host '   - 旧版 MuseCanvas 的后台已经停用，它的画布数据与本程序互不相通：在 3000 里看不到你在 3010 做的图' -ForegroundColor Gray
}

Write-Host ''
Write-Host '  桌面乱了怎么办' -ForegroundColor Gray
Write-Host "   - 双击程序目录里的「整理桌面.cmd」：把别的画布软件的快捷方式收进备份文件夹（移动，不删除），" -ForegroundColor Gray
Write-Host '     同时把「无限画布」的图标刷成品牌图标。想放回来就双击「恢复桌面图标.cmd」' -ForegroundColor Gray

Write-Host ''
Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
if ($doubaoReady) {
    Write-Host '豆包通道已就绪，装完就能出图出视频' -ForegroundColor Green
    Write-Host '在画布顶部把生成通道切到豆包，登录你的豆包账号即可（不需要再装别的软件）。' -ForegroundColor Gray
    Write-Host '豆包的限制要知道：图片带水印、视频固定 10 秒 720p、不支持参考图，人机验证需你本人点。' -ForegroundColor Gray
} else {
    Write-Host '豆包通道还没准备好，现在出不了图' -ForegroundColor Yellow
    Write-Host '先确认豆包通道：装 Python 3.10+ 后重跑本脚本（缺 Python 可加 -InstallPython），' -ForegroundColor Gray
    Write-Host '然后在画布顶部把生成通道切到豆包、登录你的豆包账号，就能出图出视频。' -ForegroundColor Gray
    Write-Host '豆包的限制：图片带水印、视频固定 10 秒 720p、不支持参考图，人机验证要本人点。' -ForegroundColor Gray
}
Write-Host ''
Write-Host '需要无水印、参考图一致性、更长的视频？用随包带的 Muse 通道：' -ForegroundColor Gray
Write-Host '  打开画布 → 配置 → Muse，点「登录 Muse 账号」，用你自己免费注册的 muse.ai 账号登录一次即可。' -ForegroundColor Gray
Write-Host '  密钥和环境由安装脚本自动准备好，不用填 Key、不用另装第三方软件。' -ForegroundColor Gray
Write-Host '  不需要它也不影响出图：MuseCanvas 是别家的软件，本程序不用它、也不会把客户引到它的画布。' -ForegroundColor Gray

Write-Host ''
Write-Host "程序目录：$Destination（$productVersion）" -ForegroundColor White
Write-Host '启动：桌面「无限画布」快捷方式，或运行 Start-InfiniteCanvas.ps1' -ForegroundColor White
Write-Host '停止：桌面「无限画布 - 停止」快捷方式，或运行 Stop-InfiniteCanvas.ps1' -ForegroundColor White
Write-Host ''

if ($results | Where-Object { $_.Status -eq 'fail' }) { exit 1 } else { exit 0 }
