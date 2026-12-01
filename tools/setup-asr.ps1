# 本地语音识别（Vosk 中文小模型）。
#
# 浏览器的 SpeechRecognition 在 Chrome 里要连 Google，国内基本不可用；
# 这里在画布数据目录装一套离线识别，录音转文字不再依赖网络和 Muse。
# 模型约 42 MB，装在 <数据目录>\asr。

param(
    [string]$Destination = '',
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if (-not $Destination) { $Destination = Split-Path -Parent $PSScriptRoot }
$Destination = [System.IO.Path]::GetFullPath($Destination)
$logDir = Join-Path $Destination 'logs'
if (-not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }
$logFile = Join-Path $logDir 'asr-setup.txt'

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
$venvPython = Join-Path $state 'venvs\video\Scripts\python.exe'
$asrDir = Join-Path $state 'asr'
$modelDir = Join-Path $asrDir 'vosk-model-small-cn-0.22'
$modelZip = Join-Path $asrDir 'model.zip'
$statusFile = Join-Path $asrDir 'status.json'

if (-not (Test-Path -LiteralPath $venvPython)) {
    Write-Log '缺少视频处理环境，先跑 tools\setup-video.ps1'
    exit 4
}
if (-not (Test-Path -LiteralPath $asrDir)) { New-Item -ItemType Directory -Path $asrDir -Force | Out-Null }

Write-Log '安装 vosk'
& $venvPython -m pip install --disable-pip-version-check --quiet vosk | Out-Null
if ($LASTEXITCODE -ne 0) {
    & $venvPython -m pip install --disable-pip-version-check --quiet vosk -i https://pypi.tuna.tsinghua.edu.cn/simple | Out-Null
    if ($LASTEXITCODE -ne 0) { Write-Log 'vosk 安装失败（网络）'; exit 5 }
}

if (-not (Test-Path -LiteralPath $modelDir)) {
    $url = 'https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip'
    Write-Log "下载中文模型：$url"
    try {
        Invoke-WebRequest -Uri $url -OutFile $modelZip -TimeoutSec 300 -UseBasicParsing
    } catch {
        Write-Log "模型下载失败：$($_.Exception.Message)"
        exit 6
    }
    Write-Log '解压模型'
    try {
        Expand-Archive -LiteralPath $modelZip -DestinationPath $asrDir -Force
    } catch {
        Write-Log "解压失败：$($_.Exception.Message)"
        exit 7
    }
    Remove-Item -LiteralPath $modelZip -Force -ErrorAction SilentlyContinue
}

if (-not (Test-Path -LiteralPath $modelDir)) { Write-Log '模型目录不完整'; exit 8 }

[System.IO.File]::WriteAllText($statusFile, (@{ ready = $true; model = $modelDir; updated = (Get-Date).ToString('s') } | ConvertTo-Json -Compress), (New-Object System.Text.UTF8Encoding($false)))
Write-Log '完成'
exit 0
