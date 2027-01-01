<#
.SYNOPSIS
清理 pip 升级残留的 ~xxx 目录（如 ~orch）。

.DESCRIPTION
pip 升级或降级一个包时，会先把旧包目录改名成「~ + 原包名去掉首字母」
（torch -> ~orch，torchgen -> ~orchgen），等新包解压完再删。
如果安装中途被打断（ctrl+c、断网、杀进程、磁盘满），这个残留就一直留在
site-packages 里，白占几个 G（2026-12 实测机器上 ~orch 有 6.9GB）。

安全性铁律：只有「对应的正版包目录也存在」时才算残留。
正版不在的一律跳过——那可能是唯一一份，删了直接把环境弄坏。
默认只报告不删，带 -Apply 才真删。

.PARAMETER State
数据目录（下面要有 venvs\）。不传就按和启动脚本相同的规则自动探测。

.PARAMETER Apply
真删。不带时只列出将删除的内容与可释放空间。

.PARAMETER Quiet
静默模式：不往控制台刷屏，只写日志。给启动脚本后台调用用。

.PARAMETER ThrottleHours
节流：距上次实际检查不足这么多小时就直接退出。
启动脚本传 24，表示每天最多扫一次。

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File tools\clean-pip-remnants.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tools\clean-pip-remnants.ps1 -Apply
#>
param(
    [string]$State = '',
    [switch]$Apply,
    [switch]$Quiet,
    [double]$ThrottleHours = 0
)

$ErrorActionPreference = 'Continue'

function Resolve-StateDir {
    param([string]$Value)
    if ($Value) { return $Value }
    if ($env:CANVAS_DATA_ROOT) { return $env:CANVAS_DATA_ROOT }
    $legacy = 'D:\CodexData\.codex\infinite-canvas'
    if (Test-Path -LiteralPath $legacy) { return $legacy }
    return (Join-Path $env:LOCALAPPDATA 'InfiniteCanvas')
}

function Write-Log {
    param([string]$Message, [string]$Color = 'Gray')
    if (-not $Quiet) { Write-Host $Message -ForegroundColor $Color }
    try {
        $dir = Split-Path -Parent $script:LogFile
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        Add-Content -LiteralPath $script:LogFile -Value ("[{0}] {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) -Encoding UTF8
    } catch { }
}

$stateDir = Resolve-StateDir $State
$venvsDir = Join-Path $stateDir 'venvs'
$script:LogFile = Join-Path $stateDir 'logs\pip-clean.log'
$stampFile = Join-Path $stateDir 'logs\pip-clean.stamp'

# 节流：刚检查过就跳过，别每次启动都扫一遍
if ($ThrottleHours -gt 0 -and (Test-Path -LiteralPath $stampFile)) {
    try {
        $last = [datetime]::Parse((Get-Content -LiteralPath $stampFile -Raw).Trim())
        if (((Get-Date) - $last).TotalHours -lt $ThrottleHours) { exit 0 }
    } catch { }
}

if (-not (Test-Path -LiteralPath $venvsDir)) { exit 0 }

$found = @()
foreach ($venv in Get-ChildItem -LiteralPath $venvsDir -Directory -ErrorAction SilentlyContinue) {
    $site = Join-Path $venv.FullName 'Lib\site-packages'
    if (-not (Test-Path -LiteralPath $site)) { continue }

    # 正版目录索引：只建一次，避免对每个残留都重扫几千个目录
    $realNames = @()
    foreach ($dir in Get-ChildItem -LiteralPath $site -Directory -ErrorAction SilentlyContinue) {
        if (-not $dir.Name.StartsWith('~')) { $realNames += $dir.Name }
    }

    foreach ($item in Get-ChildItem -LiteralPath $site -Directory -ErrorAction SilentlyContinue) {
        if (-not $item.Name.StartsWith('~')) { continue }
        # junction / symlink 不碰（删链接和删目标是两回事）
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { continue }

        # pip 的改名规则：~ + 原包名去掉首字母（torch -> ~orch）
        $tail = $item.Name.Substring(1)
        $real = @()
        foreach ($name in $realNames) {
            if ($name.Length -eq $tail.Length + 1 -and $name.Substring(1) -eq $tail) { $real += $name }
        }

        $size = 0
        try {
            $size = (Get-ChildItem -LiteralPath $item.FullName -Recurse -Force -File -ErrorAction SilentlyContinue |
                Measure-Object -Property Length -Sum).Sum
        } catch { }
        if (-not $size) { $size = 0 }

        $found += [pscustomobject]@{
            Venv    = $venv.Name
            Name    = $item.Name
            Path    = $item.FullName
            Size    = [int64]$size
            Real    = ($real -join ',')
            Safe    = ($real.Count -gt 0)
        }
    }
}

# 节流时间戳：不管有没有残留，检查过就记一次
try {
    $stampDir = Split-Path -Parent $stampFile
    if (-not (Test-Path -LiteralPath $stampDir)) { New-Item -ItemType Directory -Path $stampDir -Force | Out-Null }
    (Get-Date).ToString('o') | Set-Content -LiteralPath $stampFile -Encoding ASCII
} catch { }

if ($found.Count -eq 0) {
    Write-Log 'pip 残留检查：干净，无残留。'
    exit 0
}

$total = 0
$removed = 0
foreach ($item in $found) {
    $mb = [math]::Round($item.Size / 1MB, 1)
    $total += $item.Size
    if (-not $item.Safe) {
        Write-Log ("跳过 {0}（{1}，{2} MB）：找不到对应的正版包，可能是唯一一份，不敢删" -f $item.Name, $item.Venv, $mb) 'Yellow'
        continue
    }
    if (-not $Apply) {
        Write-Log ("发现残留 {0}（{1}，{2} MB，正版 {3} 存在）-> 加 -Apply 才会删" -f $item.Name, $item.Venv, $mb, $item.Real) 'Cyan'
        continue
    }
    try {
        Remove-Item -LiteralPath $item.Path -Recurse -Force -ErrorAction Stop
        $removed += $item.Size
        Write-Log ("已删除 {0}（{1}，释放 {2} MB，正版 {3}）" -f $item.Name, $item.Venv, $mb, $item.Real) 'Green'
    } catch {
        Write-Log ("删除失败 {0}：{1}" -f $item.Name, $_.Exception.Message) 'Red'
    }
}

if ($Apply) {
    $gb = [math]::Round($removed / 1GB, 2)
    if ($removed -gt 0) { Write-Log ("pip 残留清理完成：共释放 {0} MB（约 {1} GB）" -f [math]::Round($removed / 1MB, 1), $gb) 'Green' }
} else {
    Write-Log ("发现 {0} 个 pip 残留，合计约 {1} MB。确认可删就加 -Apply 再跑一次。" -f $found.Count, [math]::Round($total / 1MB, 1)) 'Yellow'
}
exit 0
