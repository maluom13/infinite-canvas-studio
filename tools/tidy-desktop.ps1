# 整理桌面：把别人的画布快捷方式收起来，并把自己的图标刷成品牌图标
#
# 为什么要做这个：客户机器上常同时装着别的画布软件（快捷方式是个橙色小圆机器人），
# 长得好看、位置显眼，客户一点就进了别人的画布，被引导购买别人的账号。
# 这个脚本把这类快捷方式从桌面收进备份文件夹（是移动，不是删除），
# 同时把「无限画布」的图标刷成品牌图标。
#
# 用法：
#   双击「整理桌面.cmd」                     整理
#   双击「恢复桌面图标.cmd」                  把上次收起来的放回去
#   命令行：tidy-desktop.ps1 -Yes            不询问，直接整理
#           tidy-desktop.ps1 -WhatIf         只看看会动哪些，不实际动
#           tidy-desktop.ps1 -Restore        恢复

param(
    [switch]$Restore,
    [switch]$WhatIf,
    [switch]$Yes,
    # 指定要整理的目录，默认是系统桌面。给测试或特殊场景用。
    [string]$DesktopPath = ''
)

$ErrorActionPreference = 'Stop'

function Line { Write-Host ('-' * 60) -ForegroundColor DarkGray }
function Step($t) { Write-Host ''; Write-Host "==> $t" -ForegroundColor Cyan }
function Ok($t) { Write-Host "  [完成] $t" -ForegroundColor Green }
function Warn($t) { Write-Host "  [注意] $t" -ForegroundColor Yellow }
function Bad($t) { Write-Host "  [失败] $t" -ForegroundColor Red }
function Dim($t) { Write-Host "  $t" -ForegroundColor Gray }

Write-Host ''
Write-Host '灵境画布 · 桌面整理' -ForegroundColor White
Line

# ---------------------------------------------------------------------------
# 1. 找到程序目录（用来定位图标和备份位置）
# ---------------------------------------------------------------------------
Step '确认程序目录'

$root = $null
# 脚本自己就在程序目录里时，直接用它
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'VERSION')) {
    $root = $PSScriptRoot
}
# 否则问正在运行的服务
if (-not $root) {
    foreach ($port in @(3010)) {
        try {
            $probe = Invoke-RestMethod -Uri "http://127.0.0.1:$port/muse/version" -TimeoutSec 3
            if ($probe.projectRoot -and (Test-Path -LiteralPath (Join-Path $probe.projectRoot 'VERSION'))) {
                $root = $probe.projectRoot
                break
            }
        } catch { }
    }
}
# 再不行就按常见位置找
if (-not $root) {
    $names = @('LingJingCanvas', 'InfiniteCanvas', 'infinite-canvas', '灵境画布', '无限画布')
    foreach ($drive in (Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue)) {
        if (-not $drive.Root) { continue }
        foreach ($name in $names) {
            $p = Join-Path $drive.Root $name
            if (Test-Path -LiteralPath (Join-Path $p 'VERSION')) { $root = $p; break }
        }
        if ($root) { break }
    }
}

if ($root) { Dim "程序目录：$root" } else { Warn '没找到程序目录，图标刷新会跳过（整理功能不受影响）' }

