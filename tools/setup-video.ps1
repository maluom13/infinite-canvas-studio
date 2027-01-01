# 给「镜头拆分 / 深度解析 / 视频超分 / 拆段复刻」准备运行环境。
#
# 这些功能要 Python + OpenCV + PySceneDetect + FFmpeg。安装包不捆绑这些（加起来上百 MB），
# 而客户机器上的 python.exe 往往是应用商店的转发器（退出码 9009），
# 结果就是点一次报一次「处理失败」。
#
# 本脚本在画布数据目录建独立 venv（不污染系统 Python），装依赖，
# 再用 imageio-ffmpeg 附带的 FFmpeg 二进制，最后写 video-tools.json 供画布读取。

param(
    [string]$Destination = '',
    [switch]$WithDepth,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if (-not $Destination) { $Destination = Split-Path -Parent $PSScriptRoot }
$Destination = [System.IO.Path]::GetFullPath($Destination)
$logFile = Join-Path $Destination 'logs\video-setup.txt'
$logDir = Split-Path -Parent $logFile
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }

function Write-Log([string]$text) {
    $line = "{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text
    try { [System.IO.File]::AppendAllText($logFile, $line + "`r`n", (New-Object System.Text.UTF8Encoding($false))) } catch { }
    if (-not $Quiet) { Write-Host "  $text" -ForegroundColor Gray }
}

function Get-CanvasStateDir {
    $configPath = Join-Path $Destination 'canvas.config.json'
    if (Test-Path -LiteralPath $configPath) {
        try {
            $cfg = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($cfg.stateDir) { return [string]$cfg.stateDir }
        } catch { }
    }
    if ($env:CANVAS_DATA_ROOT) { return $env:CANVAS_DATA_ROOT }
    if (Test-Path -LiteralPath 'D:\CodexData\.codex\infinite-canvas') { return 'D:\CodexData\.codex\infinite-canvas' }
    return (Join-Path $env:LOCALAPPDATA 'InfiniteCanvas')
}

$state = Get-CanvasStateDir
$venvDir = Join-Path $state 'venvs\video'
$venvPython = Join-Path $venvDir 'Scripts\python.exe'
$toolsFile = Join-Path $state 'video-tools.json'

if (-not (Test-Path -LiteralPath (Join-Path $state 'venvs'))) { New-Item -ItemType Directory -Path (Join-Path $state 'venvs') -Force | Out-Null }

if (-not (Test-Path -LiteralPath $venvPython)) {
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
        Write-Log '本机没有可用的 Python 3，视频工具装不了。请先安装 Python 3.10+（勾选 Add python.exe to PATH）'
        exit 4
    }
    Write-Log "创建独立环境：$venvDir"
    & $basePython -m venv $venvDir | Out-Null
    if (-not (Test-Path -LiteralPath $venvPython)) { Write-Log '创建运行环境失败'; exit 5 }
} else {
    Write-Log '运行环境已存在，检查依赖'
}

$packages = @('scenedetect', 'opencv-python-headless', 'imageio-ffmpeg')
if ($WithDepth -or (Test-Path -LiteralPath (Join-Path $state 'depth\model.onnx'))) { $packages += 'onnxruntime' }

Write-Log ('安装依赖：' + ($packages -join ', '))
& $venvPython -m pip install --disable-pip-version-check --quiet @packages | Out-Null
if ($LASTEXITCODE -ne 0) {
    Write-Log '直连 PyPI 失败，改用清华镜像重试'
    & $venvPython -m pip install --disable-pip-version-check --quiet @packages -i https://pypi.tuna.tsinghua.edu.cn/simple | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Log '依赖没装上（多半是网络），视频工具暂不可用'; exit 6 }
}

# imageio-ffmpeg 自带 ffmpeg 二进制，客户机器没装 FFmpeg 也能切视频
$ffmpegPath = ''
try {
    $ffmpegPath = (& $venvPython -c "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())" 2>$null | Select-Object -First 1)
    if ($ffmpegPath) { $ffmpegPath = "$ffmpegPath".Trim() }
} catch { }

$ffprobePath = ''
$probe = Get-Command ffprobe.exe -ErrorAction SilentlyContinue
if ($probe) { $ffprobePath = $probe.Source }

$payload = [ordered]@{
    python  = $venvPython
    ffmpeg  = $ffmpegPath
    ffprobe = $ffprobePath
    updated = (Get-Date).ToString('s')
}
[System.IO.File]::WriteAllText($toolsFile, ($payload | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
Write-Log "已写入 $toolsFile"
Write-Log '完成'
exit 0
