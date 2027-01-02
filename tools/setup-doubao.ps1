# 仅在用户确认修复豆包后运行。0 就绪，2 缺 Python，3 创建失败，4 安装失败，5 驱动异常。
param(
    [Parameter(Mandatory = $true)][string]$State,
    [switch]$InstallPython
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

function Test-DoubaoDriver {
    # 启动驱动并走完一次握手；不启动浏览器，不读取登录态。
    $check = @'
import asyncio, sys
from playwright.async_api import async_playwright
async def check():
    assert sys.prefix != sys.base_prefix
    async with async_playwright() as driver:
        assert driver.chromium.name == 'chromium'
asyncio.run(check())
'@
    return Invoke-DoubaoProgram $python @('-I', '-B', '-c', $check)
}

$failure = 3
try {
    if ($State -notmatch '^[A-Za-z]:[\\/]') { exit 3 }
    $State = [IO.Path]::GetFullPath($State)
    $parent = Join-Path $State 'venvs'
    $venv = Join-Path $parent 'doubao'
    $python = Join-Path $venv 'Scripts\python.exe'
    $ready = Join-Path $venv 'ready.txt'
    foreach ($path in @($parent, $venv, (Join-Path $venv 'Scripts'), $python, $ready)) {
        if ((Test-Path -LiteralPath $path) -and ((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { exit 3 }
    }
    if ((Test-Path -LiteralPath $python -PathType Leaf) -and (Test-DoubaoDriver)) {
        [IO.File]::WriteAllText($ready, 'ok', [Text.Encoding]::ASCII)
        exit 0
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
        $existing = Get-Item -LiteralPath $venv -Force
        if (!$existing.PSIsContainer -or $existing.FullName -ne $venv -or $existing.Parent.FullName -ne $parent) { exit 3 }
        Rename-Item -LiteralPath $venv -NewName ('doubao.backup-' + [guid]::NewGuid().ToString('N'))
    }
    if (!(Invoke-DoubaoProgram $base @('-I', '-B', '-m', 'venv', $venv))) { exit 3 }
    if (!(Test-Path -LiteralPath $python -PathType Leaf)) { exit 3 }

    $failure = 4
    if (!(Invoke-DoubaoProgram $python @('-I', '-m', 'pip', '--require-virtualenv', 'install', '--no-input', '--disable-pip-version-check', '--quiet', 'playwright'))) { exit 4 }
    $failure = 5
    if (!(Test-DoubaoDriver)) { exit 5 }
    [IO.File]::WriteAllText($ready, 'ok', [Text.Encoding]::ASCII)
    exit 0
} catch {
    # 调用方按退出码显示中文原因，不泄露系统路径、代理和安装源。
    exit $failure
}
