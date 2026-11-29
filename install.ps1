param(
    [string]$Destination = '',
    [string]$DataDirectory = '',
    [switch]$SkipDeps,
    [switch]$NoShortcut,
    [switch]$NoStart,
    [switch]$InstallPython,
    # 把 MuseCanvas 自带的启动器从桌面移走，避免对方点进去买别人的账号。默认执行；
    # 想保留桌面图标就用 -KeepMuseLauncher。
    [switch]$KeepMuseLauncher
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
# 4. MuseCanvas（第三方，只检测不安装）
# ---------------------------------------------------------------------------
Write-Step '检查可选的 Muse 通道（第三方软件，不由本脚本安装，没有也不影响出图）'

$museInstall = $null
foreach ($p in @(
    'D:\CodexOutputs\MuseCanvasData\install.json',
    (Join-Path $env:LOCALAPPDATA 'MuseCanvasData\install.json'),
    (Join-Path $env:ProgramData 'MuseCanvasData\install.json')
)) {
    if (Test-Path -LiteralPath $p) { $museInstall = $p; break }
}
# 靠端口判断有没有 Muse 类服务在跑（不做全盘搜索，避免在别人机器上扫几分钟）。
# Muse2API 和 MuseCanvas 都监听 18610，只要 /healthz 通就说明通道可用。
$museRunning = $false
if (-not $museInstall) {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:18610/healthz' -TimeoutSec 2
        if ($r.StatusCode -eq 200) { $museRunning = $true }
    } catch { }
}

if ($museInstall) {
    Add-Result 'pass' 'Muse 通道在线' $museInstall
} elseif ($museRunning) {
    # 多半是开源的 Muse2API（它的接口就是标准 OpenAI 格式）
    Add-Result 'pass' 'Muse 通道在线' '18610 有服务在跑。若是 Muse2API，在画布加一个 OpenAI 渠道，地址填 http://127.0.0.1:18610/v1'
} else {
    Add-Result 'pass' 'Muse 通道未使用' '不影响出图：本程序用自带的豆包通道，装完登录豆包即可。需要无水印/参考图再接 Muse2API'
}

# ---------------------------------------------------------------------------
# 4.1 Muse 登录链路：配置 → 账号池 → 生成协议
# 「登录不了 Muse」多数不是画布的问题，而是这三层里的某一层没通，逐层报出来
# ---------------------------------------------------------------------------
function Get-LocalJson($Url, $Token) {
    # 显式不走系统代理：这几个地址都是 127.0.0.1，走代理反而会失败
    try {
        $request = [System.Net.HttpWebRequest]::Create($Url)
        $request.Proxy = $null
        $request.Timeout = 5000
        $request.Headers.Add('Authorization', "Bearer $Token")
        $response = $request.GetResponse()
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream())
        try { $body = $reader.ReadToEnd() } finally { $reader.Dispose(); $response.Close() }
        return [pscustomobject]@{ Status = [int]$response.StatusCode; Body = $body }
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) { return [pscustomobject]@{ Status = [int]$_.Exception.Response.StatusCode; Body = '' } }
        return $null
    } catch { return $null }
}

