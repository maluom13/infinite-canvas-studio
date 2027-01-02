# 安装、更新和手动修复共用。0 就绪，2 缺 Python，3 创建失败，4 安装失败，5 驱动异常，6 其他进程准备中。
param(
    [Parameter(Mandatory = $true)][string]$State,
    [switch]$InstallPython,
    [switch]$Automatic,
    [switch]$InitialInstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Invoke-DoubaoProgram([string]$Exe, [string[]]$Arguments) {
    $ErrorActionPreference = 'Continue'
    try {
        & $Exe @Arguments *> $null
        return $LASTEXITCODE -eq 0
    } catch { return $false }
}

function Find-DoubaoBasePython {
    # Python 虚拟环境可用来找到基础解释器，但绝不往原环境安装或升级任何包。
    $candidates = @(
        $python
        $configured
        (Join-Path $State 'publisher\venv\Scripts\python.exe')
        (Join-Path $State 'venvs\video\Scripts\python.exe')
        (Join-Path $State 'venvs\asr\Scripts\python.exe')
        (Join-Path $PSScriptRoot '..\muse2api\venv\Scripts\python.exe')
        (Get-Command python.exe -ErrorAction SilentlyContinue).Source
        foreach ($version in '312', '311', '313', '310') {
            (Join-Path $env:LOCALAPPDATA "Programs\Python\Python$version\python.exe")
            (Join-Path $env:ProgramFiles "Python$version\python.exe")
        }
    )
    $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
    if ($launcher) {
        try {
            $candidates += foreach ($line in (& $launcher.Source -0p 2>$null)) {
                if ($line -match '([A-Za-z]:\\[^\r\n]*?python\.exe)') { $Matches[1] }
            }
        } catch { }
    }
    # 只输出路径的编码以兼容中文 Windows 用户名和旧版 PowerShell 控制台。
    $probe = "import sys,venv,ensurepip,base64;assert sys.version_info >= (3,10);print(base64.b64encode(sys._base_executable.encode()).decode())"
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (!$candidate -or $candidate -like '*WindowsApps*' -or !(Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            $encoded = & $candidate -I -B -c $probe 2>$null
            if ($LASTEXITCODE -ne 0) { continue }
            $exe = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
            if ((Test-Path -LiteralPath $exe -PathType Leaf) -and !$exe.StartsWith($venv + '\', [StringComparison]::OrdinalIgnoreCase)) { return $exe }
        } catch { }
    }
}

function Test-DoubaoDriver([string]$Exe) {
    if (!$Exe -or $Exe -like '*WindowsApps*' -or !(Test-Path -LiteralPath $Exe -PathType Leaf)) { return $false }
    # 启动驱动并走完一次握手；不启动浏览器，不读取登录态。
    $check = @'
import asyncio, sys
from playwright.async_api import async_playwright
async def check():
    assert sys.version_info >= (3, 10)
    async with async_playwright() as driver:
        assert driver.chromium.name == 'chromium'
asyncio.run(check())
'@
    return Invoke-DoubaoProgram $Exe @('-I', '-B', '-c', $check)
}

function Set-DoubaoReady([string]$Exe) {
    if ($Exe -eq $privatePython) { [IO.File]::WriteAllText($ready, 'ok', [Text.Encoding]::ASCII) }
    $versionFile = Join-Path $PSScriptRoot '..\VERSION'
    if (Test-Path -LiteralPath $versionFile -PathType Leaf) {
        $record = [ordered]@{ version = [IO.File]::ReadAllText($versionFile).Trim(); python = $Exe }
        [IO.File]::WriteAllText($receipt, ($record | ConvertTo-Json -Compress), [Text.UTF8Encoding]::new($false))
    }
}

$failure = 3
$lock = $null
try {
    if ($State -notmatch '^[A-Za-z]:[\\/]') { exit 3 }
    $State = [IO.Path]::GetFullPath($State)
    $logs = Join-Path $State 'logs'
    $receipt = Join-Path $logs 'doubao-ready.json'
    $lockPath = Join-Path $logs 'doubao-setup.lock'
    $publisher = Join-Path $State 'publisher\venv'
    $sharedPython = Join-Path $publisher 'Scripts\python.exe'
    $parent = Join-Path $State 'venvs'
    $venv = Join-Path $parent 'doubao'
    $python = $privatePython = Join-Path $venv 'Scripts\python.exe'
    $ready = Join-Path $venv 'ready.txt'
    foreach ($path in @($logs, $receipt, $lockPath, $parent, $venv, (Join-Path $venv 'Scripts'), $python, $ready)) {
        if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 3 }
    }
    [IO.Directory]::CreateDirectory($logs) | Out-Null
    try { $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
    catch [IO.IOException] { exit 6 }

    if (Test-DoubaoDriver $privatePython) {
        Set-DoubaoReady $privatePython
        exit 0
    }
    $configured = $env:DOUBAO_PYTHON
    $config = Join-Path $PSScriptRoot '..\canvas.config.json'
    if ($Automatic -and (Test-Path -LiteralPath $config -PathType Leaf)) {
        try {
            $custom = (Get-Content -LiteralPath $config -Raw -Encoding UTF8 | ConvertFrom-Json).doubaoPython
            if ($custom -and (Test-Path -LiteralPath $custom -PathType Leaf)) { $configured = $custom }
        } catch { }
    }
    if ($Automatic) {
        # 与服务选用解释器的顺序一致，保留已有发布器环境和自定义路径。
        $current = $sharedPython
        if ($configured -and (Test-Path -LiteralPath $configured -PathType Leaf)) { $current = $configured }
        if (Test-DoubaoDriver $current) {
            if (Test-Path -LiteralPath $ready -PathType Leaf) { [IO.File]::Delete($ready) }
            Set-DoubaoReady $current
            exit 0
        }
    }
    # 新装仍初始化发布器与 Muse 打开账号窗口共用的驱动。旧环境不可用时只补独立环境。
    if ($InitialInstall -and !(Test-Path -LiteralPath $publisher) -and $current -eq $sharedPython) {
        $parent = Split-Path -Parent $publisher
        if ((Test-Path -LiteralPath $parent) -and ((Get-Item -LiteralPath $parent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 3 }
        $venv = $publisher
        $python = $sharedPython
    }

    $failure = 2
    $base = Find-DoubaoBasePython
    if (!$base -and $InstallPython) {
        $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
        if ($winget) {
            [void](Invoke-DoubaoProgram $winget.Source @('install', '--source', 'winget', '--exact', '--id', 'Python.Python.3.12', '--silent', '--accept-package-agreements', '--accept-source-agreements'))
            $base = Find-DoubaoBasePython
        }
    }
    if (!$base) { exit 2 }

    $failure = 3
    if (Test-Path -LiteralPath $venv) {
        if ($venv -eq $publisher) { exit 3 }
        $existing = Get-Item -LiteralPath $venv -Force
        if (!$existing.PSIsContainer -or $existing.FullName -ne $venv -or $existing.Parent.FullName -ne $parent) { exit 3 }
        Rename-Item -LiteralPath $venv -NewName ('doubao.backup-' + [guid]::NewGuid().ToString('N'))
    }
    if (!(Invoke-DoubaoProgram $base @('-I', '-B', '-m', 'venv', $venv))) { exit 3 }
    if (!(Test-Path -LiteralPath $python -PathType Leaf)) { exit 3 }

    $failure = 4
    $install = @('-I', '-m', 'pip', '--require-virtualenv', 'install', '--no-input', '--disable-pip-version-check', '--quiet', 'playwright')
    if (!(Invoke-DoubaoProgram $python $install)) {
        # 沿用首次安装脚本原有的国内镜像回退。更新与手动修复不新增重试。
        if (!$InitialInstall -or !(Invoke-DoubaoProgram $python ($install + @('-i', 'https://pypi.tuna.tsinghua.edu.cn/simple')))) { exit 4 }
    }
    $failure = 5
    if (!(Test-DoubaoDriver $python)) { exit 5 }
    Set-DoubaoReady $python
    exit 0
} catch {
    # 调用方按退出码显示中文原因，不泄露系统路径、代理和安装源。
    exit $failure
} finally {
    if ($lock) { $lock.Dispose() }
}
