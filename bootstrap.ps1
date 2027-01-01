param(
    [string]$Destination = '',
    [string]$FromZip = '',
    [string]$Version = '',
    [string]$DataDirectory = '',
    [switch]$NoInstall,
    [switch]$NoStart,
    [switch]$NoShortcut,
    [switch]$CoreOnly
)
# 灵境画布 Windows 客户端。在线安装只取本项目正式发行附件。
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if (!$Destination) {
    if (Test-Path -LiteralPath 'D:\') { $Destination = 'D:\LingJingCanvas' }
    elseif (Test-Path -LiteralPath 'E:\') { $Destination = 'E:\LingJingCanvas' }
    else { $Destination = Join-Path $env:USERPROFILE 'LingJingCanvas' }
}
$Destination = [IO.Path]::GetFullPath($Destination)
if ((Test-Path -LiteralPath $Destination) -and (Get-ChildItem -Force -LiteralPath $Destination | Select-Object -First 1)) {
    throw "安装目录已有内容，未覆盖任何文件。旧版请在右上角版本号里更新。新装请指定空目录。$Destination"
}
if ($Version -and $Version -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$') { throw '版本号格式错误。' }
$work = Join-Path ([IO.Path]::GetTempPath()) ('lingjing-install-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
    if (!$FromZip) {
        $repo = 'maluom13/infinite-canvas-studio'
        $ref = if ($Version) { "tags/$Version" } else { 'latest' }
        $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases/$ref" -Headers @{ 'User-Agent'='LingJingCanvas-Installer' }
        if (!$Version) { $Version = $release.tag_name }
        if ($Version -notmatch '^v[0-9]+\.[0-9]+\.[0-9]+$' -or $Version -ne $release.tag_name -or $release.draft -or $release.prerelease) { throw '未找到正式版。' }
        $name = "lingjing-canvas-install-$Version.zip"
        $url = "https://github.com/$repo/releases/download/$Version/$name"
        $asset = $release.assets | Where-Object { $_.name -eq $name -and $_.browser_download_url -eq $url -and $_.state -eq 'uploaded' }
        if (!$asset -or $asset.digest -notmatch '^sha256:[0-9a-f]{64}$') { throw '未找到可验证的官方安装包。' }
        Write-Host "正在下载灵境画布 $Version"
        $FromZip = Join-Path $work $name
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $FromZip
        if (('sha256:' + (Get-FileHash -LiteralPath $FromZip -Algorithm SHA256).Hash) -ne $asset.digest) { throw '安装包校验失败，已停止。' }
    } else {
        Write-Host '使用本地安装包，请确认来源可靠。'
        $FromZip = (Resolve-Path -LiteralPath $FromZip).Path
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $stage = Join-Path $work 'package'
    [IO.Compression.ZipFile]::ExtractToDirectory($FromZip, $stage)
    $root = @(Get-ChildItem -LiteralPath $stage -Directory)
    if ($root.Count -ne 1) { throw '安装包目录不完整。' }
    $src = $root[0].FullName
    $pkg = (Get-Content -LiteralPath (Join-Path $src 'VERSION') -Raw -Encoding UTF8).Trim()
    if ($Version -and $pkg -ne $Version) { throw '安装包版本不匹配。' }
    if ($NoInstall) {
        & (Join-Path $src 'tools\verify-client.ps1') -Root $src
        & robocopy.exe $src $Destination /E /NFL /NDL /NJH /NJS /NP | Out-Null
        if ($LASTEXITCODE -ge 8) { throw '复制安装包失败。' }
        Write-Host "已下载 $pkg 到 $Destination，尚未执行安装。"
    } else {
        $options = @('-Destination',$Destination)
        if ($NoStart) { $options += '-NoStart' }
        if ($NoShortcut) { $options += '-NoShortcut' }
        if ($CoreOnly) { $options += '-CoreOnly' }
        if ($DataDirectory) { $options += @('-DataDirectory',$DataDirectory) }
        & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $src 'install.ps1') @options
        if ($LASTEXITCODE) { throw "安装未完成，请检查上方结果。已写入的文件保留在 $Destination。" }
        Write-Host "灵境画布 $pkg 已安装到 $Destination"
    }
} finally {
    $checked = (Resolve-Path -LiteralPath $work).Path
    if ($checked -eq $work -and [IO.Path]::GetFileName($checked) -match '^lingjing-install-[0-9a-f]{32}$' -and [IO.Path]::GetDirectoryName($checked) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and !((Get-Item -LiteralPath $checked).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $checked -Recurse -Force
    }
}
