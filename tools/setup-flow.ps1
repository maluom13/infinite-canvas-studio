param(
    [Parameter(Mandatory = $true)][string]$Destination,
    [string]$DataRoot = "",
    [string]$Proxy = "",
    [switch]$Quiet
)

# Google Flow 通道的本地服务（flow2api）。
#
# 为什么要独立 venv：flow2api 依赖 fastapi / playwright / nodriver / curl-cffi，
# 和画布自己的 Node 环境无关，也不能塞进 Muse 的 venv（Python 版本与包版本会打架）。
#
# 这个脚本做四件事：解压随包的源码 → 建 venv 装依赖 → 写 setting.toml（端口/密钥/代理）
# → 写 flow-tools.json 给画布读。重复执行是安全的：已有配置不会被覆盖。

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
$logFile = Join-Path $logDir "flow-setup.txt"
$flowHome = Join-Path $DataRoot "flow2api"
$venvHome = Join-Path $DataRoot "venvs\flow"
$venvPython = Join-Path $venvHome "Scripts\python.exe"

function Write-Log([string]$text) {
    $line = "[{0}] {1}" -f (Get-Date -Format "HH:mm:ss"), $text
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
    if (-not $Quiet) { Write-Output $text }
}

Write-Log "Flow 通道安装开始"

# ---------------------------------------------------------------------------
# 1. 解压随包源码（已存在就跳过，保留账号与配置）
if (-not (Test-Path (Join-Path $flowHome "main.py"))) {
    $zip = Get-ChildItem -Path (Join-Path $Destination "vendor\flow2api") -Filter "flow2api-*.zip" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $zip) { throw "安装包里没有 Flow 源码（vendor\flow2api 为空），请重新下载完整安装包。" }
    Write-Log "解压 $($zip.Name)"
    $temp = Join-Path $env:TEMP ("flow2api-" + [guid]::NewGuid().ToString("N").Substring(0, 6))
    Expand-Archive -LiteralPath $zip.FullName -DestinationPath $temp -Force
    $inner = Get-ChildItem -Path $temp -Directory | Select-Object -First 1
    New-Item -ItemType Directory -Force -Path $flowHome | Out-Null
    Copy-Item -Path (Join-Path $inner.FullName "*") -Destination $flowHome -Recurse -Force
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
} else {
    Write-Log "源码已存在，跳过解压"
}

# ---------------------------------------------------------------------------
# 2. 找 Python 建 venv（跳过 WindowsApps 的转发器）
if (-not (Test-Path $venvPython)) {
    $candidates = @()
    if ($env:CANVAS_PYTHON) { $candidates += $env:CANVAS_PYTHON }
    $candidates += @(
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python313\python.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python311\python.exe"),
        (Join-Path $env:LOCALAPPDATA "Programs\Python\Python310\python.exe"),
        "C:\Python312\python.exe"
    )
    $python = $candidates | Where-Object { $_ -and (Test-Path $_) -and $_ -notmatch "WindowsApps" } | Select-Object -First 1
    if (-not $python) { throw "这台机器找不到可用的 Python 3.10+。先装 Python（python.org），再回来点安装。" }
    Write-Log "用 $python 创建独立环境"
    New-Item -ItemType Directory -Force -Path (Split-Path $venvHome) | Out-Null
    & $python -m venv $venvHome
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $venvPython)) { throw "创建 Python 环境失败" }
} else {
    Write-Log "Python 环境已存在"
}

# ---------------------------------------------------------------------------
# 3. 装依赖（清华镜像优先，失败回落官方源）
$requirements = Join-Path $flowHome "requirements.txt"
$marker = Join-Path $venvHome ".flow-deps-ok"
if (-not (Test-Path $marker)) {
    Write-Log "安装依赖（约 1–3 分钟）"
    & $venvPython -m pip install --upgrade pip --quiet 2>&1 | ForEach-Object { Write-Log $_ }
    & $venvPython -m pip install -r $requirements -i https://pypi.tuna.tsinghua.edu.cn/simple --quiet 2>&1 | ForEach-Object { Write-Log $_ }
    if ($LASTEXITCODE -ne 0) {
        Write-Log "镜像安装失败，改用官方源重试"
        & $venvPython -m pip install -r $requirements --quiet 2>&1 | ForEach-Object { Write-Log $_ }
    }
    if ($LASTEXITCODE -ne 0) { throw "依赖安装失败，看 $logFile" }
    Set-Content -LiteralPath $marker -Value (Get-Date -Format "s") -Encoding UTF8
} else {
    Write-Log "依赖已就绪"
}

# ---------------------------------------------------------------------------
# 4. 写配置（已有 setting.toml 就只补齐缺的项，不覆盖账号与密钥）
$configDir = Join-Path $flowHome "config"
New-Item -ItemType Directory -Force -Path $configDir | Out-Null
$configPath = Join-Path $configDir "setting.toml"
$key = ""
if (-not (Test-Path $configPath)) {
    $example = Get-Content -LiteralPath (Join-Path $configDir "setting_example.toml") -Raw -Encoding UTF8
    $key = -join ((1..36) | ForEach-Object { "0123456789abcdef"[(Get-Random -Maximum 16)] })
    $adminPassword = -join ((1..16) | ForEach-Object { "0123456789abcdefghijkmnpqrstuvwxyz"[(Get-Random -Maximum 33)] })
    $text = $example
    $text = [regex]::Replace($text, '(?m)^api_key\s*=\s*"[^"]*"', "api_key = `"$key`"")
    $text = [regex]::Replace($text, '(?m)^admin_password\s*=\s*"[^"]*"', "admin_password = `"$adminPassword`"")
    $text = [regex]::Replace($text, '(?m)^host\s*=\s*"[^"]*"', 'host = "127.0.0.1"')
    $text = [regex]::Replace($text, '(?m)^port\s*=\s*\d+', 'port = 18620')
    if ($Proxy) {
        $text = [regex]::Replace($text, '(?m)^proxy_enabled\s*=\s*(true|false)', 'proxy_enabled = true')
        $text = [regex]::Replace($text, '(?m)^proxy_url\s*=\s*"[^"]*"', "proxy_url = `"$Proxy`"")
    }
    Set-Content -LiteralPath $configPath -Value $text -Encoding UTF8
    Write-Log "已生成 setting.toml（端口 18620）"
} else {
    Write-Log "沿用已有 setting.toml"
    $existing = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8
    $match = [regex]::Match($existing, '(?m)^api_key\s*=\s*"([^"]*)"')
    if ($match.Success) { $key = $match.Groups[1].Value }
}

if (-not $key) {
    $existing = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8
    $match = [regex]::Match($existing, '(?m)^api_key\s*=\s*"([^"]*)"')
    if ($match.Success) { $key = $match.Groups[1].Value }
}

$tools = [ordered]@{
    python = $venvPython
    home   = $flowHome
    port   = 18620
    key    = $key
}
Set-Content -LiteralPath (Join-Path $DataRoot "flow-tools.json") -Value ($tools | ConvertTo-Json) -Encoding UTF8

Write-Log "Flow 通道安装完成"