# ---------------------------------------------------------------------------
# 2. 恢复模式
# ---------------------------------------------------------------------------
if ($Restore) {
    Step '恢复桌面图标'
    $backupRoot = if ($root) { Join-Path $root '桌面备份' } else { Join-Path $env:LOCALAPPDATA 'LingJingCanvas\桌面备份' }
    if (-not (Test-Path -LiteralPath $backupRoot)) {
        Bad '没有找到备份记录，可能还没整理过。'
        Write-Host ''
        exit 1
    }
    $last = Get-ChildItem -LiteralPath $backupRoot -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $last) {
        Bad '备份文件夹是空的。'
        Write-Host ''
        exit 1
    }
    $items = Get-ChildItem -LiteralPath $last.FullName -Filter '*.lnk' -File -ErrorAction SilentlyContinue
    if (-not $items) {
        Bad "最近的备份（$($last.Name)）里没有快捷方式。"
        Write-Host ''
        exit 1
    }
    $desktop = if ($DesktopPath -and (Test-Path -LiteralPath $DesktopPath)) {
        (Resolve-Path -LiteralPath $DesktopPath).Path
    } else {
        [Environment]::GetFolderPath('Desktop')
    }
    $restored = 0
    foreach ($item in $items) {
        $target = Join-Path $desktop $item.Name
        if (Test-Path -LiteralPath $target) {
            Dim "已存在，跳过：$($item.Name)"
            continue
        }
        Move-Item -LiteralPath $item.FullName -Destination $target -ErrorAction SilentlyContinue
        if (Test-Path -LiteralPath $target) {
            Dim "已放回：$($item.Name)"
            $restored++
        }
    }
    Line
    if ($restored -gt 0) { Ok "已恢复 $restored 个快捷方式到桌面" } else { Warn '没有需要恢复的（可能桌面已经有了）' }
    Write-Host ''
    exit 0
}

# ---------------------------------------------------------------------------
# 3. 扫描桌面，找出别人画布的快捷方式
# ---------------------------------------------------------------------------
Step '扫描桌面'

