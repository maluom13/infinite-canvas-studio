param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [string]$DataRoot = "",
    [switch]$Quiet
)

# Grok 通道的本地服务（Grok2API，MIT）。
#
# 它要求 Python 3.13+，而客户机上通常只有 3.10/3.12。所以这里用 uv 自带一份
# Python 3.13（装到 uv 自己的目录，不动系统 Python），再在项目里建 .venv。
# 装完画布直接用 .venv\Scripts\python.exe 起服务，运行时不依赖 uv。

# uv / pip 会往 stderr 打「已安装」这类正常提示，Stop 模式会把它当致命错误中断安装。
# 所以这里用 Continue，靠 $LASTEXITCODE 与文件存在性判断成败。
$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

if (-not $DataRoot) {
    $DataRoot = if ($env:CANVAS_DATA_ROOT) { $env:CANVAS_DATA_ROOT } else { "D:\CodexData\.codex\infinite-canvas" }
}
$logDir = Join-Path $Destination "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "grok-setup.txt"
$appHome = Join-Path $DataRoot "grok"
$venvPython = Join-Path $appHome ".venv\Scripts\python.exe"
$uvExe = Join-Path $DataRoot "toolchains\uv.exe"

function Write-Log([string]$text) {
    $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $text
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    if (-not $Quiet) { Write-Output $text }
}

Write-Log "Grok 通道安装开始"

# ---------------------------------------------------------------------------
# 1. 解压源码
if (-not (Test-Path (Join-Path $appHome "app\main.py"))) {
    $vendor = Join-Path $Destination "vendor\grok"
    $zip = Get-ChildItem -Path $vendor -Filter "*.zip" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $zip) { throw "安装包里没有 Grok 源码（vendor\grok 为空），请重新下载完整安装包。" }
    Write-Log "解压 $($zip.Name)"
    $temp = Join-Path $env:TEMP ("grok-" + [guid]::NewGuid().ToString("N").Substring(0, 6))
    Expand-Archive -LiteralPath $zip.FullName -DestinationPath $temp -Force
    $inner = Get-ChildItem -Path $temp -Directory | Select-Object -First 1
    New-Item -ItemType Directory -Force -Path $appHome | Out-Null
    Copy-Item -Path (Join-Path $inner.FullName "*") -Destination $appHome -Recurse -Force
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
} else {
    Write-Log "源码已存在，跳过解压"
}

# ---------------------------------------------------------------------------
# 2. 准备 uv（自带 Python 3.13 的安装器）
if (-not (Test-Path $uvExe)) {
    New-Item -ItemType Directory -Force -Path (Split-Path $uvExe) | Out-Null
    $urls = @(
        "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip",
        "https://gh-proxy.com/https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip",
        "https://ghproxy.net/https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip"
    )
    $archive = Join-Path $env:TEMP ("uv-" + [guid]::NewGuid().ToString("N").Substring(0, 6) + ".zip")
    $ok = $false
    foreach ($url in $urls) {
        try {
            Write-Log "下载 uv：$url"
            Invoke-WebRequest -Uri $url -OutFile $archive -TimeoutSec 180 -UseBasicParsing
            if ((Get-Item $archive).Length -gt 5MB) { $ok = $true; break }
        } catch {
            Write-Log "下载失败，换下一个源"
        }
    }
    if (-not $ok) { throw "下载 uv 失败（网络到不了 GitHub）。可以先手动装一个 uv 再重试。" }
    $tempUv = Join-Path $env:TEMP ("uvx-" + [guid]::NewGuid().ToString("N").Substring(0, 6))
    Expand-Archive -LiteralPath $archive -DestinationPath $tempUv -Force
    $found = Get-ChildItem -Path $tempUv -Filter "uv.exe" -Recurse | Select-Object -First 1
    if (-not $found) { throw "uv 包解压后找不到 uv.exe" }
    Copy-Item -LiteralPath $found.FullName -Destination $uvExe -Force
    Remove-Item -LiteralPath $tempUv -Recurse -Force -ErrorAction SilentlyContinue
    Write-Log "uv 已就绪"
} else {
    Write-Log "uv 已存在"
}

# ---------------------------------------------------------------------------
# 3. 装 Python 3.13（uv 自己管，不动系统的）并同步依赖
$marker = Join-Path $appHome ".grok-deps-ok"
if (-not (Test-Path $venvPython) -or -not (Test-Path $marker)) {
    Write-Log "准备 Python 3.13（约 20 MB）"
    & $uvExe python install 3.13 2>&1 | ForEach-Object { Write-Log $_ }
    if ($LASTEXITCODE -ne 0) { throw "安装 Python 3.13 失败，看 $logFile" }

    Write-Log "安装依赖（约 1–3 分钟）"
    $env:UV_DEFAULT_INDEX = "https://pypi.tuna.tsinghua.edu.cn/simple"
    Push-Location $appHome
    & $uvExe sync --python 3.13 2>&1 | ForEach-Object { Write-Log $_ }
    Pop-Location
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $venvPython)) { throw "依赖安装失败，看 $logFile" }
    Set-Content -LiteralPath $marker -Value (Get-Date -Format "s") -Encoding UTF8
} else {
    Write-Log "依赖已就绪"
}

# ---------------------------------------------------------------------------
# 4. 写工具清单给画布读（app key 运行时从 config.defaults.toml 读，这里不复制）
New-Item -ItemType Directory -Force -Path (Join-Path $appHome "data") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $appHome "logs") | Out-Null
$tools = [ordered]@{
    python  = $venvPython
    home    = $appHome
    port    = 18630
    dataDir = (Join-Path $appHome "data")
    logDir  = (Join-Path $appHome "logs")
}
Set-Content -LiteralPath (Join-Path $DataRoot "grok-tools.json") -Value ($tools | ConvertTo-Json) -Encoding UTF8

Write-Log "Grok 通道安装完成"
