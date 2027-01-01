# 本地语音识别（Vosk 中文小模型）。
#
# 浏览器的 SpeechRecognition 在 Chrome 里要连 Google，国内基本不可用；
# 这里在画布数据目录装一套离线识别，录音转文字不再依赖网络和 Muse。
# 模型约 42 MB，装在 <数据目录>\asr。另可单独指定 -SenseVoice 安装快速听写。

param(
    [string]$Destination = '',
    [switch]$SenseVoice,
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

if ($SenseVoice) {
    # 独立环境，避免改动视频处理、配音已有的依赖。
    $runtime = Join-Path $state 'venvs\asr'
    $python = Join-Path $runtime 'Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $python)) {
        & $venvPython -m venv --without-pip $runtime
        if ($LASTEXITCODE -ne 0) { throw '创建本地听写环境失败' }
    }
    & $venvPython -m pip --python $python install --disable-pip-version-check --quiet 'sherpa-onnx==2.0.4' numpy
    if ($LASTEXITCODE -ne 0) { throw '安装本地听写依赖失败' }
    $root = Join-Path $asrDir 'sensevoice-int8'
    New-Item -Path $root -ItemType Directory -Force | Out-Null
    $base = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main'
    function Install-DictationAsset([string]$Name, [string]$Url, [string]$Hash) {
        $target = Join-Path $root $Name
        if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $Hash) { return }
        Write-Log "下载快速听写模型文件 $Name"
        $temp = "$target.part"
        Invoke-WebRequest -Uri $Url -OutFile $temp -UseBasicParsing
        if ((Get-FileHash -LiteralPath $temp -Algorithm SHA256).Hash -ne $Hash) { throw "文件校验失败 $Name" }
        Move-Item -LiteralPath $temp -Destination $target -Force
    }
    Install-DictationAsset 'silero_vad.onnx' 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx' '9E2449E1087496D8D4CABA907F23E0BD3F78D91FA552479BB9C23AC09CBB1FD6'
    Install-DictationAsset 'tokens.txt' "$base/tokens.txt" 'F449EB28DC567533D7FA59BE34E2ABCA8784F771850C78A47FB731A31429A1DC'
    Install-DictationAsset 'model.int8.onnx' "$base/model.int8.onnx" 'C71F0CE00BEC95B07744E116345E33D8CBBE08CEF896382CF907BF4B51A2CD51'
    Write-Log '快速听写已就绪'
    exit 0
}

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
