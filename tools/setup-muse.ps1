# 把随包的 Muse2API 部署到程序目录（更新只覆盖程序文件，不会带 venv）。
#
# 场景：客户是从老版本「一键更新」上来的，安装包里的 vendor\muse2api 到了，
# 但没有 muse2api\venv 和 .env。旧版 MuseCanvas 又被停用了，Muse 就整个用不了。
# 启动脚本检测到这种状态后会在后台跑本脚本，把通道补齐再拉起来。
#
# 只做四件事：复制源码（保留已有 .env/data）、建 venv、装依赖、启动。
# 不碰画布数据，不登录账号，不修改 canvas.config.json。

param(
    [string]$Destination = '',
    [switch]$NoStart,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if (-not $Destination) { $Destination = Split-Path -Parent $PSScriptRoot }
$Destination = [System.IO.Path]::GetFullPath($Destination)
$museHome = Join-Path $Destination 'muse2api'
$vendor = Join-Path $Destination 'vendor\muse2api'
$venvPython = Join-Path $museHome 'venv\Scripts\python.exe'
$logFile = Join-Path $Destination 'logs\muse-setup.txt'

if (-not (Test-Path -LiteralPath (Join-Path $museHome 'logs'))) { New-Item -ItemType Directory -Path (Join-Path $museHome 'logs') -Force | Out-Null }
$logDir = Split-Path -Parent $logFile
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Write-Progress-Log([string]$text) {
    $line = "{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text
    try { [System.IO.File]::AppendAllText($logFile, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false))) } catch { }
    if (-not $Quiet) { Write-Host "  $text" -ForegroundColor Gray }
}

if (-not (Test-Path -LiteralPath (Join-Path $vendor 'app.py'))) {
    Write-Progress-Log '安装包里没有 vendor\muse2api\app.py，无法补齐'
    exit 2
}

if (Test-Path -LiteralPath $venvPython) {
    Write-Progress-Log 'Muse2API 已经是就绪状态，跳过安装'
} else {
    Write-Progress-Log '开始部署 Muse2API'

    # 复制源码：不带 /MIR，.env 和 data 目录（客户账号会话）一律保留
    & robocopy.exe $vendor $museHome /E /NFL /NDL /NJH /NJS /NP /XF .env | Out-Null
    if ($LASTEXITCODE -ge 8) { Write-Progress-Log "复制源码失败（robocopy $LASTEXITCODE）"; exit 3 }

    $envFile = Join-Path $museHome '.env'
    if (-not (Test-Path -LiteralPath $envFile)) {
        $alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
        $secret = -join (1..32 | ForEach-Object { $alphabet[(Get-Random -Maximum $alphabet.Length)] })
        $lines = @(
            "MUSE2API_KEY=m2a_$secret",
            'MUSE2API_HOST=127.0.0.1',
            'MUSE2API_PORT=18610'
        )
        [System.IO.File]::WriteAllLines($envFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
        Write-Progress-Log '已生成 .env（密钥只保存在本机）'
    }

    # 找 Python：py 启动器 > PATH > 常见安装位置；Microsoft Store 的转发器不能用
    $basePython = ''
    $py = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($py) {
        try {
            $candidate = (& $py.Source -3 -c 'import sys;print(sys.executable)' 2>$null | Select-Object -First 1)
            if ($LASTEXITCODE -eq 0 -and $candidate -and "$candidate".Trim() -notlike '*WindowsApps*') { $basePython = "$candidate".Trim() }
        } catch { }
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
    if (-not $basePython) {
        Write-Progress-Log '本机没有可用的 Python 3，Muse 通道没装成。装好 Python 后重跑 install.cmd 即可'
        exit 4
    }

    Write-Progress-Log '正在创建虚拟环境'
    & $basePython -m venv (Join-Path $museHome 'venv') | Out-Null
    if (-not (Test-Path -LiteralPath $venvPython)) { Write-Progress-Log '虚拟环境创建失败'; exit 5 }

    Write-Progress-Log '正在安装依赖（首次 1–2 分钟）'
    $requirement = Join-Path $museHome 'requirements.txt'
    & $venvPython -m pip install --disable-pip-version-check --quiet -r $requirement | Out-Null
    $pipOk = $LASTEXITCODE -eq 0
    if (-not $pipOk) {
        Write-Progress-Log '直连 PyPI 失败，改用国内镜像重试'
        & $venvPython -m pip install --disable-pip-version-check --quiet -r $requirement -i https://pypi.tuna.tsinghua.edu.cn/simple | Out-Null
        $pipOk = $LASTEXITCODE -eq 0
    }
    if (-not $pipOk) { Write-Progress-Log '依赖没装上（多半是网络）。稍后到 muse2api 目录双击「启动 Muse.cmd」重试'; exit 6 }
    Write-Progress-Log '依赖已装好'
}

# 端口以 .env 为准；被别的程序占着就不启动，交给画布面板处理（它会先停旧版）
$musePort = 18610
$envFile = Join-Path $museHome '.env'
if (Test-Path -LiteralPath $envFile) {
    $line = Select-String -LiteralPath $envFile -Pattern '^\s*MUSE2API_PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($line) { $musePort = [int]$line.Matches[0].Groups[1].Value }
}

if (-not $NoStart) {
    $busy = $false
    try { $busy = [bool](Get-NetTCPConnection -LocalPort $musePort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1) } catch { }
    if (-not $busy) {
        try {
            $proc = Start-Process -FilePath $venvPython -ArgumentList @('-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', "$musePort") -WorkingDirectory $museHome -WindowStyle Hidden -PassThru
            Write-Progress-Log "已在后台启动 Muse2API（端口 $musePort，PID $($proc.Id)）"
        } catch {
            Write-Progress-Log "启动 Muse2API 失败：$($_.Exception.Message)"
        }
    } else {
        Write-Progress-Log "端口 $musePort 已被占用（可能是旧版 Muse Canvas），没有启动。到画布顶部 Muse 面板点「停掉旧版，启用新通道」"
    }
}

Write-Progress-Log '完成'
exit 0