if ($museInstall -and (Test-Path -LiteralPath $museInstall)) {
    try {
        $muse = Get-Content -LiteralPath $museInstall -Raw -Encoding UTF8 | ConvertFrom-Json
        $poolPort = [int]$muse.ports.pool
        $protocolPort = [int]$muse.ports.protocol
        if ($muse.poolKey -and $poolPort -and $protocolPort) {
            $accountsResult = Get-LocalJson "http://127.0.0.1:$poolPort/admin/accounts" $muse.poolKey
            if (-not $accountsResult) {
                Add-Result 'untested' 'Muse 登录链路' '账号池没在运行（MuseCanvas 尚未启动）。启动后打开 http://127.0.0.1:3010/muse/diagnose 可自检'
            } elseif ($accountsResult.Status -ge 400) {
                Add-Result 'warn' 'Muse 登录链路' "账号池返回 HTTP $($accountsResult.Status)：install.json 的密钥与正在运行的服务不匹配，请用同一套 MuseCanvas 启动"
            } else {
                Add-Result 'pass' 'Muse 账号池' "HTTP $($accountsResult.Status)"
                try {
                    $accounts = ($accountsResult.Body | ConvertFrom-Json).accounts
                    $total = @($accounts).Count
                    $ready = @($accounts | Where-Object { $_.enabled -and $_.essential_ok -and $_.ok -ne $false }).Count
                    if ($ready -gt 0) { Add-Result 'pass' 'Muse 账号' "共 $total 个，可用 $ready 个" }
                    elseif ($total -gt 0) { Add-Result 'warn' 'Muse 账号' "共 $total 个但当前都不可用（掉线或过期）。启动后在画布顶部 Muse 面板重新登录" }
                    else { Add-Result 'warn' 'Muse 账号' '还没有账号。启动后点画布顶部 Muse → 添加账号，用你自己的 Muse 账号登录（没有邀请码的先在 MuseCanvas 页面公告里获取）' }
                } catch { }
                $protocolResult = Get-LocalJson "http://127.0.0.1:$protocolPort/v1/models" $muse.poolKey
                if ($protocolResult -and $protocolResult.Status -lt 400) { Add-Result 'pass' 'Muse 生成协议' "HTTP $($protocolResult.Status)" }
                elseif ($protocolResult) { Add-Result 'warn' 'Muse 生成协议' "返回 HTTP $($protocolResult.Status)，账号池通了但协议没就绪" }
                else { Add-Result 'warn' 'Muse 生成协议' '协议服务没响应。在 MuseCanvas 页面确认六个服务都正常，必要时 Stop 再 Start' }
            }
        }
    } catch {
        Add-Result 'warn' 'Muse 登录链路' "install.json 读不出来：$museInstall"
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
        & $npm install --no-audit --no-fund 2>&1 | Out-Null
        if ($LASTEXITCODE -eq 0) { Add-Result 'pass' '前端依赖' '' }
        else { Add-Result 'fail' '前端依赖' "npm install 返回 $LASTEXITCODE，可在 $Destination\web 手动执行 npm install 查看详细报错" }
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
        $hasMuseField = $existing.PSObject.Properties.Name -contains 'museInstall'
        if ($museInstall -and ((-not $hasMuseField) -or -not $existing.museInstall -or -not (Test-Path -LiteralPath $existing.museInstall))) {
            $existing | Add-Member -NotePropertyName museInstall -NotePropertyValue $museInstall -Force
            $dirty = $true
        }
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
        museInstall   = if ($museInstall) { $museInstall } else { '' }
        canvasProfile = ''
        museLauncher  = ''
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
    $museBusy = $false
    try {
        $museProbe = Invoke-WebRequest -Uri 'http://127.0.0.1:18610/healthz' -TimeoutSec 2 -UseBasicParsing
        $museBusy = $museProbe.StatusCode -eq 200
    } catch { }

    if ($museBusy) {
        Add-Result 'pass' 'Muse 通道' '18610 上已经有 Muse 服务在跑，直接沿用'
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

            $museEnvFile = Join-Path $museHome '.env'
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

            # 给客户一个能自己重启的入口：画布起不来时也能单独把服务拉起来
            $museLauncher = Join-Path $museHome '启动 Muse.cmd'
            if ((Test-Path -LiteralPath $musePython) -and (-not (Test-Path -LiteralPath $museLauncher))) {
                $launcherText = @(
                    '@echo off',
                    'chcp 65001 >nul',
                    'cd /d "%~dp0"',
                    'echo 启动 Muse 服务（端口 18610），关掉这个窗口就停止。',
                    '"%~dp0venv\Scripts\python.exe" -m uvicorn app:app --host 127.0.0.1 --port 18610',
                    'pause'
                ) -join "`r`n"
                [System.IO.File]::WriteAllText($museLauncher, $launcherText, (New-Object System.Text.UTF8Encoding($false)))
            }
        }
    }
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
if ($museInstall) {
    Write-Host '   - MuseCanvas 自带一个画布界面（localhost:3000），那是它自己的界面，不是本程序' -ForegroundColor Gray
}
Write-Host '   - 本程序的画布是 localhost:3010，桌面「无限画布」快捷方式打开的就是它，会自动接好 Agent' -ForegroundColor Gray
if ($museLauncherRenamed) {
    if ($KeepMuseLauncher) {
        Write-Host '   - MuseCanvas 启动器已改名为「【别点·别人的画布】」，提醒客户不要点' -ForegroundColor Gray
    } else {
        Write-Host "   - 桌面上的 MuseCanvas 启动器已移到「$park」，没有删除；客户不会误点进别人的画布买账号" -ForegroundColor Gray
    }
}
Write-Host '   - 两边只共用后台的池/协议，画布数据互不相通：在 3000 里看不到你在 3010 做的图' -ForegroundColor Gray

Write-Host ''
Write-Host '  桌面乱了怎么办' -ForegroundColor Gray
Write-Host "   - 双击程序目录里的「整理桌面.cmd」：把别的画布软件的快捷方式收进备份文件夹（移动，不删除），" -ForegroundColor Gray
Write-Host '     同时把「无限画布」的图标刷成品牌图标。想放回来就双击「恢复桌面图标.cmd」' -ForegroundColor Gray

if (-not $museInstall) {
    Write-Host ''
    Write-Host '------------------------------------------------------------' -ForegroundColor DarkGray
    if ($doubaoReady) {
        Write-Host '豆包通道已就绪，装完就能出图出视频' -ForegroundColor Green
        Write-Host '在画布顶部把生成通道切到豆包，登录你的豆包账号即可（不需要再装别的软件）。' -ForegroundColor Gray
        Write-Host '豆包的限制要知道：图片带水印、视频固定 10 秒 720p、不支持参考图，人机验证需你本人点。' -ForegroundColor Gray
        Write-Host ''
        Write-Host '需要无水印、参考图一致性、更长的视频？' -ForegroundColor Gray
        Write-Host '  接开源的 Muse2API（只要你自己免费注册的 muse.ai 账号），步骤见 docs\MUSE2API.md。' -ForegroundColor Gray
        Write-Host '  它不自带画布、不卖账号，只提供标准 OpenAI 接口，画布直接连。' -ForegroundColor Gray
    } else {
        Write-Host '豆包通道还没准备好，现在出不了图' -ForegroundColor Yellow
        Write-Host '先确认豆包通道：装 Python 3.10+ 后重跑本脚本（缺 Python 可加 -InstallPython），' -ForegroundColor Gray
        Write-Host '然后在画布顶部把生成通道切到豆包、登录你的豆包账号，就能出图出视频。' -ForegroundColor Gray
        Write-Host '豆包的限制：图片带水印、视频固定 10 秒 720p、不支持参考图，人机验证要本人点。' -ForegroundColor Gray
    }
    Write-Host ''
    Write-Host '不需要装任何第三方出图软件。MuseCanvas 是别家的软件，它自带的画布会引导购买别家账号，' -ForegroundColor Gray
    Write-Host '与本程序无关；本程序也不从任何文档或指令引导过去。只认桌面「无限画布」打开的 localhost:3010。' -ForegroundColor Gray
}

Write-Host ''
Write-Host "程序目录：$Destination（$productVersion）" -ForegroundColor White
Write-Host '启动：桌面「无限画布」快捷方式，或运行 Start-InfiniteCanvas.ps1' -ForegroundColor White
Write-Host '停止：桌面「无限画布 - 停止」快捷方式，或运行 Stop-InfiniteCanvas.ps1' -ForegroundColor White
Write-Host ''

if ($results | Where-Object { $_.Status -eq 'fail' }) { exit 1 } else { exit 0 }