if ($DesktopPath) {
    if (-not (Test-Path -LiteralPath $DesktopPath)) {
        Bad "指定的目录不存在：$DesktopPath"
        exit 1
    }
    $desktops = @((Resolve-Path -LiteralPath $DesktopPath).Path)
} else {
    $desktops = @(
        [Environment]::GetFolderPath('Desktop'),
        [Environment]::GetFolderPath('CommonDesktopDirectory')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique
}

if (-not $desktops) {
    Bad '找不到桌面目录。'
    exit 1
}

# 只认文件名或快捷方式内容里带 MuseCanvas 的。用纯字节读取，不依赖 COM，
# 这样即使系统组件受限也能判断，而且能识别到目标路径写在 .lnk 里的情况。
function Test-OtherCanvasShortcut {
    param([string]$Path, [string]$Name)

    # 自己的快捷方式一定不动
    if ($Name -like '无限画布*') { return $false }

    # 名字里同时有 muse 和 canvas/画布 —— 覆盖 "MuseCanvas"、"Muse画布"、"MuseCanvas 启动器…"
    if ($Name -match '(?i)muse' -and $Name -match '(?i)canvas|画布') { return $true }

    try {
        $bytes = [IO.File]::ReadAllBytes($Path)
        $ascii = [Text.Encoding]::ASCII.GetString($bytes)
        $unicode = [Text.Encoding]::Unicode.GetString($bytes)
        $text = $ascii + "`n" + $unicode

        # 浏览器快捷方式（PWA）不动：那是客户自己加的网页入口，不是要整理的软件启动器
        if ($text -match '(?i)(chrome|msedge|firefox)\.exe') { return $false }

        # 目标路径或参数里带 MuseCanvas
        if ($text -match '(?i)MuseCanvas') { return $true }

        # 有些装在 C:\Muse 这类目录：路径里只有 muse，没有 canvas，
        # 但启动脚本叫 Manage.ps1 —— 两者同时出现才算
        if ($text -match '(?i)[\\/]muse[\\/]' -and $text -match '(?i)Manage\.ps1') { return $true }
    } catch { }
    return $false
}

$found = @()
foreach ($desk in $desktops) {
    foreach ($item in (Get-ChildItem -LiteralPath $desk -Filter '*.lnk' -File -ErrorAction SilentlyContinue)) {
        if (Test-OtherCanvasShortcut -Path $item.FullName -Name $item.Name) {
            $found += $item
        }
    }
}

if (-not $found) {
    Ok '桌面很干净，没有需要收起来的其他画布快捷方式。'
    # 仍然继续去刷自己的图标
} else {
    Dim "找到 $($found.Count) 个："
    foreach ($f in $found) { Write-Host "    $($f.Name)" -ForegroundColor Gray }
}

# ---------------------------------------------------------------------------
# 4. 确认
# ---------------------------------------------------------------------------
if ($found -and -not $Yes -and -not $WhatIf) {
    Write-Host ''
    Warn '这些快捷方式会被移到备份文件夹（不是删除，随时可以恢复）。'
    Write-Host '  按回车继续，或关掉这个窗口取消：' -ForegroundColor Gray
    [void](Read-Host)
}

# ---------------------------------------------------------------------------
# 5. 移动
# ---------------------------------------------------------------------------
$backupDir = $null
if ($found) {
    Step '收进备份文件夹'
    $backupRoot = if ($root) { Join-Path $root '桌面备份' } else { Join-Path $env:LOCALAPPDATA 'LingJingCanvas\桌面备份' }
    $backupDir = Join-Path $backupRoot (Get-Date -Format 'yyyyMMdd-HHmmss')

    if ($WhatIf) {
        Dim "（预演模式，不会实际移动）将要移动到：$backupDir"
        foreach ($f in $found) { Dim "  会移动：$($f.Name)" }
    } else {
        New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
        $moved = 0
        foreach ($f in $found) {
            try {
                $target = Join-Path $backupDir $f.Name
                if (Test-Path -LiteralPath $target) {
                    $target = Join-Path $backupDir ("{0}_{1}.lnk" -f [IO.Path]::GetFileNameWithoutExtension($f.Name), (Get-Random -Maximum 9999))
                }
                Move-Item -LiteralPath $f.FullName -Destination $target -ErrorAction Stop
                Dim "已收起：$($f.Name)"
                $moved++
            } catch {
                Warn "移动失败：$($f.Name) —— $($_.Exception.Message)"
            }
        }
        Ok "收起了 $moved 个快捷方式"
        Dim "备份位置：$backupDir"
        Dim '想放回来：双击「恢复桌面图标.cmd」'
    }
}

# ---------------------------------------------------------------------------
# 6. 刷新自己的图标
# ---------------------------------------------------------------------------
Step '刷新「无限画布」图标'

$icon = if ($root) { Join-Path $root 'assets\lingjing.ico' } else { $null }
$stopIcon = if ($root) { Join-Path $root 'assets\lingjing-stop.ico' } else { $null }

if (-not $icon -or -not (Test-Path -LiteralPath $icon)) {
    Warn '没找到品牌图标文件，跳过（不影响其他功能）'
} elseif ($WhatIf) {
    Dim '（预演模式）会把桌面「无限画布」的图标指向 assets\lingjing.ico'
} else {
    try {
        $shell = New-Object -ComObject WScript.Shell
        if (-not (Test-Path -LiteralPath $stopIcon)) { $stopIcon = $icon }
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
        if ($fixed -gt 0) { Ok "更新了 $fixed 个快捷方式的图标" }
        else { Dim '桌面没有「无限画布」快捷方式，跳过' }
    } catch {
        Warn "刷新图标失败：$($_.Exception.Message)"
        Dim '可以手动改：右键快捷方式 → 属性 → 更改图标，选程序目录里的 assets\lingjing.ico'
    }
}

# ---------------------------------------------------------------------------
# 7. 通知系统刷新桌面显示
# ---------------------------------------------------------------------------
if (-not $WhatIf) {
    try {
        $signature = '[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, uint flags, IntPtr item1, IntPtr item2);'
        if (-not ('DesktopRefresh' -as [type])) {
            Add-Type -MemberDefinition $signature -Name 'DesktopRefresh' -Namespace 'LingJing' -ErrorAction Stop
        }
        [LingJing.DesktopRefresh]::SHChangeNotify(0x8000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)
    } catch {
        # 通知失败没关系，桌面按 F5 也会刷新
    }
}

Line
Write-Host '整理完成。桌面如果没立刻变化，按 F5 刷新一下。' -ForegroundColor White
if ($found -and -not $WhatIf) {
    Write-Host '以后想找回被收起的图标：双击「恢复桌面图标.cmd」。' -ForegroundColor Gray
}
Write-Host ''
